/**
 * Public GitHub repository import pipeline (pure client-side, CORS-safe).
 *
 * Strategy:
 * 1. Parse GitHub URLs (/tree/..., /blob/..., repo root) or `owner/repo[@ref][:subdir]` shorthand.
 * 2. Resolve default branch (if omitted) and latest commit SHA via api.github.com.
 * 3. Fetch the recursive git tree in 1 API call and pre-filter using `isAcceptedPath()` + size/file limits.
 * 4. Download accepted files in bounded parallel batches from `raw.githubusercontent.com/{owner}/{repo}/{sha}/{path}`
 *    (avoids Fastly branch-cache staleness on Refresh and does not consume REST API rate limit).
 */
import {
  ImportedEntry,
  isAcceptedPath,
  MAX_IMPORT_FILES,
  MAX_IMPORT_TOTAL_BYTES,
} from './projectImport';
import { normalizePath } from './projectModel';

export type GitHubSourceKind = 'tree' | 'blob';

export interface ParsedGitHubSource {
  owner: string;
  repo: string;
  /** Explicitly supplied branch, tag, or commit SHA (undefined => resolve default_branch). */
  ref?: string;
  /** Normalized subdirectory or file path within the repo (no leading/trailing slash). */
  subPath: string;
  kind: GitHubSourceKind;
  /**
   * Raw decoded path tail after `/tree/` or `/blob/` when parsed from a URL.
   * Retained so branches containing `/` (e.g. `feature/uart/rtl`) can be resolved progressively.
   */
  rawTreeTail?: string;
}

export type GitHubImportErrorCode =
  | 'INVALID_URL'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'TRUNCATED_TREE'
  | 'NO_SUPPORTED_FILES'
  | 'LIMIT_EXCEEDED'
  | 'ABORTED'
  | 'NETWORK_ERROR';

export class GitHubImportError extends Error {
  readonly code: GitHubImportErrorCode;
  readonly status?: number;
  readonly resetAt?: Date;

  constructor(
    code: GitHubImportErrorCode,
    message: string,
    opts?: { status?: number; resetAt?: Date }
  ) {
    super(message);
    this.name = 'GitHubImportError';
    this.code = code;
    this.status = opts?.status;
    this.resetAt = opts?.resetAt;
  }
}

export interface GitHubImportProgress {
  phase: 'resolving' | 'listing' | 'downloading';
  loaded: number;
  total: number;
  currentFile?: string;
}

export interface GitHubImportResult {
  entries: ImportedEntry[];
  owner: string;
  repo: string;
  ref: string;
  commitSha: string;
  subPath: string;
  kind: GitHubSourceKind;
  htmlUrl: string;
  skippedCount: number;
}

export interface GitHubImportOptions {
  refOverride?: string;
  subPathOverride?: string;
  maxFiles?: number;
  maxTotalBytes?: number;
  concurrency?: number;
  signal?: AbortSignal;
  onProgress?: (progress: GitHubImportProgress) => void;
  fetchImpl?: typeof fetch;
}

export interface RecentGitHubRepo {
  owner: string;
  repo: string;
  ref: string;
  subPath: string;
  kind: GitHubSourceKind;
  htmlUrl: string;
  lastImportedAt: number;
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const API_BASE = 'https://api.github.com';
const RAW_BASE = 'https://raw.githubusercontent.com';
const SEGMENT_RE = /^[A-Za-z0-9._-]+$/;
const MAX_SLASH_REF_SEGMENTS = 5;
const DEFAULT_CONCURRENCY = 6;
const RECENT_STORAGE_KEY = 'web_fpga_sim_recent_github_v1';
const MAX_RECENT_REPOS = 5;

function encodePathSegments(path: string): string {
  return path
    .split('/')
    .filter((s) => s.length > 0)
    .map((s) => encodeURIComponent(s))
    .join('/');
}

function safeDecodeSegment(seg: string): string {
  try {
    return decodeURIComponent(seg);
  } catch {
    throw new GitHubImportError('INVALID_URL', `Invalid URL encoding in path segment "${seg}".`);
  }
}

function sanitizeSubPath(raw: string): string {
  const trimmed = raw.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!trimmed) return '';
  const parts = trimmed.split('/').filter((p) => p.length > 0);
  if (parts.some((p) => p === '..' || p === '.')) {
    throw new GitHubImportError('INVALID_URL', `Invalid subdirectory path "${raw}".`);
  }
  return parts.join('/');
}

function assertValidOwnerRepo(owner: string, repo: string): { owner: string; repo: string } {
  const cleanOwner = owner.trim();
  const cleanRepo = repo.trim().replace(/\.git$/i, '');
  if (
    !cleanOwner ||
    !cleanRepo ||
    cleanOwner === '.' ||
    cleanOwner === '..' ||
    cleanRepo === '.' ||
    cleanRepo === '..' ||
    !SEGMENT_RE.test(cleanOwner) ||
    !SEGMENT_RE.test(cleanRepo)
  ) {
    throw new GitHubImportError(
      'INVALID_URL',
      'Invalid GitHub repository format. Expected https://github.com/owner/repo or owner/repo.'
    );
  }
  return { owner: cleanOwner, repo: cleanRepo };
}

export function buildGitHubHtmlUrl(
  owner: string,
  repo: string,
  ref?: string,
  subPath?: string,
  kind: GitHubSourceKind = 'tree'
): string {
  const base = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const cleanSub = subPath ? sanitizeSubPath(subPath) : '';
  if (!ref && !cleanSub) return base;
  const encodedRef = ref ? encodePathSegments(ref) : 'HEAD';
  if (!cleanSub) return `${base}/tree/${encodedRef}`;
  return `${base}/${kind}/${encodedRef}/${encodePathSegments(cleanSub)}`;
}

export function formatGitHubShortRef(
  owner: string,
  repo: string,
  ref?: string,
  subPath?: string
): string {
  let out = `${owner}/${repo}`;
  if (ref) out += `@${ref}`;
  if (subPath) out += `:${subPath}`;
  return out;
}

/**
 * Parses a GitHub repository URL or shorthand into structured coordinates.
 *
 * Supported formats:
 * - https://github.com/owner/repo[.git]
 * - https://github.com/owner/repo/tree/<ref>[/<subdir>]
 * - https://github.com/owner/repo/blob/<ref>/<file>
 * - github.com/owner/repo[/tree/...]
 * - owner/repo[@ref][:subdir]
 */
export function parseGitHubSource(
  rawInput: string,
  overrides?: { ref?: string; subPath?: string }
): ParsedGitHubSource {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new GitHubImportError('INVALID_URL', 'Please enter a GitHub repository URL or owner/repo.');
  }

  let parsed: ParsedGitHubSource;
  const looksLikeUrl =
    /^https?:\/\//i.test(trimmed) || /^(?:www\.)?github\.com\//i.test(trimmed);

  if (looksLikeUrl) {
    const normalizedUrl = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    let url: URL;
    try {
      url = new URL(normalizedUrl);
    } catch {
      throw new GitHubImportError('INVALID_URL', `Invalid GitHub URL: "${trimmed}".`);
    }

    const host = url.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') {
      throw new GitHubImportError(
        'INVALID_URL',
        `Unsupported host "${url.hostname}". Only github.com repositories are supported.`
      );
    }

    // Check raw path before URL dot-segment normalization collapses `..` / `.`
    const rawPathMatch = /^https?:\/\/[^/?#]+([^?#]*)/i.exec(normalizedUrl);
    const rawPreNormSegments = (rawPathMatch?.[1] ?? '')
      .split('/')
      .filter((s) => s.length > 0)
      .map(safeDecodeSegment);
    if (rawPreNormSegments.some((s) => s === '..' || s === '.')) {
      throw new GitHubImportError('INVALID_URL', 'Invalid path traversal segment in GitHub URL.');
    }

    const rawSegments = url.pathname
      .split('/')
      .filter((s) => s.length > 0)
      .map(safeDecodeSegment);

    if (rawSegments.length < 2) {
      throw new GitHubImportError(
        'INVALID_URL',
        'GitHub URL must include both owner and repository name (e.g. https://github.com/owner/repo).'
      );
    }

    const { owner, repo } = assertValidOwnerRepo(rawSegments[0], rawSegments[1]);

    if (rawSegments.length === 2) {
      parsed = { owner, repo, subPath: '', kind: 'tree' };
    } else {
      const mode = rawSegments[2];
      if (mode !== 'tree' && mode !== 'blob') {
        throw new GitHubImportError(
          'INVALID_URL',
          `Unsupported GitHub URL path "/${mode}". Use a repository root, /tree/<branch>/<dir>, or /blob/<branch>/<file> URL.`
        );
      }
      const tailSegments = rawSegments.slice(3);
      if (tailSegments.length === 0) {
        throw new GitHubImportError(
          'INVALID_URL',
          `Missing branch or ref after "/${mode}/" in GitHub URL.`
        );
      }
      if (tailSegments.some((s) => s === '..' || s === '.')) {
        throw new GitHubImportError('INVALID_URL', 'Invalid path traversal segment in GitHub URL.');
      }
      if (mode === 'blob' && tailSegments.length < 2) {
        throw new GitHubImportError(
          'INVALID_URL',
          'GitHub /blob/ URL must include both a branch/ref and a file path.'
        );
      }

      const ref = tailSegments[0];
      const subPath = tailSegments.slice(1).join('/');
      parsed = {
        owner,
        repo,
        ref,
        subPath,
        kind: mode,
        rawTreeTail: tailSegments.join('/'),
      };
    }
  } else {
    // Shorthand: owner/repo[@ref][:subdir]
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
      throw new GitHubImportError(
        'INVALID_URL',
        'Only https://github.com URLs or owner/repo shorthand are supported.'
      );
    }
    const colonIdx = trimmed.indexOf(':');
    const leftPart = colonIdx >= 0 ? trimmed.slice(0, colonIdx) : trimmed;
    const rightSub = colonIdx >= 0 ? trimmed.slice(colonIdx + 1) : '';

    const atIdx = leftPart.indexOf('@');
    const repoPart = (atIdx >= 0 ? leftPart.slice(0, atIdx) : leftPart).replace(/^\/+|\/+$/g, '');
    const refPart = atIdx >= 0 ? leftPart.slice(atIdx + 1).trim() : '';

    const parts = repoPart.split('/');
    if (parts.length !== 2) {
      throw new GitHubImportError(
        'INVALID_URL',
        'Invalid shorthand format. Expected owner/repo, owner/repo@branch, or owner/repo@branch:subdir.'
      );
    }
    const { owner, repo } = assertValidOwnerRepo(parts[0], parts[1]);
    const subPath = rightSub ? sanitizeSubPath(rightSub) : '';
    if (refPart && refPart.split('/').some((s) => !s || s === '.' || s === '..')) {
      throw new GitHubImportError('INVALID_URL', `Invalid branch/ref "${refPart}".`);
    }

    parsed = {
      owner,
      repo,
      ref: refPart || undefined,
      subPath,
      kind: 'tree',
    };
  }

  // Apply explicit UI overrides (clears rawTreeTail so overrides are unambiguous)
  const refOverride = overrides?.ref?.trim();
  const subPathOverride = overrides?.subPath?.trim();
  if (refOverride) {
    if (refOverride.split('/').some((s) => !s || s === '.' || s === '..')) {
      throw new GitHubImportError('INVALID_URL', `Invalid branch/ref "${refOverride}".`);
    }
    let nextSubPath = parsed.subPath;
    if (parsed.rawTreeTail) {
      if (parsed.rawTreeTail === refOverride) {
        nextSubPath = '';
      } else if (parsed.rawTreeTail.startsWith(`${refOverride}/`)) {
        nextSubPath = parsed.rawTreeTail.slice(refOverride.length + 1);
      }
    }
    parsed = {
      ...parsed,
      ref: refOverride,
      subPath: nextSubPath,
      rawTreeTail: undefined,
    };
  }
  if (subPathOverride !== undefined && subPathOverride.length > 0) {
    parsed = {
      ...parsed,
      subPath: sanitizeSubPath(subPathOverride),
      kind: 'tree',
      rawTreeTail: undefined,
    };
  }

  return parsed;
}

// ---------------------------------------------------------------------------
// Internal HTTP & GitHub API helpers
// ---------------------------------------------------------------------------

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new GitHubImportError('ABORTED', 'GitHub import was cancelled.');
  }
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'AbortError' ||
      (err instanceof GitHubImportError && err.code === 'ABORTED'))
  );
}

function parseRateLimitReset(res: Response): Date | undefined {
  const raw = res.headers?.get?.('x-ratelimit-reset');
  if (!raw) return undefined;
  const epochSec = Number(raw);
  if (!Number.isFinite(epochSec) || epochSec <= 0) return undefined;
  return new Date(epochSec * 1000);
}

function classifyHttpError(res: Response, contextLabel: string): GitHubImportError {
  const remaining = res.headers?.get?.('x-ratelimit-remaining');
  if (res.status === 429 || (res.status === 403 && remaining === '0')) {
    const resetAt = parseRateLimitReset(res);
    const resetHint = resetAt ? ` Resets at ${resetAt.toLocaleTimeString()}.` : '';
    return new GitHubImportError(
      'RATE_LIMITED',
      `GitHub API rate limit exceeded (60 requests/hour for unauthenticated access).${resetHint}`,
      { status: res.status, resetAt }
    );
  }
  if (res.status === 404 || res.status === 422) {
    return new GitHubImportError(
      'NOT_FOUND',
      `${contextLabel} not found on GitHub. Make sure the repository is public and the branch/path exists.`,
      { status: res.status }
    );
  }
  if (res.status === 403) {
    return new GitHubImportError(
      'RATE_LIMITED',
      `GitHub API access denied (HTTP 403) while fetching ${contextLabel}. You may have hit the API rate limit.`,
      { status: res.status, resetAt: parseRateLimitReset(res) }
    );
  }
  return new GitHubImportError(
    'NETWORK_ERROR',
    `GitHub request failed with HTTP ${res.status} while fetching ${contextLabel}.`,
    { status: res.status }
  );
}

async function safeFetch(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  contextLabel: string
): Promise<Response> {
  checkAborted(init.signal ?? undefined);
  try {
    return await fetchImpl(url, init);
  } catch (err) {
    if (isAbortError(err) || init.signal?.aborted) {
      throw new GitHubImportError('ABORTED', 'GitHub import was cancelled.');
    }
    throw new GitHubImportError(
      'NETWORK_ERROR',
      `Network error while fetching ${contextLabel}: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }
}

async function resolveCommitSha(
  fetchImpl: typeof fetch,
  owner: string,
  repo: string,
  ref: string,
  signal?: AbortSignal
): Promise<string> {
  const url = `${API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
    repo
  )}/commits/${encodePathSegments(ref)}`;
  const res = await safeFetch(
    fetchImpl,
    url,
    {
      headers: { Accept: 'application/vnd.github.sha' },
      signal,
    },
    `${owner}/${repo}@${ref}`
  );
  if (!res.ok) {
    throw classifyHttpError(res, `Branch/ref "${ref}" in ${owner}/${repo}`);
  }
  const body = (await res.text()).trim();
  // Support both plain-text SHA (Accept: application/vnd.github.sha) and JSON fallback
  if (body.startsWith('{')) {
    const json = JSON.parse(body) as { sha?: string };
    if (json.sha) return json.sha;
  }
  if (!body) {
    throw new GitHubImportError('NETWORK_ERROR', `Empty commit SHA returned for ${owner}/${repo}@${ref}.`);
  }
  return body;
}

interface GitTreeItem {
  path: string;
  type: 'blob' | 'tree' | 'commit' | string;
  size?: number;
  sha?: string;
}

interface GitTreeResponse {
  sha?: string;
  truncated?: boolean;
  tree: GitTreeItem[];
}

interface ContentApiItem {
  type: 'file' | 'dir' | 'symlink' | 'submodule' | string;
  path: string;
  size?: number;
  name?: string;
}

/**
 * Fallback directory walker using /repos/{owner}/{repo}/contents/{subPath}?ref={sha}
 * when `git/trees?recursive=1` reports `truncated: true` on huge monorepos.
 */
async function listSubdirViaContentsApi(
  fetchImpl: typeof fetch,
  owner: string,
  repo: string,
  commitSha: string,
  subPath: string,
  signal?: AbortSignal,
  maxDirs = 20
): Promise<GitTreeItem[]> {
  const queue: string[] = [subPath];
  const out: GitTreeItem[] = [];
  let visitedDirs = 0;

  while (queue.length > 0) {
    checkAborted(signal);
    if (visitedDirs >= maxDirs) {
      throw new GitHubImportError(
        'TRUNCATED_TREE',
        `Subdirectory "${subPath}" contains too many nested folders to scan via GitHub Contents API. Please specify a narrower subdirectory.`
      );
    }
    const dir = queue.shift()!;
    visitedDirs += 1;

    const url = `${API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
      repo
    )}/contents/${encodePathSegments(dir)}?ref=${encodeURIComponent(commitSha)}`;
    const res = await safeFetch(
      fetchImpl,
      url,
      {
        headers: { Accept: 'application/vnd.github+json' },
        signal,
      },
      `${owner}/${repo}/${dir}`
    );
    if (!res.ok) {
      throw classifyHttpError(res, `Path "${dir}" in ${owner}/${repo}`);
    }
    const data = (await res.json()) as ContentApiItem | ContentApiItem[];
    const items = Array.isArray(data) ? data : [data];
    for (const item of items) {
      if (item.type === 'file') {
        out.push({ path: item.path, type: 'blob', size: item.size ?? 0 });
      } else if (item.type === 'dir') {
        const base = item.name ?? item.path.split('/').pop() ?? '';
        if (base.startsWith('.') || base === '__MACOSX') continue;
        queue.push(item.path);
      }
    }
  }
  return out;
}

function byteLengthOf(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

async function downloadRawFile(
  fetchImpl: typeof fetch,
  owner: string,
  repo: string,
  commitSha: string,
  repoPath: string,
  signal?: AbortSignal
): Promise<string> {
  const url = `${RAW_BASE}/${encodeURIComponent(owner)}/${encodeURIComponent(
    repo
  )}/${encodeURIComponent(commitSha)}/${encodePathSegments(repoPath)}`;
  const res = await safeFetch(fetchImpl, url, { signal }, repoPath);
  if (!res.ok) {
    throw classifyHttpError(res, `File "${repoPath}" in ${owner}/${repo}`);
  }
  return res.text();
}

/**
 * Fetches a public GitHub repository (or branch / subdirectory / single file)
 * and returns normalized `ImportedEntry[]` ready for `loadEntries()`.
 */
export async function fetchGitHubProject(
  rawInput: string,
  options: GitHubImportOptions = {}
): Promise<GitHubImportResult> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (!fetchImpl) {
    throw new GitHubImportError('NETWORK_ERROR', 'Fetch API is not available in this environment.');
  }

  const maxFiles = options.maxFiles ?? MAX_IMPORT_FILES;
  const maxTotalBytes = options.maxTotalBytes ?? MAX_IMPORT_TOTAL_BYTES;
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY);
  const { signal, onProgress } = options;

  const parsed = parseGitHubSource(rawInput, {
    ref: options.refOverride,
    subPath: options.subPathOverride,
  });

  let owner = parsed.owner;
  let repo = parsed.repo;
  let resolvedRef = parsed.ref ?? '';
  let resolvedSubPath = parsed.subPath;
  let commitSha = '';

  onProgress?.({ phase: 'resolving', loaded: 0, total: 1 });
  checkAborted(signal);

  // Step 1: Resolve branch/ref + commit SHA
  if (parsed.rawTreeTail) {
    // Support branches containing `/` by trying progressively longer prefixes
    const segments = parsed.rawTreeTail.split('/').filter((s) => s.length > 0);
    const maxRefSegments =
      parsed.kind === 'blob'
        ? Math.min(segments.length - 1, MAX_SLASH_REF_SEGMENTS)
        : Math.min(segments.length, MAX_SLASH_REF_SEGMENTS);

    let lastNotFound: GitHubImportError | null = null;
    for (let k = 1; k <= maxRefSegments; k++) {
      const candidateRef = segments.slice(0, k).join('/');
      const candidateSub = segments.slice(k).join('/');
      try {
        commitSha = await resolveCommitSha(fetchImpl, owner, repo, candidateRef, signal);
        resolvedRef = candidateRef;
        resolvedSubPath = candidateSub;
        lastNotFound = null;
        break;
      } catch (err) {
        if (err instanceof GitHubImportError && err.code === 'NOT_FOUND' && k < maxRefSegments) {
          lastNotFound = err;
          continue;
        }
        throw err;
      }
    }
    if (lastNotFound || !commitSha) {
      throw (
        lastNotFound ??
        new GitHubImportError(
          'NOT_FOUND',
          `Repository or branch not found for ${owner}/${repo}.`
        )
      );
    }
  } else if (resolvedRef) {
    commitSha = await resolveCommitSha(fetchImpl, owner, repo, resolvedRef, signal);
  } else {
    // Fetch repository metadata to discover default_branch
    const repoUrl = `${API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    const repoRes = await safeFetch(
      fetchImpl,
      repoUrl,
      {
        headers: { Accept: 'application/vnd.github+json' },
        signal,
      },
      `${owner}/${repo}`
    );
    if (!repoRes.ok) {
      throw classifyHttpError(repoRes, `Repository "${owner}/${repo}"`);
    }
    const repoMeta = (await repoRes.json()) as {
      default_branch?: string;
      name?: string;
      owner?: { login?: string };
    };
    if (repoMeta.owner?.login) owner = repoMeta.owner.login;
    if (repoMeta.name) repo = repoMeta.name;
    resolvedRef = repoMeta.default_branch || 'main';
    commitSha = await resolveCommitSha(fetchImpl, owner, repo, resolvedRef, signal);
  }

  // Step 2a: Single-file `/blob/` import
  if (parsed.kind === 'blob') {
    const cleanFile = normalizePath(resolvedSubPath);
    if (!cleanFile || !isAcceptedPath(cleanFile)) {
      throw new GitHubImportError(
        'NO_SUPPORTED_FILES',
        `File "${cleanFile || resolvedSubPath}" is not a supported HDL/memory file (.v .sv .vh .svh .hex .mem .mif .txt .binary).`
      );
    }
    onProgress?.({ phase: 'downloading', loaded: 0, total: 1, currentFile: cleanFile });
    const content = await downloadRawFile(fetchImpl, owner, repo, commitSha, cleanFile, signal);
    if (byteLengthOf(content) > maxTotalBytes) {
      throw new GitHubImportError(
        'LIMIT_EXCEEDED',
        `File "${cleanFile}" exceeds maximum allowed size (${Math.round(
          maxTotalBytes / (1024 * 1024)
        )} MB).`
      );
    }
    const basename = cleanFile.split('/').pop() || cleanFile;
    onProgress?.({ phase: 'downloading', loaded: 1, total: 1, currentFile: basename });
    return {
      entries: [{ name: basename, content }],
      owner,
      repo,
      ref: resolvedRef,
      commitSha,
      subPath: cleanFile,
      kind: 'blob',
      htmlUrl: buildGitHubHtmlUrl(owner, repo, resolvedRef, cleanFile, 'blob'),
      skippedCount: 0,
    };
  }

  // Step 2b: Directory / repository tree listing
  onProgress?.({ phase: 'listing', loaded: 0, total: 1 });
  checkAborted(signal);

  const treeUrl = `${API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
    repo
  )}/git/trees/${encodeURIComponent(commitSha)}?recursive=1`;
  const treeRes = await safeFetch(
    fetchImpl,
    treeUrl,
    {
      headers: { Accept: 'application/vnd.github+json' },
      signal,
    },
    `${owner}/${repo} file tree`
  );
  if (!treeRes.ok) {
    throw classifyHttpError(treeRes, `File tree for ${owner}/${repo}@${resolvedRef}`);
  }
  const treeData = (await treeRes.json()) as GitTreeResponse;

  let treeItems: GitTreeItem[] = Array.isArray(treeData.tree) ? treeData.tree : [];
  if (treeData.truncated) {
    if (resolvedSubPath) {
      treeItems = await listSubdirViaContentsApi(
        fetchImpl,
        owner,
        repo,
        commitSha,
        resolvedSubPath,
        signal
      );
    } else {
      throw new GitHubImportError(
        'TRUNCATED_TREE',
        `Repository "${owner}/${repo}" is too large to list in full. Please specify a subdirectory (e.g. https://github.com/${owner}/${repo}/tree/${resolvedRef}/rtl).`
      );
    }
  }

  const subPrefix = resolvedSubPath ? `${resolvedSubPath}/` : '';
  const selected: Array<{ repoPath: string; projectPath: string; size: number }> = [];
  let matchedAnyInSubdir = false;
  let skippedCount = 0;
  let declaredBytes = 0;

  for (const item of treeItems) {
    if (item.type !== 'blob' || typeof item.path !== 'string') continue;
    const normRepoPath = normalizePath(item.path);
    let projectPath: string;
    if (subPrefix) {
      if (!normRepoPath.startsWith(subPrefix)) continue;
      matchedAnyInSubdir = true;
      projectPath = normRepoPath.slice(subPrefix.length);
    } else {
      projectPath = normRepoPath;
    }

    if (!isAcceptedPath(projectPath)) {
      skippedCount += 1;
      continue;
    }

    if (selected.length + 1 > maxFiles) {
      throw new GitHubImportError(
        'LIMIT_EXCEEDED',
        `GitHub import exceeds maximum allowed file count (${maxFiles}). Try importing a specific subdirectory.`
      );
    }

    const estSize = Math.max(0, item.size ?? 0);
    declaredBytes += estSize;
    if (declaredBytes > maxTotalBytes) {
      throw new GitHubImportError(
        'LIMIT_EXCEEDED',
        `GitHub import exceeds maximum allowed total size (${Math.round(
          maxTotalBytes / (1024 * 1024)
        )} MB). Try importing a specific subdirectory.`
      );
    }

    selected.push({ repoPath: normRepoPath, projectPath, size: estSize });
  }

  if (subPrefix && !matchedAnyInSubdir) {
    throw new GitHubImportError(
      'NOT_FOUND',
      `Subdirectory "${resolvedSubPath}" was not found in ${owner}/${repo}@${resolvedRef}.`
    );
  }

  if (selected.length === 0) {
    throw new GitHubImportError(
      'NO_SUPPORTED_FILES',
      `No supported files (.v .sv .vh .svh .hex .mem .mif .txt .binary) found in ${formatGitHubShortRef(
        owner,
        repo,
        resolvedRef,
        resolvedSubPath
      )}.`
    );
  }

  // Deterministic ordering before downloading
  selected.sort((a, b) => a.projectPath.localeCompare(b.projectPath));

  // Step 3: Concurrency-limited download from raw.githubusercontent.com/{sha}
  const results: ImportedEntry[] = new Array(selected.length);
  let nextIndex = 0;
  let completed = 0;
  let actualBytes = 0;

  onProgress?.({ phase: 'downloading', loaded: 0, total: selected.length });

  const worker = async (): Promise<void> => {
    for (;;) {
      checkAborted(signal);
      const idx = nextIndex;
      if (idx >= selected.length) return;
      nextIndex += 1;

      const target = selected[idx];
      const content = await downloadRawFile(
        fetchImpl,
        owner,
        repo,
        commitSha,
        target.repoPath,
        signal
      );

      actualBytes += byteLengthOf(content);
      if (actualBytes > maxTotalBytes) {
        throw new GitHubImportError(
          'LIMIT_EXCEEDED',
          `GitHub import exceeds maximum allowed total size (${Math.round(
            maxTotalBytes / (1024 * 1024)
          )} MB).`
        );
      }

      results[idx] = { name: target.projectPath, content };
      completed += 1;
      onProgress?.({
        phase: 'downloading',
        loaded: completed,
        total: selected.length,
        currentFile: target.projectPath,
      });
    }
  };

  const workerCount = Math.min(concurrency, selected.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  return {
    entries: results,
    owner,
    repo,
    ref: resolvedRef,
    commitSha,
    subPath: resolvedSubPath,
    kind: 'tree',
    htmlUrl: buildGitHubHtmlUrl(owner, repo, resolvedRef, resolvedSubPath, 'tree'),
    skippedCount,
  };
}

// ---------------------------------------------------------------------------
// Recent GitHub imports (localStorage)
// ---------------------------------------------------------------------------

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function loadRecentGitHubRepos(
  storage: StorageLike | null = getDefaultStorage()
): RecentGitHubRepo[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is RecentGitHubRepo =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof item.owner === 'string' &&
          typeof item.repo === 'string' &&
          typeof item.ref === 'string' &&
          typeof item.subPath === 'string' &&
          (item.kind === 'tree' || item.kind === 'blob') &&
          typeof item.htmlUrl === 'string' &&
          typeof item.lastImportedAt === 'number'
      )
      .slice(0, MAX_RECENT_REPOS);
  } catch {
    return [];
  }
}

export function saveRecentGitHubRepo(
  entry: Omit<RecentGitHubRepo, 'lastImportedAt'>,
  storage: StorageLike | null = getDefaultStorage()
): RecentGitHubRepo[] {
  const existing = loadRecentGitHubRepos(storage);
  const key = (r: Pick<RecentGitHubRepo, 'owner' | 'repo' | 'ref' | 'subPath' | 'kind'>) =>
    `${r.owner.toLowerCase()}/${r.repo.toLowerCase()}@${r.ref}:${r.subPath.toLowerCase()}:${r.kind}`;
  const targetKey = key(entry);
  const next: RecentGitHubRepo[] = [
    { ...entry, lastImportedAt: Date.now() },
    ...existing.filter((item) => key(item) !== targetKey),
  ].slice(0, MAX_RECENT_REPOS);

  if (storage) {
    try {
      storage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  }
  return next;
}
