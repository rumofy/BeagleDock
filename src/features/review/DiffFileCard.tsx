import { memo, useEffect, useMemo, useState } from "react";
import { Check, ChevronDown, ChevronRight, Code2, MessageSquare, Sparkles } from "lucide-react";
import { editorAvailable } from "../../api/beagleApi";
import { t } from "../../i18n";
import type { ReviewDiffFile, ReviewNote } from "../../types/api";
import type { ActiveCommentTarget, DiffLayoutStyle, ReviewDraftComment } from "./types";
import { DiffHunk } from "./DiffHunk";

interface DiffFileCardProps {
  fileKey: string;
  repoId: string;
  repoName: string;
  repoPath: string;
  showRepoBadge: boolean;
  file: ReviewDiffFile;
  diffStyle: DiffLayoutStyle;
  defaultCollapsed?: boolean;
  forceExpandToken?: number;
  isReviewed: boolean;
  aiNotes: ReviewNote[];
  draftComments: ReviewDraftComment[];
  activeComment: ActiveCommentTarget | null;
  onToggleReviewed: () => void;
  onOpenInEditor: (repoPath: string, filePath: string, line?: number) => void;
  onStartComment: (target: ActiveCommentTarget) => void;
  onCancelComment: () => void;
  onSaveComment: (target: ActiveCommentTarget, body: string) => void;
  onRemoveComment: (id: string) => void;
}

function statusBadge(status: ReviewDiffFile["status"]): { label: string; cls: string } {
  switch (status) {
    case "added":
      return { label: t("review.statusAdded"), cls: "bg-emerald-100 text-emerald-800" };
    case "untracked":
      return { label: t("review.statusUntracked"), cls: "bg-emerald-100 text-emerald-800" };
    case "deleted":
      return { label: t("review.statusDeleted"), cls: "bg-rose-100 text-rose-800" };
    case "renamed":
      return { label: t("review.statusRenamed"), cls: "bg-blue-100 text-blue-800" };
    default:
      return { label: t("review.statusModified"), cls: "bg-[#ede9de] text-[#5c5446]" };
  }
}

export const DiffFileCard = memo(function DiffFileCard({
  fileKey,
  repoId,
  repoName,
  repoPath,
  showRepoBadge,
  file,
  diffStyle,
  defaultCollapsed = false,
  forceExpandToken = 0,
  isReviewed,
  aiNotes,
  draftComments,
  activeComment,
  onToggleReviewed,
  onOpenInEditor,
  onStartComment,
  onCancelComment,
  onSaveComment,
  onRemoveComment,
}: DiffFileCardProps) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  useEffect(() => {
    if (forceExpandToken > 0) setCollapsed(false);
  }, [forceExpandToken]);
  const badge = statusBadge(file.status);

  // Assign each AI note to the hunk whose new-line range best contains it (fallback: hunk 0).
  const notesByHunk = useMemo(() => {
    const map = new Map<number, ReviewNote[]>();
    if (file.hunks.length === 0) return map;
    for (const note of aiNotes) {
      let bestIdx = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      file.hunks.forEach((h, idx) => {
        const start = h.newStart;
        const end = h.newStart + Math.max(h.newLines - 1, 0);
        const dist =
          note.lineStart >= start && note.lineStart <= end
            ? 0
            : Math.min(Math.abs(note.lineStart - start), Math.abs(note.lineStart - end));
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = idx;
        }
      });
      const arr = map.get(bestIdx) || [];
      arr.push(note);
      map.set(bestIdx, arr);
    }
    return map;
  }, [aiNotes, file.hunks]);

  // Assign each saved draft comment to the hunk whose lines contain it.
  const commentsByHunk = useMemo(() => {
    const map = new Map<number, ReviewDraftComment[]>();
    if (file.hunks.length === 0) return map;
    for (const c of draftComments) {
      let bestIdx = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      file.hunks.forEach((h, idx) => {
        const start = c.side === "old" ? h.oldStart : h.newStart;
        const count = c.side === "old" ? h.oldLines : h.newLines;
        const end = start + Math.max(count - 1, 0);
        const dist =
          c.lineEnd >= start && c.lineEnd <= end
            ? 0
            : Math.min(Math.abs(c.lineEnd - start), Math.abs(c.lineEnd - end));
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = idx;
        }
      });
      const arr = map.get(bestIdx) || [];
      arr.push(c);
      map.set(bestIdx, arr);
    }
    return map;
  }, [draftComments, file.hunks]);

  const isOpen = !collapsed;

  return (
    <div
      id={`review-file-${encodeURIComponent(fileKey)}`}
      className={`rounded-xl border border-[#dfdacd] bg-white overflow-hidden shadow-xs transition-opacity ${
        isReviewed && collapsed ? "opacity-75" : ""
      }`}
    >
      <div className="px-3 py-2 bg-[#f5f2ea] border-b border-[#e4dfd3] flex items-center justify-between gap-2 flex-wrap">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="flex items-center gap-2 min-w-0 text-left flex-1"
        >
          {isOpen ? (
            <ChevronDown className="w-4 h-4 text-[#7d7565] shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-[#7d7565] shrink-0" />
          )}
          {showRepoBadge && (
            <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#e4dfd3] text-[#3d382e] shrink-0">
              {repoName}
            </span>
          )}
          <span className="font-mono text-xs font-bold text-[#1c1b18] truncate">
            {file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
          </span>
          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ${badge.cls}`}>
            {badge.label}
          </span>
          <span className="font-mono text-[11px] font-bold shrink-0 flex gap-1.5">
            <span className="text-emerald-700">+{file.additions}</span>
            <span className="text-rose-700">-{file.deletions}</span>
          </span>
          {aiNotes.length > 0 && (
            <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-900 shrink-0">
              <Sparkles className="w-2.5 h-2.5" />
              {aiNotes.length}
            </span>
          )}
          {draftComments.length > 0 && (
            <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-indigo-100 text-indigo-900 shrink-0">
              <MessageSquare className="w-2.5 h-2.5" />
              {draftComments.length}
            </span>
          )}
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          {editorAvailable() && file.status !== "deleted" && (
            <button
              type="button"
              onClick={() => onOpenInEditor(repoPath, file.path, file.hunks[0]?.newStart || 1)}
              title={t("review.openInVsCode")}
              className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded-md border border-[#d4cdbd] bg-[#fcfbfa] text-[#5c5446] hover:bg-[#ede9de] hover:text-[#1c1b18] transition-colors"
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>VS Code</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              const nextReviewed = !isReviewed;
              onToggleReviewed();
              if (nextReviewed) setCollapsed(true);
            }}
            className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-md border transition-colors shrink-0 ${
              isReviewed
                ? "bg-emerald-100 border-emerald-300 text-emerald-900"
                : "bg-[#fcfbfa] border-[#d4cdbd] text-[#5c5446] hover:bg-[#ede9de]"
            }`}
          >
            <Check className={`w-3.5 h-3.5 ${isReviewed ? "opacity-100" : "opacity-35"}`} />
            <span>{isReviewed ? t("review.reviewed") : t("review.markReviewed")}</span>
          </button>
        </div>
      </div>

      {isOpen && (
        <div>
          {file.binary && (
            <div className="px-4 py-3 text-xs text-[#7d7565] bg-[#fcfbfa]">
              {t("review.binaryFile")}
            </div>
          )}
          {file.truncated && (
            <div className="px-4 py-2 text-xs text-amber-800 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-2">
              <span>{t("review.truncatedFile")}</span>
              {editorAvailable() && file.status !== "deleted" && (
                <button
                  type="button"
                  onClick={() => onOpenInEditor(repoPath, file.path, file.hunks[0]?.newStart || 1)}
                  className="inline-flex items-center gap-1 font-bold underline hover:opacity-80 shrink-0"
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>{t("review.openInVsCode")}</span>
                </button>
              )}
            </div>
          )}
          {!file.binary && file.hunks.length === 0 && (
            <div className="px-4 py-3 text-xs text-[#7d7565] bg-[#fcfbfa]">
              {t("review.noTextHunks")}
            </div>
          )}
          {file.hunks.map((hunk, idx) => (
            <DiffHunk
              key={`${idx}:${hunk.header}`}
              repoId={repoId}
              repoName={repoName}
              filePath={file.path}
              hunkIndex={idx}
              hunk={hunk}
              diffStyle={diffStyle}
              aiNotes={notesByHunk.get(idx) || []}
              draftComments={commentsByHunk.get(idx) || []}
              activeComment={activeComment}
              onStartComment={onStartComment}
              onCancelComment={onCancelComment}
              onSaveComment={onSaveComment}
              onRemoveComment={onRemoveComment}
            />
          ))}
        </div>
      )}
    </div>
  );
});
