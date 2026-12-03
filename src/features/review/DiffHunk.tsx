import { memo, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, MessageSquare, Pencil, Sparkles, Trash2 } from "lucide-react";
import { t } from "../../i18n";
import type { ReviewDiffHunk, ReviewDiffLine, ReviewNote, ReviewNoteKind } from "../../types/api";
import type { ActiveCommentTarget, DiffLayoutStyle, ReviewDraftComment } from "./types";

interface DiffHunkProps {
  repoId: string;
  repoName: string;
  filePath: string;
  hunkIndex: number;
  hunk: ReviewDiffHunk;
  diffStyle: DiffLayoutStyle;
  aiNotes: ReviewNote[];
  draftComments: ReviewDraftComment[];
  activeComment: ActiveCommentTarget | null;
  onStartComment: (target: ActiveCommentTarget) => void;
  onCancelComment: () => void;
  onSaveComment: (target: ActiveCommentTarget, body: string) => void;
  onRemoveComment: (id: string) => void;
}

function lineNumberOf(line: ReviewDiffLine): number {
  return line.newLine ?? line.oldLine ?? 1;
}

function buildSnippet(lines: ReviewDiffLine[], start: number, end: number): string {
  const matched = lines.filter((l) => {
    const n = lineNumberOf(l);
    return n >= start && n <= end;
  });
  const source = matched.length > 0 ? matched : lines.slice(0, 8);
  return source
    .slice(0, 20)
    .map((l) => `${l.type === "add" ? "+" : l.type === "del" ? "-" : " "}${l.content}`)
    .join("\n");
}

function kindBadge(kind: ReviewNoteKind): { label: string; badgeClass: string; borderClass: string } {
  if (kind === "risk") {
    return {
      label: t("review.noteKindRisk"),
      badgeClass: "bg-orange-100 text-orange-900",
      borderClass: "border-l-orange-500",
    };
  }
  if (kind === "tradeoff") {
    return {
      label: t("review.noteKindTradeoff"),
      badgeClass: "bg-amber-100 text-amber-900",
      borderClass: "border-l-amber-500",
    };
  }
  return {
    label: t("review.noteKindWhy"),
    badgeClass: "bg-amber-100 text-amber-900",
    borderClass: "border-l-amber-500",
  };
}

function AiAnnotationCard({
  note,
  onQuestion,
}: {
  note: ReviewNote;
  onQuestion: () => void;
}) {
  const style = kindBadge(note.kind);
  return (
    <div
      className={`mx-3 my-2 px-3 py-2.5 rounded-lg bg-amber-50 border border-amber-200 border-l-4 ${style.borderClass} flex flex-col gap-1.5`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-900">
          {note.kind === "risk" ? (
            <AlertTriangle className="w-3.5 h-3.5 text-orange-600" />
          ) : (
            <Sparkles className="w-3.5 h-3.5 text-amber-600" />
          )}
          <span>{t("review.aiNoteLabel")}</span>
          <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${style.badgeClass}`}>
            {style.label}
          </span>
        </div>
        <button
          type="button"
          onClick={onQuestion}
          className="text-[11px] font-semibold px-2.5 py-0.5 rounded-md bg-[#fcfbfa] border border-amber-300 text-amber-900 hover:bg-amber-100 transition-colors"
        >
          {t("review.questionAiNote")}
        </button>
      </div>
      <p className="text-xs leading-relaxed text-[#3d382e] whitespace-pre-wrap">{note.body}</p>
    </div>
  );
}

function InlineCommentComposer({
  target,
  initialBody,
  onSave,
  onCancel,
}: {
  target: ActiveCommentTarget;
  initialBody: string;
  onSave: (body: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(initialBody);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setText(initialBody);
  }, [initialBody, target.editingCommentId]);

  useEffect(() => {
    textareaRef.current?.focus();
  }, [target.lineStart, target.lineEnd, target.editingCommentId]);

  const lineLabel =
    target.lineStart === target.lineEnd
      ? t("review.lineSingle", { line: target.lineStart })
      : t("review.lineRange", { start: target.lineStart, end: target.lineEnd });

  return (
    <div className="mx-3 my-2 p-3 rounded-lg bg-[#fcfbfa] border-2 border-[#1c1b18] shadow-md flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-[#3d382e]">
        <span className="flex items-center gap-1.5">
          <MessageSquare className="w-3.5 h-3.5 text-indigo-600" />
          <span>{t("review.yourComment")}</span>
          <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-[#ede9de] text-[#4e483d]">
            {target.filePath}:{lineLabel}
          </span>
        </span>
        <span className="text-[10.5px] font-medium text-[#8c8270]">{t("review.draftBadge")}</span>
      </div>

      {target.replyToNote && (
        <div className="text-[11px] px-2.5 py-1.5 rounded bg-amber-50 border border-amber-200 text-amber-900">
          <span className="font-bold">{t("review.replyingToAiLabel")}:</span>{" "}
          {target.replyToNote.body}
        </div>
      )}

      <textarea
        ref={textareaRef}
        rows={3}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            if (text.trim()) onSave(text);
          }
        }}
        placeholder={t("review.commentPlaceholder")}
        className="w-full text-xs leading-relaxed p-2 rounded-md bg-white border border-[#dfdacd] text-[#1c1b18] placeholder-[#9a927f] focus:outline-none focus:border-[#6b6357] resize-y"
      />

      <div className="flex items-center justify-between gap-2">
        <span className="text-[10.5px] text-[#8c8270]">{t("review.commentShortcutHint")}</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onCancel}
            className="text-xs font-semibold px-2.5 py-1 rounded-md border border-[#dfdacd] text-[#5c5446] hover:bg-[#ede9de] transition-colors"
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            disabled={!text.trim()}
            onClick={() => onSave(text)}
            className="text-xs font-semibold px-3 py-1 rounded-md bg-[#1c1b18] text-white disabled:opacity-40 hover:opacity-90 transition-opacity"
          >
            {target.editingCommentId ? t("common.save") : t("review.addToReview")}
          </button>
        </div>
      </div>
    </div>
  );
}

function SavedCommentCard({
  comment,
  onEdit,
  onRemove,
}: {
  comment: ReviewDraftComment;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const lineLabel =
    comment.lineStart === comment.lineEnd
      ? t("review.lineSingle", { line: comment.lineStart })
      : t("review.lineRange", { start: comment.lineStart, end: comment.lineEnd });

  return (
    <div className="mx-3 my-2 px-3 py-2.5 rounded-lg bg-indigo-50 border border-indigo-200 border-l-4 border-l-indigo-500 flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-1.5 font-bold text-indigo-900">
          <MessageSquare className="w-3.5 h-3.5 text-indigo-600" />
          <span>{t("review.youLabel")}</span>
          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800">
            {lineLabel}
          </span>
        </div>
        <div className="flex items-center gap-2 text-[#6b6357]">
          <button
            type="button"
            onClick={onEdit}
            className="inline-flex items-center gap-1 text-[11px] hover:text-[#1c1b18]"
          >
            <Pencil className="w-3 h-3" />
            {t("common.edit")}
          </button>
          <button
            type="button"
            onClick={onRemove}
            className="inline-flex items-center gap-1 text-[11px] hover:text-rose-700"
          >
            <Trash2 className="w-3 h-3" />
            {t("common.remove")}
          </button>
        </div>
      </div>
      {comment.replyToNote && (
        <div className="text-[10.5px] text-amber-800 bg-amber-50/80 border border-amber-200 rounded px-2 py-1">
          {t("review.replyingToAiLabel")}: {comment.replyToNote.body}
        </div>
      )}
      <p className="text-xs leading-relaxed text-[#1c1b18] whitespace-pre-wrap">{comment.body}</p>
    </div>
  );
}

interface SidePair {
  left: ReviewDiffLine | null;
  right: ReviewDiffLine | null;
  anchorLine: number;
}

function buildSidePairs(lines: ReviewDiffLine[]): SidePair[] {
  const pairs: SidePair[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.type === "context") {
      pairs.push({ left: line, right: line, anchorLine: lineNumberOf(line) });
      i++;
      continue;
    }
    const dels: ReviewDiffLine[] = [];
    const adds: ReviewDiffLine[] = [];
    while (i < lines.length && lines[i].type === "del") {
      dels.push(lines[i++]);
    }
    while (i < lines.length && lines[i].type === "add") {
      adds.push(lines[i++]);
    }
    const count = Math.max(dels.length, adds.length);
    for (let k = 0; k < count; k++) {
      const left = dels[k] || null;
      const right = adds[k] || null;
      const anchorLine = right ? lineNumberOf(right) : left ? lineNumberOf(left) : 1;
      pairs.push({ left, right, anchorLine });
    }
  }
  return pairs;
}

export const DiffHunk = memo(function DiffHunk({
  repoId,
  repoName,
  filePath,
  hunkIndex,
  hunk,
  diffStyle,
  aiNotes,
  draftComments,
  activeComment,
  onStartComment,
  onCancelComment,
  onSaveComment,
  onRemoveComment,
}: DiffHunkProps) {
  const isTargetHere =
    activeComment &&
    activeComment.repoId === repoId &&
    activeComment.filePath === filePath &&
    activeComment.hunkIndex === hunkIndex;

  const dragAnchorRef = useRef<{ line: number; side: "new" | "old" } | null>(null);

  useEffect(() => {
    const onUp = () => {
      dragAnchorRef.current = null;
    };
    window.addEventListener("mouseup", onUp);
    return () => window.removeEventListener("mouseup", onUp);
  }, []);

  const handleGutterMouseDown = (line: ReviewDiffLine, e: React.MouseEvent) => {
    e.preventDefault();
    const lineNum = lineNumberOf(line);
    const side = line.type === "del" ? "old" : "new";
    if (e.shiftKey && isTargetHere && activeComment && !activeComment.editingCommentId) {
      const start = Math.min(activeComment.lineStart, lineNum);
      const end = Math.max(activeComment.lineEnd, lineNum);
      onStartComment({
        ...activeComment,
        lineStart: start,
        lineEnd: end,
        snippet: buildSnippet(hunk.lines, start, end),
      });
      return;
    }
    dragAnchorRef.current = { line: lineNum, side };
    onStartComment({
      repoId,
      repoName,
      filePath,
      hunkIndex,
      lineStart: lineNum,
      lineEnd: lineNum,
      side,
      snippet: buildSnippet(hunk.lines, lineNum, lineNum),
    });
  };

  const handleGutterMouseEnter = (line: ReviewDiffLine) => {
    const anchor = dragAnchorRef.current;
    if (!anchor) return;
    const lineNum = lineNumberOf(line);
    const start = Math.min(anchor.line, lineNum);
    const end = Math.max(anchor.line, lineNum);
    onStartComment({
      repoId,
      repoName,
      filePath,
      hunkIndex,
      lineStart: start,
      lineEnd: end,
      side: anchor.side,
      snippet: buildSnippet(hunk.lines, start, end),
    });
  };

  const handleQuestionNote = (note: ReviewNote) => {
    const validLines = hunk.lines.map(lineNumberOf);
    if (validLines.length === 0) return;
    const nearestLine = (target: number) =>
      validLines.reduce((best, cur) =>
        Math.abs(cur - target) < Math.abs(best - target) ? cur : best,
      );
    const start = nearestLine(note.lineStart);
    const endCandidate = nearestLine(note.lineEnd);
    const lineStart = Math.min(start, endCandidate);
    const lineEnd = Math.max(start, endCandidate);
    const anchorObj = hunk.lines.find((l) => lineNumberOf(l) === lineEnd);
    onStartComment({
      repoId,
      repoName,
      filePath,
      hunkIndex,
      lineStart,
      lineEnd,
      side: anchorObj?.type === "del" ? "old" : "new",
      snippet: buildSnippet(hunk.lines, lineStart, lineEnd),
      replyToNote: { kind: note.kind, body: note.body },
    });
  };

  const isLineHighlighted = (line: ReviewDiffLine) => {
    if (!isTargetHere || !activeComment) return false;
    const n = lineNumberOf(line);
    return n >= activeComment.lineStart && n <= activeComment.lineEnd;
  };

  const editingComment = isTargetHere && activeComment?.editingCommentId
    ? draftComments.find((c) => c.id === activeComment.editingCommentId)
    : null;

  const sidePairs = useMemo(
    () => (diffStyle === "side-by-side" ? buildSidePairs(hunk.lines) : []),
    [diffStyle, hunk.lines],
  );

  // Map saved comments by their ending line so they render directly underneath the commented lines.
  const commentsByEndLine = useMemo(() => {
    const map = new Map<number, ReviewDraftComment[]>();
    for (const c of draftComments) {
      const key = c.lineEnd;
      const arr = map.get(key) || [];
      arr.push(c);
      map.set(key, arr);
    }
    return map;
  }, [draftComments]);

  return (
    <div className="border-t border-[#ece7db] first:border-t-0">
      <div className="px-3 py-1 bg-[#f7f5ef] border-b border-[#ece7db] font-mono text-[11px] text-[#7d7565] flex items-center justify-between gap-2">
        <span className="truncate">{hunk.header}</span>
        <span className="text-[10px] shrink-0 text-[#9a927f]">{t("review.clickToCommentHint")}</span>
      </div>

      {aiNotes.map((note) => (
        <AiAnnotationCard
          key={note.id}
          note={note}
          onQuestion={() => handleQuestionNote(note)}
        />
      ))}

      {diffStyle === "unified" ? (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse font-mono text-[12px] leading-[1.6]">
            <tbody>
              {hunk.lines.map((line, idx) => {
                const lineNum = lineNumberOf(line);
                const hl = isLineHighlighted(line);
                const rowBg = hl
                  ? "bg-indigo-100/70"
                  : line.type === "add"
                    ? "bg-emerald-50"
                    : line.type === "del"
                      ? "bg-rose-50"
                      : "bg-white";
                const gutterBg =
                  line.type === "add"
                    ? "bg-emerald-100/70 text-emerald-800"
                    : line.type === "del"
                      ? "bg-rose-100/70 text-rose-800"
                      : "text-[#9a927f]";
                const signColor =
                  line.type === "add"
                    ? "text-emerald-700"
                    : line.type === "del"
                      ? "text-rose-700"
                      : "text-[#9a927f]";

                const showComposerAfter =
                  isTargetHere &&
                  activeComment &&
                  lineNum === activeComment.lineEnd &&
                  (idx === hunk.lines.length - 1 || lineNumberOf(hunk.lines[idx + 1]) !== lineNum);

                const savedHere =
                  (idx === hunk.lines.length - 1 || lineNumberOf(hunk.lines[idx + 1]) !== lineNum)
                    ? (commentsByEndLine.get(lineNum) || []).filter(
                        (c) => c.id !== activeComment?.editingCommentId,
                      )
                    : [];

                return (
                  <tr key={idx} className="group">
                    <td colSpan={4} className="p-0">
                      <div
                        className={`flex items-stretch ${rowBg} hover:brightness-[0.98]`}
                        onMouseEnter={() => handleGutterMouseEnter(line)}
                      >
                        <div
                          onMouseDown={(e) => handleGutterMouseDown(line, e)}
                          title={t("review.addLineCommentTitle")}
                          className="w-7 shrink-0 flex items-center justify-center select-none cursor-pointer"
                        >
                          <span className="opacity-0 group-hover:opacity-100 w-4 h-4 rounded bg-[#1c1b18] text-white text-[11px] font-bold leading-none flex items-center justify-center transition-opacity">
                            +
                          </span>
                        </div>
                        <div
                          onMouseDown={(e) => handleGutterMouseDown(line, e)}
                          title={t("review.addLineCommentTitle")}
                          className={`w-10 shrink-0 text-right pr-2 select-none cursor-pointer text-[11px] border-r border-[#ece7db] ${gutterBg}`}
                        >
                          {line.oldLine ?? ""}
                        </div>
                        <div
                          onMouseDown={(e) => handleGutterMouseDown(line, e)}
                          title={t("review.addLineCommentTitle")}
                          className={`w-10 shrink-0 text-right pr-2 select-none cursor-pointer text-[11px] border-r border-[#ece7db] ${gutterBg}`}
                        >
                          {line.newLine ?? ""}
                        </div>
                        <div className={`w-5 shrink-0 text-center font-bold select-none ${signColor}`}>
                          {line.type === "add" ? "+" : line.type === "del" ? "-" : " "}
                        </div>
                        <div className="flex-1 pr-3 whitespace-pre text-[#1c1b18]">{line.content || " "}</div>
                      </div>

                      {savedHere.map((c) => (
                        <SavedCommentCard
                          key={c.id}
                          comment={c}
                          onEdit={() =>
                            onStartComment({
                              repoId,
                              repoName,
                              filePath,
                              hunkIndex,
                              lineStart: c.lineStart,
                              lineEnd: c.lineEnd,
                              side: c.side,
                              snippet: c.snippet,
                              replyToNote: c.replyToNote,
                              editingCommentId: c.id,
                            })
                          }
                          onRemove={() => onRemoveComment(c.id)}
                        />
                      ))}

                      {showComposerAfter && activeComment && (
                        <InlineCommentComposer
                          target={activeComment}
                          initialBody={editingComment?.body || ""}
                          onSave={(body) => onSaveComment(activeComment, body)}
                          onCancel={onCancelComment}
                        />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <div className="min-w-[680px] font-mono text-[12px] leading-[1.6]">
            {sidePairs.map((pair, idx) => {
              const targetLine = pair.right || pair.left;
              const showComposerAfter =
                isTargetHere &&
                activeComment &&
                pair.anchorLine === activeComment.lineEnd &&
                (idx === sidePairs.length - 1 || sidePairs[idx + 1].anchorLine !== pair.anchorLine);
              const savedHere =
                idx === sidePairs.length - 1 || sidePairs[idx + 1].anchorLine !== pair.anchorLine
                  ? (commentsByEndLine.get(pair.anchorLine) || []).filter(
                      (c) => c.id !== activeComment?.editingCommentId,
                    )
                  : [];

              return (
                <div key={idx} className="group">
                  <div className="grid grid-cols-2 border-b border-[#f0ece3]/40">
                    {/* LEFT (OLD) */}
                    <div
                      className={`flex items-stretch border-r border-[#ece7db] ${
                        pair.left?.type === "del"
                          ? "bg-rose-50"
                          : pair.left
                            ? "bg-white"
                            : "bg-[#f7f5ef]/60"
                      }`}
                    >
                      <div className="w-10 shrink-0 text-right pr-2 select-none text-[11px] text-[#9a927f] border-r border-[#ece7db]">
                        {pair.left?.oldLine ?? ""}
                      </div>
                      <div className="w-4 shrink-0 text-center font-bold select-none text-rose-700">
                        {pair.left?.type === "del" ? "-" : " "}
                      </div>
                      <div className="flex-1 pr-2 whitespace-pre overflow-hidden text-ellipsis text-[#1c1b18]">
                        {pair.left?.content ?? ""}
                      </div>
                    </div>

                    {/* RIGHT (NEW) */}
                    <div
                      onMouseEnter={() => targetLine && handleGutterMouseEnter(targetLine)}
                      className={`flex items-stretch ${
                        targetLine && isLineHighlighted(targetLine)
                          ? "bg-indigo-100/70"
                          : pair.right?.type === "add"
                            ? "bg-emerald-50"
                            : pair.right
                              ? "bg-white"
                              : "bg-[#f7f5ef]/60"
                      }`}
                    >
                      <div
                        onMouseDown={(e) => targetLine && handleGutterMouseDown(targetLine, e)}
                        title={t("review.addLineCommentTitle")}
                        className="w-6 shrink-0 flex items-center justify-center select-none cursor-pointer"
                      >
                        {targetLine && (
                          <span className="opacity-0 group-hover:opacity-100 w-4 h-4 rounded bg-[#1c1b18] text-white text-[11px] font-bold leading-none flex items-center justify-center transition-opacity">
                            +
                          </span>
                        )}
                      </div>
                      <div
                        onMouseDown={(e) => targetLine && handleGutterMouseDown(targetLine, e)}
                        title={t("review.addLineCommentTitle")}
                        className="w-10 shrink-0 text-right pr-2 select-none cursor-pointer text-[11px] text-[#9a927f] border-r border-[#ece7db]"
                      >
                        {pair.right?.newLine ?? ""}
                      </div>
                      <div className="w-4 shrink-0 text-center font-bold select-none text-emerald-700">
                        {pair.right?.type === "add" ? "+" : " "}
                      </div>
                      <div className="flex-1 pr-2 whitespace-pre overflow-hidden text-ellipsis text-[#1c1b18]">
                        {pair.right?.content ?? ""}
                      </div>
                    </div>
                  </div>

                  {savedHere.map((c) => (
                    <SavedCommentCard
                      key={c.id}
                      comment={c}
                      onEdit={() =>
                        onStartComment({
                          repoId,
                          repoName,
                          filePath,
                          hunkIndex,
                          lineStart: c.lineStart,
                          lineEnd: c.lineEnd,
                          side: c.side,
                          snippet: c.snippet,
                          replyToNote: c.replyToNote,
                          editingCommentId: c.id,
                        })
                      }
                      onRemove={() => onRemoveComment(c.id)}
                    />
                  ))}

                  {showComposerAfter && activeComment && (
                    <InlineCommentComposer
                      target={activeComment}
                      initialBody={editingComment?.body || ""}
                      onSave={(body) => onSaveComment(activeComment, body)}
                      onCancel={onCancelComment}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
});
