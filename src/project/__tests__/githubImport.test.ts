import { describe, expect, it } from 'vitest';
import {
  buildGitHubHtmlUrl,
  fetchGitHubProject,
  formatGitHubShortRef,
  GitHubImportError,
  loadRecentGitHubRepos,
  parseGitHubSource,
  saveRecentGitHubRepo,
} from '../githubImport';

function makeResponse(
  body: string | object,
  init: { status?: number; headers?: Record<string, string> } = {}
): Response {
  const status = init.status ?? 200;
  const textBody = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(textBody, {
    status,
    headers: {
      'content-type': typeof body === 'string' ? 'text/plain' : 'application/json',
      ...(init.headers ?? {}),
    },
  });
}

function createMockFetch(routes: Record<string, () => Response | Promise<Response>>): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (init?.signal?.aborted) {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      throw err;
    }
    const handler = routes[url];
    if (!handler) {
      return makeResponse({ message: `Unmocked URL: ${url}` }, { status: 404 });
    }
    return handler();
  }) as typeof fetch;
}

describe('parseGitHubSource', () => {
  it('parses standard repo root URLs with .git, trailing slash, query, and hash', () => {
    expect(parseGitHubSource('https://github.com/tim941008/fpga-web-simulator')).toEqual({
      owner: 'tim941008',
      repo: 'fpga-web-simulator',
      subPath: '',
      kind: 'tree',
    });
    expect(
      parseGitHubSource('https://www.github.com/alice/my-fpga.git/?tab=readme#top')
    ).toEqual({
      owner: 'alice',
      repo: 'my-fpga',
      subPath: '',
      kind: 'tree',
    });
    expect(parseGitHubSource('github.com/alice/my-fpga/')).toEqual({
      owner: 'alice',
      repo: 'my-fpga',
      subPath: '',
      kind: 'tree',
    });
  });

  it('parses /tree/<ref> and /tree/<ref>/<subdir> URLs', () => {
    expect(parseGitHubSource('https://github.com/alice/fpga/tree/dev')).toEqual({
      owner: 'alice',
      repo: 'fpga',
      ref: 'dev',
      subPath: '',
      kind: 'tree',
      rawTreeTail: 'dev',
    });
    expect(parseGitHubSource('https://github.com/alice/fpga/tree/main/labs/lab%201')).toEqual({
      owner: 'alice',
      repo: 'fpga',
      ref: 'main',
      subPath: 'labs/lab 1',
      kind: 'tree',
      rawTreeTail: 'main/labs/lab 1',
    });
  });

  it('parses /blob/<ref>/<file> URLs', () => {
    expect(parseGitHubSource('https://github.com/alice/fpga/blob/main/rtl/top.sv')).toEqual({
      owner: 'alice',
      repo: 'fpga',
      ref: 'main',
      subPath: 'rtl/top.sv',
      kind: 'blob',
      rawTreeTail: 'main/rtl/top.sv',
    });
  });

  it('parses owner/repo shorthand with optional @ref and :subdir', () => {
    expect(parseGitHubSource('alice/fpga')).toEqual({
      owner: 'alice',
      repo: 'fpga',
      ref: undefined,
      subPath: '',
      kind: 'tree',
    });
    expect(parseGitHubSource('alice/fpga@v2.0')).toEqual({
      owner: 'alice',
      repo: 'fpga',
      ref: 'v2.0',
      subPath: '',
      kind: 'tree',
    });
    expect(parseGitHubSource('alice/fpga:rtl/counter')).toEqual({
      owner: 'alice',
      repo: 'fpga',
      ref: undefined,
      subPath: 'rtl/counter',
      kind: 'tree',
    });
    expect(parseGitHubSource('alice/fpga@feature/uart:rtl/uart')).toEqual({
      owner: 'alice',
      repo: 'fpga',
      ref: 'feature/uart',
      subPath: 'rtl/uart',
      kind: 'tree',
    });
  });

  it('applies refOverride and subPathOverride cleanly (including slash-branch blob URLs)', () => {
    expect(
      parseGitHubSource('https://github.com/alice/fpga/blob/feature/uart/src/top.v', {
        ref: 'feature/uart',
      })
    ).toEqual({
      owner: 'alice',
      repo: 'fpga',
      ref: 'feature/uart',
      subPath: 'src/top.v',
      kind: 'blob',
      rawTreeTail: undefined,
    });

    expect(
      parseGitHubSource('alice/fpga', {
        ref: 'dev',
        subPath: '/labs/lab2/',
      })
    ).toEqual({
      owner: 'alice',
      repo: 'fpga',
      ref: 'dev',
      subPath: 'labs/lab2',
      kind: 'tree',
      rawTreeTail: undefined,
    });
  });

  it('rejects invalid hosts, malformed URLs, unsupported paths, and path traversal', () => {
    const badInputs = [
      '',
      '   ',
      'https://gitlab.com/alice/fpga',
      'https://github.com/only-owner',
      'https://github.com/alice/fpga/issues/12',
      'https://github.com/alice/fpga/tree/',
      'https://github.com/alice/fpga/blob/main',
      'https://github.com/alice/fpga/tree/main/../secret',
      'alice/fpga:../etc/passwd',
      'ftp://github.com/alice/fpga',
      'not-a-repo',
    ];
    for (const input of badInputs) {
      expect(() => parseGitHubSource(input)).toThrowError(GitHubImportError);
      try {
        parseGitHubSource(input);
      } catch (err) {
        expect((err as GitHubImportError).code).toBe('INVALID_URL');
      }
    }
  });
});

describe('fetchGitHubProject', () => {
  it('resolves default_branch, pins commit SHA, preserves repo-relative paths, and filters non-HDL files', async () => {
    const sha = '1234567890abcdef1234567890abcdef12345678';
    const progressEvents: Array<{ phase: string; loaded: number; total: number }> = [];
    const fetchMock = createMockFetch({
      'https://api.github.com/repos/alice/fpga': () =>
        makeResponse({
          default_branch: 'main',
          name: 'fpga',
          owner: { login: 'Alice' },
        }),
      'https://api.github.com/repos/Alice/fpga/commits/main': () => makeResponse(sha),
      [`https://api.github.com/repos/Alice/fpga/git/trees/${sha}?recursive=1`]: () =>
        makeResponse({
          truncated: false,
          tree: [
            { path: 'README.md', type: 'blob', size: 120 },
            { path: '.github/workflows/ci.yml', type: 'blob', size: 80 },
            { path: 'rtl', type: 'tree' },
            { path: 'rtl/top.v', type: 'blob', size: 50 },
            { path: 'rtl/defs.vh', type: 'blob', size: 20 },
            { path: 'mem/rom.hex', type: 'blob', size: 12 },
          ],
        }),
      [`https://raw.githubusercontent.com/Alice/fpga/${sha}/rtl/top.v`]: () =>
        makeResponse('module top(input clk); endmodule'),
      [`https://raw.githubusercontent.com/Alice/fpga/${sha}/rtl/defs.vh`]: () =>
        makeResponse('`define W 8'),
      [`https://raw.githubusercontent.com/Alice/fpga/${sha}/mem/rom.hex`]: () =>
        makeResponse('A5\n5A\n'),
    });

    const result = await fetchGitHubProject('https://github.com/alice/fpga', {
      fetchImpl: fetchMock,
      onProgress: (p) => progressEvents.push({ phase: p.phase, loaded: p.loaded, total: p.total }),
    });

    expect(result.owner).toBe('Alice');
    expect(result.repo).toBe('fpga');
    expect(result.ref).toBe('main');
    expect(result.commitSha).toBe(sha);
    expect(result.subPath).toBe('');
    expect(result.skippedCount).toBe(2); // README.md + .github/workflows/ci.yml
    expect(result.entries).toEqual([
      { name: 'mem/rom.hex', content: 'A5\n5A\n' },
      { name: 'rtl/defs.vh', content: '`define W 8' },
      { name: 'rtl/top.v', content: 'module top(input clk); endmodule' },
    ]);
    expect(progressEvents.some((p) => p.phase === 'resolving')).toBe(true);
    expect(progressEvents.some((p) => p.phase === 'listing')).toBe(true);
    expect(progressEvents[progressEvents.length - 1]).toEqual({
      phase: 'downloading',
      loaded: 3,
      total: 3,
    });
  });

  it('strips subdirectory prefix and resolves slash-containing branch names progressively', async () => {
    const sha = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const fetchMock = createMockFetch({
      // First attempt ("feature") fails 404; second attempt ("feature/uart") succeeds
      'https://api.github.com/repos/bob/soc/commits/feature': () =>
        makeResponse({ message: 'Not Found' }, { status: 404 }),
      'https://api.github.com/repos/bob/soc/commits/feature/uart': () => makeResponse(sha),
      [`https://api.github.com/repos/bob/soc/git/trees/${sha}?recursive=1`]: () =>
        makeResponse({
          truncated: false,
          tree: [
            { path: 'other/unused.v', type: 'blob', size: 20 },
            { path: 'labs/lab1/top.sv', type: 'blob', size: 40 },
            { path: 'labs/lab1/sub/alu.sv', type: 'blob', size: 30 },
            { path: 'labs/lab1/notes.pdf', type: 'blob', size: 999 },
          ],
        }),
      [`https://raw.githubusercontent.com/bob/soc/${sha}/labs/lab1/top.sv`]: () =>
        makeResponse('module top; endmodule'),
      [`https://raw.githubusercontent.com/bob/soc/${sha}/labs/lab1/sub/alu.sv`]: () =>
        makeResponse('module alu; endmodule'),
    });

    const result = await fetchGitHubProject(
      'https://github.com/bob/soc/tree/feature/uart/labs/lab1',
      { fetchImpl: fetchMock }
    );

    expect(result.ref).toBe('feature/uart');
    expect(result.subPath).toBe('labs/lab1');
    expect(result.entries).toEqual([
      { name: 'sub/alu.sv', content: 'module alu; endmodule' },
      { name: 'top.sv', content: 'module top; endmodule' },
    ]);
    expect(result.htmlUrl).toBe('https://github.com/bob/soc/tree/feature/uart/labs/lab1');
  });

  it('supports single-file /blob/ imports and rejects unsupported extensions', async () => {
    const sha = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const fetchMock = createMockFetch({
      'https://api.github.com/repos/bob/soc/commits/main': () => makeResponse(sha),
      [`https://raw.githubusercontent.com/bob/soc/${sha}/src/counter.v`]: () =>
        makeResponse('module counter; endmodule'),
    });

    const ok = await fetchGitHubProject('https://github.com/bob/soc/blob/main/src/counter.v', {
      fetchImpl: fetchMock,
    });
    expect(ok.kind).toBe('blob');
    expect(ok.entries).toEqual([{ name: 'counter.v', content: 'module counter; endmodule' }]);

    await expect(
      fetchGitHubProject('https://github.com/bob/soc/blob/main/README.md', {
        fetchImpl: fetchMock,
      })
    ).rejects.toMatchObject({ code: 'NO_SUPPORTED_FILES' });
  });

  it('falls back to GitHub Contents API when git tree is truncated and subPath is specified', async () => {
    const sha = 'cccccccccccccccccccccccccccccccccccccccc';
    const fetchMock = createMockFetch({
      'https://api.github.com/repos/big/monorepo/commits/main': () => makeResponse(sha),
      [`https://api.github.com/repos/big/monorepo/git/trees/${sha}?recursive=1`]: () =>
        makeResponse({ truncated: true, tree: [] }),
      [`https://api.github.com/repos/big/monorepo/contents/fpga/demo?ref=${sha}`]: () =>
        makeResponse([
          { type: 'file', name: 'top.v', path: 'fpga/demo/top.v', size: 25 },
          { type: 'dir', name: 'sub', path: 'fpga/demo/sub' },
          { type: 'dir', name: '.hidden', path: 'fpga/demo/.hidden' },
        ]),
      [`https://api.github.com/repos/big/monorepo/contents/fpga/demo/sub?ref=${sha}`]: () =>
        makeResponse([
          { type: 'file', name: 'clkdiv.v', path: 'fpga/demo/sub/clkdiv.v', size: 30 },
        ]),
      [`https://raw.githubusercontent.com/big/monorepo/${sha}/fpga/demo/top.v`]: () =>
        makeResponse('module top; endmodule'),
      [`https://raw.githubusercontent.com/big/monorepo/${sha}/fpga/demo/sub/clkdiv.v`]: () =>
        makeResponse('module clkdiv; endmodule'),
    });

    const res = await fetchGitHubProject('big/monorepo@main:fpga/demo', { fetchImpl: fetchMock });
    expect(res.entries.map((e) => e.name)).toEqual(['sub/clkdiv.v', 'top.v']);

    // Without subPath, truncated tree fails cleanly with TRUNCATED_TREE
    await expect(
      fetchGitHubProject('big/monorepo@main', { fetchImpl: fetchMock })
    ).rejects.toMatchObject({ code: 'TRUNCATED_TREE' });
  });

  it('reports RATE_LIMITED with resetAt when GitHub returns 403 remaining=0', async () => {
    const resetEpoch = 1_800_000_000;
    const fetchMock = createMockFetch({
      'https://api.github.com/repos/alice/fpga': () =>
        makeResponse(
          { message: 'API rate limit exceeded' },
          {
            status: 403,
            headers: {
              'x-ratelimit-remaining': '0',
              'x-ratelimit-reset': String(resetEpoch),
            },
          }
        ),
    });

    try {
      await fetchGitHubProject('alice/fpga', { fetchImpl: fetchMock });
      expect.unreachable('should throw');
    } catch (err) {
      expect(err).toBeInstanceOf(GitHubImportError);
      const ghErr = err as GitHubImportError;
      expect(ghErr.code).toBe('RATE_LIMITED');
      expect(ghErr.resetAt?.getTime()).toBe(resetEpoch * 1000);
    }
  });

  it('reports NOT_FOUND when repository or subdirectory does not exist', async () => {
    const sha = 'dddddddddddddddddddddddddddddddddddddddd';
    const fetchMock = createMockFetch({
      'https://api.github.com/repos/alice/private-repo': () =>
        makeResponse({ message: 'Not Found' }, { status: 404 }),
      'https://api.github.com/repos/alice/pub/commits/main': () => makeResponse(sha),
      [`https://api.github.com/repos/alice/pub/git/trees/${sha}?recursive=1`]: () =>
        makeResponse({
          truncated: false,
          tree: [{ path: 'rtl/top.v', type: 'blob', size: 20 }],
        }),
    });

    await expect(
      fetchGitHubProject('alice/private-repo', { fetchImpl: fetchMock })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    await expect(
      fetchGitHubProject('alice/pub@main:nonexistent', { fetchImpl: fetchMock })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('enforces maxFiles and maxTotalBytes limits before downloading', async () => {
    const sha = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
    let rawDownloadCalls = 0;
    const fetchMock = createMockFetch({
      'https://api.github.com/repos/alice/big/commits/main': () => makeResponse(sha),
      [`https://api.github.com/repos/alice/big/git/trees/${sha}?recursive=1`]: () =>
        makeResponse({
          truncated: false,
          tree: [
            { path: 'a.v', type: 'blob', size: 500 },
            { path: 'b.v', type: 'blob', size: 500 },
            { path: 'c.v', type: 'blob', size: 500 },
          ],
        }),
      [`https://raw.githubusercontent.com/alice/big/${sha}/a.v`]: () => {
        rawDownloadCalls += 1;
        return makeResponse('module a; endmodule');
      },
    });

    await expect(
      fetchGitHubProject('alice/big@main', { fetchImpl: fetchMock, maxFiles: 2 })
    ).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' });
    expect(rawDownloadCalls).toBe(0);

    await expect(
      fetchGitHubProject('alice/big@main', { fetchImpl: fetchMock, maxTotalBytes: 800 })
    ).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' });
    expect(rawDownloadCalls).toBe(0);
  });

  it('aborts cleanly when AbortSignal is triggered', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchMock = createMockFetch({});
    await expect(
      fetchGitHubProject('alice/fpga', {
        fetchImpl: fetchMock,
        signal: controller.signal,
      })
    ).rejects.toMatchObject({ code: 'ABORTED' });
  });
});

describe('recent GitHub repos & URL formatting helpers', () => {
  it('formats HTML URLs and short labels cleanly', () => {
    expect(buildGitHubHtmlUrl('alice', 'fpga')).toBe('https://github.com/alice/fpga');
    expect(buildGitHubHtmlUrl('alice', 'fpga', 'main', 'rtl/lab1')).toBe(
      'https://github.com/alice/fpga/tree/main/rtl/lab1'
    );
    expect(formatGitHubShortRef('alice', 'fpga', 'main', 'rtl/lab1')).toBe(
      'alice/fpga@main:rtl/lab1'
    );
  });

  it('deduplicates and caps recent GitHub repos in storage', () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
    };

    for (let i = 1; i <= 6; i++) {
      saveRecentGitHubRepo(
        {
          owner: 'alice',
          repo: `repo-${i}`,
          ref: 'main',
          subPath: '',
          kind: 'tree',
          htmlUrl: `https://github.com/alice/repo-${i}`,
        },
        storage
      );
    }

    const loaded = loadRecentGitHubRepos(storage);
    expect(loaded).toHaveLength(5);
    expect(loaded[0].repo).toBe('repo-6');
    expect(loaded.some((r) => r.repo === 'repo-1')).toBe(false);

    // Re-saving an existing repo promotes it to the top without duplicating
    saveRecentGitHubRepo(
      {
        owner: 'ALICE',
        repo: 'REPO-3',
        ref: 'main',
        subPath: '',
        kind: 'tree',
        htmlUrl: 'https://github.com/ALICE/REPO-3',
      },
      storage
    );
    const deduped = loadRecentGitHubRepos(storage);
    expect(deduped).toHaveLength(5);
    expect(deduped[0].repo).toBe('REPO-3');
  });
});
