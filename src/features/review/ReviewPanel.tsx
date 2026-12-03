import { useCallback, useMemo, useRef, useState } from "react";
import {
  FolderGit2,
  GitCompareArrows,
  Loader2,
  PanelLeft,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
} from "lucide-react";
import { beagleApi } from "../../api/beagleApi";
import { t, tn } from "../../i18n";
import { useApp } from "../../hooks/AppStateProvider";
import { DiffFileCard } from "./DiffFileCard";
import { DiffFileTree } from "./DiffFileTree";
import { ReviewOverviewCard } from "./ReviewOverviewCard";
import { SearchableSelect } from "./SearchableSelect";
import { noteMatchesFile } from "./reviewPrompts";

export function ReviewPanel({ compact = false }: { compact?: boolean }) {
  const { review, currentProvider, setAppError } = useApp();
  const [treeOpenInSplit, setTreeOpenInSplit] = useState(false);
  const [treeOpenInFull, setTreeOpenInFull] = useState(true);
  const [activeFileKey, setActiveFileKey] = useState<string | null>(null);
  const [expandTokens, setExpandTokens] = useState<Record<string, number>>({});
  const scrollRef = useRef<HTMLDivElement>(null);

  const handleOpenInEditor = useCallback(
    (repoPath: string, filePath: string, line?: number) => {
      void beagleApi
        .openInEditor({ cwd: repoPath, target: filePath, line })
        .then((res) => {
          if (res && res.ok === false && res.error) setAppError(res.error);
        })
        .catch((err: Error) => setAppError(err.message));
    },
    [setAppError],
  );

  const showTree = compact ? treeOpenInSplit : treeOpenInFull;
  const toggleTree = () =>
    compact ? setTreeOpenInSplit((v) => !v) : setTreeOpenInFull((v) => !v);

  const repos = review.diffData?.repos || [];
  const multiRepo = repos.length > 1;
  const singleRepo = repos.length === 1;

  const selectedRepo = useMemo(() => {
    if (repos.length === 0) return null;
    return repos.find((r) => r.id === review.selectedRepoId) || repos[0];
  }, [repos, review.selectedRepoId]);

  const visibleRepos = useMemo(
    () => (selectedRepo ? [selectedRepo] : []),
    [selectedRepo],
  );

  const projectOptions = useMemo(
    () =>
      repos.map((r) => ({
        value: r.id,
        label: r.name,
        badge: String(r.stats.files),
        sublabel:
          r.mode === "branch" && r.baseBranch
            ? `${r.currentBranch} → ${r.baseBranch}`
            : `${r.currentBranch} · ${t("review.localShort")}`,
      })),
    [repos],
  );

  const totalVisibleFiles = useMemo(
    () => visibleRepos.reduce((acc, r) => acc + r.files.length, 0),
    [visibleRepos],
  );

  const reviewedCount = useMemo(() => {
    let count = 0;
    for (const r of visibleRepos) {
      for (const f of r.files) {
        if (review.reviewedFiles[`${r.id}::${f.path}`]) count++;
      }
    }
    return count;
  }, [review.reviewedFiles, visibleRepos]);

  const progressPct =
    totalVisibleFiles > 0 ? Math.round((reviewedCount / totalVisibleFiles) * 100) : 0;

  const commentReposSummary = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of review.draftComments) {
      counts.set(c.repoName, (counts.get(c.repoName) || 0) + 1);
    }
    return [...counts.entries()];
  }, [review.draftComments]);

  const scrollToFile = (fileKey: string) => {
    setActiveFileKey(fileKey);
    setExpandTokens((prev) => ({ ...prev, [fileKey]: (prev[fileKey] || 0) + 1 }));
    requestAnimationFrame(() => {
      const el = document.getElementById(`review-file-${encodeURIComponent(fileKey)}`);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    if (compact) setTreeOpenInSplit(false);
  };

  const providerName = currentProvider?.name || "CLI";

  return (
    <div className="flex-1 flex flex-col bg-[#f7f5ef] overflow-hidden relative min-w-0">
      {/* REVIEW TOOLBAR */}
      <div className="px-3 py-2 border-b border-[#e4dfd3] bg-[#fcfbfa] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={toggleTree}
            className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-lg border transition-colors ${
              showTree
                ? "bg-[#1c1b18] text-white border-[#1c1b18]"
                : "bg-[#f7f5ef] text-[#3d382e] border-[#dfdacd] hover:bg-[#ede9de]"
            }`}
          >
            <PanelLeft className="w-3.5 h-3.5" />
            <span>{t("review.filesButton", { count: totalVisibleFiles })}</span>
          </button>

          {multiRepo && selectedRepo && (
            <SearchableSelect
              value={selectedRepo.id}
              options={projectOptions}
              onChange={(val) => review.setSelectedRepoId(val)}
              placeholder={t("review.searchProjectPlaceholder")}
              emptyLabel={t("review.noMatchingProjects")}
              ariaLabel={t("review.filterProject")}
              icon={<FolderGit2 className="w-3.5 h-3.5 text-[#6b6357] shrink-0" />}
            />
          )}

          {totalVisibleFiles > 0 && (
            <div className="inline-flex items-center gap-2 text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-[#f7f5ef] border border-[#e4dfd3] text-[#5c5446]">
              <span>
                {t("review.progressCount", { done: reviewedCount, total: totalVisibleFiles })}
              </span>
              <span className="w-12 h-1.5 rounded-full bg-[#dfdacd] overflow-hidden">
                <span
                  className="block h-full bg-emerald-600 transition-all"
                  style={{ width: `${progressPct}%` }}
                />
              </span>
            </div>
          )}

          {!compact && (
            <div className="inline-flex items-center p-0.5 rounded-lg bg-[#ede9de] border border-[#dfdacd]">
              <button
                type="button"
                onClick={() => review.setDiffStyle("unified")}
                className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-md transition-colors ${
                  review.diffStyle === "unified"
                    ? "bg-[#fcfbfa] text-[#1c1b18] shadow-xs"
                    : "text-[#6b6357]"
                }`}
              >
                {t("review.styleUnified")}
              </button>
              <button
                type="button"
                onClick={() => review.setDiffStyle("side-by-side")}
                className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-md transition-colors ${
                  review.diffStyle === "side-by-side"
                    ? "bg-[#fcfbfa] text-[#1c1b18] shadow-xs"
                    : "text-[#6b6357]"
                }`}
              >
                {t("review.styleSideBySide")}
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={review.isAnnotating || (review.diffData?.totalFiles || 0) === 0}
            onClick={() => void review.requestAiAnnotations()}
            className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 hover:bg-amber-100 disabled:opacity-45 transition-colors"
            title={t("review.annotateHint")}
          >
            {review.isAnnotating ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>
              {review.isAnnotating ? t("review.annotating") : t("review.annotateDiff")}
            </span>
          </button>

          {(review.aiSummary || review.aiNotes.length > 0) && (
            <button
              type="button"
              onClick={() => void review.clearAiNotes()}
              title={t("review.clearNotesTitle")}
              className="p-1.5 rounded-lg border border-[#dfdacd] bg-[#fcfbfa] text-[#6b6357] hover:text-rose-700 hover:bg-[#ede9de] transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            disabled={review.loading}
            onClick={() => void review.refreshDiff()}
            title={t("review.refreshTitle")}
            className="p-1.5 rounded-lg border border-[#dfdacd] bg-[#fcfbfa] text-[#5c5446] hover:bg-[#ede9de] transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${review.loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* BODY: FILE TREE + CONTINUOUS VERTICAL DIFF STREAM */}
      <div className="flex-1 flex overflow-hidden relative">
        {showTree && (
          <DiffFileTree
            repos={visibleRepos}
            aiNotes={review.aiNotes}
            draftComments={review.draftComments}
            reviewedFiles={review.reviewedFiles}
            activeFileKey={activeFileKey}
            onSelectFile={scrollToFile}
          />
        )}

        <div
          ref={scrollRef}
          className="flex-1 overflow-y-auto p-3.5 pb-24 space-y-4 min-w-0"
        >
          {review.loading && !review.diffData && (
            <div className="flex items-center justify-center gap-2 py-16 text-xs text-[#7d7565]">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>{t("review.loadingDiff")}</span>
            </div>
          )}

          {!review.loading && review.diffData && repos.length === 0 && (
            <div className="flex flex-col items-center justify-center text-center py-16 px-6 gap-2 text-[#7d7565]">
              <GitCompareArrows className="w-8 h-8 opacity-40" />
              <p className="text-sm font-semibold text-[#3d382e]">{t("review.noGitRepoTitle")}</p>
              <p className="text-xs max-w-md">{t("review.noGitRepoDesc")}</p>
            </div>
          )}

          {review.aiSummary && (
            <ReviewOverviewCard
              summary={review.aiSummary}
              summaryComments={review.draftComments.filter((c) => c.filePath === "__summary__")}
              onAddComment={review.addSummaryComment}
              onRemoveComment={review.removeDraftComment}
            />
          )}

          {visibleRepos.map((repo) => {
            const scopeValue =
              repo.mode === "working" ? "__working__" : repo.baseBranch || repo.defaultBase;
            const branchOptions = [
              {
                value: "__working__",
                label: t("review.localChanges"),
                badge: t("review.localShort"),
              },
              ...repo.branches.map((b) => ({
                value: b,
                label: b,
                badge: b === repo.defaultBase ? "default" : undefined,
              })),
            ];
            return (
              <section key={repo.id} className="space-y-3">
                {/* REPO BANNER WITH SEARCHABLE TARGET BRANCH PICKER */}
                <div className="px-3 py-2 rounded-xl bg-[#ede9de] border border-[#dfdacd] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <FolderGit2 className="w-4 h-4 text-[#5c5446] shrink-0" />
                    <span className="font-mono text-xs font-bold text-[#1c1b18] truncate">
                      {repo.name}
                    </span>
                    <span className="text-[11px] text-[#6b6357] shrink-0">
                      {tn("review.fileCount", repo.stats.files)} ·{" "}
                      <span className="font-mono font-bold text-emerald-700">
                        +{repo.stats.additions}
                      </span>{" "}
                      <span className="font-mono font-bold text-rose-700">
                        -{repo.stats.deletions}
                      </span>
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 text-[11px] font-mono">
                    <span className="px-2 py-0.5 rounded bg-[#fcfbfa] border border-[#d4cdbd] text-[#4e483d] font-semibold">
                      {repo.currentBranch}
                    </span>
                    <span className="text-[#8c8270]">→</span>
                    <SearchableSelect
                      value={scopeValue}
                      options={branchOptions}
                      onChange={(val) => {
                        if (val === "__working__") {
                          review.setRepoOverride(repo.id, { mode: "working" });
                        } else {
                          review.setRepoOverride(repo.id, { mode: "branch", baseBranch: val });
                        }
                      }}
                      placeholder={t("review.searchBranchPlaceholder")}
                      emptyLabel={t("review.noMatchingBranches")}
                      ariaLabel={t("review.targetBranchLabel", { repo: repo.name })}
                      align="right"
                      mono
                      triggerClassName="bg-[#fcfbfa] border-[#d4cdbd] text-[#1c1b18] hover:bg-[#f7f5ef]"
                    />
                  </div>
                </div>

                {repo.error && (
                  <div className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
                    {repo.error}
                  </div>
                )}

                {!repo.error && repo.files.length === 0 && (
                  <div className="px-4 py-6 rounded-xl border border-dashed border-[#d4cdbd] bg-[#fcfbfa] text-center text-xs text-[#7d7565]">
                    {t("review.noChangesInRepo")}
                  </div>
                )}

                {repo.files.map((file, fileIdx) => {
                  const fileKey = `${repo.id}::${file.path}`;
                  const fileNotes = review.aiNotes.filter((n) =>
                    noteMatchesFile(n, repo.name, file.path, singleRepo),
                  );
                  const fileComments = review.draftComments.filter(
                    (c) => c.repoId === repo.id && c.filePath === file.path,
                  );
                  const autoCollapse =
                    totalVisibleFiles > 5 &&
                    fileIdx >= 3 &&
                    fileNotes.length === 0 &&
                    fileComments.length === 0;
                  return (
                    <DiffFileCard
                      key={fileKey}
                      fileKey={fileKey}
                      repoId={repo.id}
                      repoName={repo.name}
                      repoPath={repo.path}
                      showRepoBadge={multiRepo}
                      file={file}
                      diffStyle={compact ? "unified" : review.diffStyle}
                      defaultCollapsed={autoCollapse}
                      forceExpandToken={expandTokens[fileKey] || 0}
                      isReviewed={!!review.reviewedFiles[fileKey]}
                      aiNotes={fileNotes}
                      draftComments={fileComments}
                      activeComment={review.activeComment}
                      onToggleReviewed={() => review.toggleFileReviewed(fileKey)}
                      onOpenInEditor={handleOpenInEditor}
                      onStartComment={(target) => review.setActiveComment(target)}
                      onCancelComment={() => review.setActiveComment(null)}
                      onSaveComment={review.saveDraftComment}
                      onRemoveComment={review.removeDraftComment}
                    />
                  );
                })}
              </section>
            );
          })}
        </div>

        {/* STICKY BOTTOM REVIEW SUBMIT BAR */}
        {review.draftComments.length > 0 && (
          <div className="absolute bottom-3 left-3 right-3 z-20 rounded-xl bg-[#1c1b18] text-white px-4 py-2.5 shadow-xl flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs flex-wrap">
              <span className="px-2.5 py-0.5 rounded-full bg-amber-400 text-[#1c1b18] font-bold text-[11px]">
                {tn("review.pendingComments", review.draftComments.length)}
              </span>
              {commentReposSummary.length > 1 && (
                <span className="text-white/75 text-[11.5px]">
                  {commentReposSummary.map(([name, count]) => `${name} (${count})`).join(" · ")}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={review.clearDraftComments}
                className="text-xs font-semibold px-2.5 py-1 rounded-lg border border-white/25 text-white/80 hover:text-white transition-colors"
              >
                {t("review.clearDrafts")}
              </button>
              <button
                type="button"
                onClick={() => void review.submitReview()}
                className="inline-flex items-center gap-1.5 text-xs font-bold px-3.5 py-1.5 rounded-lg bg-white text-[#1c1b18] hover:opacity-90 transition-opacity"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{t("review.sendReviewToSession", { provider: providerName })}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
