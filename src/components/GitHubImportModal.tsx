import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  FolderGit2,
  GitBranch,
  Loader2,
  X,
} from 'lucide-react';
import {
  fetchGitHubProject,
  formatGitHubShortRef,
  GitHubImportError,
  GitHubImportProgress,
  GitHubImportResult,
  loadRecentGitHubRepos,
  RecentGitHubRepo,
  saveRecentGitHubRepo,
} from '../project/githubImport';
import { UiTheme } from '../config/uiPreferences';
import { TranslationDict } from '../i18n/translations';

export type GitHubImportMode = 'replace' | 'append';

interface GitHubImportModalProps {
  open: boolean;
  defaultMode: GitHubImportMode;
  allowModeSwitch?: boolean;
  initialUrl?: string;
  theme: UiTheme;
  t: TranslationDict;
  onClose: () => void;
  onImported: (result: GitHubImportResult, mode: GitHubImportMode) => void;
}

export function formatGitHubErrorMessage(err: unknown, t: TranslationDict): string {
  if (err instanceof GitHubImportError) {
    switch (err.code) {
      case 'INVALID_URL':
        return t.githubErrorInvalidUrl;
      case 'NOT_FOUND':
        return `${t.githubErrorNotFound} (${err.message})`;
      case 'RATE_LIMITED': {
        const resetHint = err.resetAt ? ` (${err.resetAt.toLocaleTimeString()})` : '';
        return `${t.githubErrorRateLimited}${resetHint}`;
      }
      case 'TRUNCATED_TREE':
        return t.githubErrorTruncated;
      case 'NO_SUPPORTED_FILES':
        return t.githubErrorNoFiles;
      case 'LIMIT_EXCEEDED':
        return t.githubErrorLimitExceeded;
      case 'ABORTED':
        return t.githubErrorAborted;
      case 'NETWORK_ERROR':
      default:
        return `${t.githubErrorNetwork} (${err.message})`;
    }
  }
  return err instanceof Error ? err.message : String(err);
}

export const GitHubImportModal: React.FC<GitHubImportModalProps> = ({
  open,
  defaultMode,
  allowModeSwitch = true,
  initialUrl = '',
  theme,
  t,
  onClose,
  onImported,
}) => {
  const isWarm = theme === 'warm-lab';
  const [urlInput, setUrlInput] = useState(initialUrl);
  const [branchInput, setBranchInput] = useState('');
  const [subdirInput, setSubdirInput] = useState('');
  const [mode, setMode] = useState<GitHubImportMode>(defaultMode);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<GitHubImportProgress | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [recentRepos, setRecentRepos] = useState<RecentGitHubRepo[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setMode(defaultMode);
    if (initialUrl) setUrlInput(initialUrl);
    setBranchInput('');
    setSubdirInput('');
    setErrorMsg(null);
    setProgress(null);
    setRecentRepos(loadRecentGitHubRepos());
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open, defaultMode, initialUrl]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        abortRef.current?.abort();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  if (!open) return null;

  const runImport = async (
    targetUrl: string,
    refOverride?: string,
    subPathOverride?: string
  ) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setErrorMsg(null);
    setProgress({ phase: 'resolving', loaded: 0, total: 1 });

    try {
      const result = await fetchGitHubProject(targetUrl, {
        refOverride: refOverride?.trim() || undefined,
        subPathOverride: subPathOverride?.trim() || undefined,
        signal: controller.signal,
        onProgress: (p) => setProgress(p),
      });

      const updatedRecent = saveRecentGitHubRepo({
        owner: result.owner,
        repo: result.repo,
        ref: result.ref,
        subPath: result.subPath,
        kind: result.kind,
        htmlUrl: result.htmlUrl,
      });
      setRecentRepos(updatedRecent);
      setLoading(false);
      setProgress(null);
      abortRef.current = null;
      onImported(result, mode);
      onClose();
    } catch (err) {
      setLoading(false);
      setProgress(null);
      abortRef.current = null;
      if (err instanceof GitHubImportError && err.code === 'ABORTED') {
        setErrorMsg(t.githubErrorAborted);
      } else {
        setErrorMsg(formatGitHubErrorMessage(err, t));
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    void runImport(urlInput, branchInput, subdirInput);
  };

  const handleCancelOrClose = () => {
    if (loading) {
      abortRef.current?.abort();
      return;
    }
    onClose();
  };

  const progressText = (() => {
    if (!progress) return '';
    if (progress.phase === 'resolving') return t.githubPhaseResolving;
    if (progress.phase === 'listing') return t.githubPhaseListing;
    return t.githubPhaseDownloading
      .replace('{loaded}', String(progress.loaded))
      .replace('{total}', String(progress.total));
  })();

  const progressPct =
    progress && progress.phase === 'downloading' && progress.total > 0
      ? Math.round((progress.loaded / progress.total) * 100)
      : progress?.phase === 'listing'
      ? 25
      : 10;

  const focusBorder = isWarm
    ? 'border-amber-500/35 focus:border-amber-400'
    : 'border-indigo-500/35 focus:border-emerald-400';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !loading) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="github-import-title"
        className={`w-full max-w-lg bg-slate-900 border rounded-2xl shadow-2xl overflow-hidden ${
          isWarm ? 'border-amber-500/40' : 'border-emerald-500/35'
        }`}
      >
        {/* Header */}
        <div
          className={`flex items-center justify-between px-5 py-4 border-b ${
            isWarm ? 'border-amber-500/25 bg-slate-950/60' : 'border-slate-800 bg-slate-950/60'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div
              className={`w-8 h-8 rounded-xl border flex items-center justify-center ${
                isWarm
                  ? 'bg-amber-500/15 border-amber-400/40 text-amber-300'
                  : 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
              }`}
            >
              <FolderGit2 className="w-4 h-4" />
            </div>
            <div>
              <h2 id="github-import-title" className="text-sm font-bold text-white">
                {t.githubModalTitle}
              </h2>
              <p className="text-[11px] text-slate-400">{t.githubModalSubtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleCancelOrClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition"
            title={t.githubCloseBtn}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-200">
              {t.githubUrlLabel}
            </label>
            <input
              ref={inputRef}
              type="text"
              value={urlInput}
              disabled={loading}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder={t.githubUrlPlaceholder}
              className={`w-full bg-slate-950 border rounded-xl px-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none disabled:opacity-60 ${focusBorder}`}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="flex items-center gap-1 text-xs font-medium text-slate-300">
                <GitBranch className="w-3 h-3 text-slate-400" />
                {t.githubBranchLabel}
              </label>
              <input
                type="text"
                value={branchInput}
                disabled={loading}
                onChange={(e) => setBranchInput(e.target.value)}
                placeholder={t.githubBranchPlaceholder}
                className={`w-full bg-slate-950 border rounded-xl px-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none disabled:opacity-60 ${focusBorder}`}
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300">
                {t.githubSubdirLabel}
              </label>
              <input
                type="text"
                value={subdirInput}
                disabled={loading}
                onChange={(e) => setSubdirInput(e.target.value)}
                placeholder={t.githubSubdirPlaceholder}
                className={`w-full bg-slate-950 border rounded-xl px-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none disabled:opacity-60 ${focusBorder}`}
              />
            </div>
          </div>

          {allowModeSwitch && (
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-300">
                {t.githubModeLabel}
              </span>
              <div className="flex flex-wrap gap-2">
                {(['replace', 'append'] as const).map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    disabled={loading}
                    onClick={() => setMode(opt)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition ${
                      mode === opt
                        ? isWarm
                          ? 'bg-amber-500/20 text-amber-200 border-amber-400/50'
                          : 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50'
                        : 'bg-slate-950 text-slate-400 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    {opt === 'replace' ? t.githubModeReplace : t.githubModeAppend}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Progress */}
          {loading && progress && (
            <div
              className={`rounded-xl border p-3 space-y-2 ${
                isWarm
                  ? 'bg-amber-950/25 border-amber-500/35'
                  : 'bg-emerald-950/25 border-emerald-500/35'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-2 text-slate-200 font-medium">
                  <Loader2
                    className={`w-3.5 h-3.5 animate-spin ${
                      isWarm ? 'text-amber-400' : 'text-emerald-400'
                    }`}
                  />
                  {progressText}
                </span>
                {progress.currentFile && (
                  <span className="font-mono text-[11px] text-slate-400 truncate max-w-[200px]">
                    {progress.currentFile}
                  </span>
                )}
              </div>
              <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-150 ${
                    isWarm ? 'bg-amber-400' : 'bg-emerald-400'
                  }`}
                  style={{ width: `${Math.max(8, Math.min(100, progressPct))}%` }}
                />
              </div>
            </div>
          )}

          {/* Error */}
          {errorMsg && (
            <div className="rounded-xl border border-rose-500/45 bg-rose-950/35 p-3 text-xs text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
              <span className="break-words">{errorMsg}</span>
            </div>
          )}

          {/* Recent Repositories */}
          {!loading && recentRepos.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <Clock className="w-3 h-3" />
                {t.githubRecentTitle}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {recentRepos.map((rec) => {
                  const label = formatGitHubShortRef(
                    rec.owner,
                    rec.repo,
                    rec.ref,
                    rec.subPath
                  );
                  return (
                    <button
                      key={`${rec.htmlUrl}-${rec.lastImportedAt}`}
                      type="button"
                      onClick={() => {
                        setUrlInput(rec.htmlUrl);
                        setBranchInput('');
                        setSubdirInput('');
                        void runImport(rec.htmlUrl);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-mono bg-slate-950 border border-slate-800 text-slate-300 transition truncate max-w-full ${
                        isWarm
                          ? 'hover:border-amber-500/50 hover:text-amber-200'
                          : 'hover:border-emerald-500/50 hover:text-emerald-200'
                      }`}
                      title={rec.htmlUrl}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <p className="text-[11px] text-slate-500">{t.githubPublicHint}</p>

          {/* Actions */}
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={handleCancelOrClose}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-300 bg-slate-800 hover:bg-slate-700 border border-slate-700 transition"
            >
              {loading ? t.githubCancelBtn : t.githubCloseBtn}
            </button>
            <button
              type="submit"
              disabled={loading || !urlInput.trim()}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold border transition disabled:opacity-50 disabled:cursor-not-allowed ${
                isWarm
                  ? 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-100 border-amber-400/50'
                  : 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-100 border-emerald-400/50'
              }`}
            >
              {loading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FolderGit2 className="w-3.5 h-3.5" />
              )}
              {t.githubImportBtn}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
