import { t } from "../../i18n";
import type { ChatMessage } from "../../types";
import type { ReviewNote, ReviewNoteKind, ReviewRepoDiff, ReviewSummary } from "../../types/api";
import type { ReviewDraftComment } from "./types";

const VALID_KINDS = new Set<ReviewNoteKind>(["why", "tradeoff", "risk"]);

function normalizeKind(kind: unknown): ReviewNoteKind {
  const k = String(kind || "why").toLowerCase().trim();
  if (VALID_KINDS.has(k as ReviewNoteKind)) return k as ReviewNoteKind;
  if (k === "attention" || k === "warning" || k === "caution" || k === "edge_case") return "risk";
  if (k === "decision" || k === "design") return "tradeoff";
  return "why";
}

function normalizeSummary(raw: unknown): ReviewSummary | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const overview = String(obj.overview || obj.summary || "").trim();
  const decisions = Array.isArray(obj.decisions)
    ? obj.decisions.map((d) => String(d || "").trim()).filter(Boolean)
    : [];
  const risksRaw = Array.isArray(obj.risks) ? obj.risks : Array.isArray(obj.attention) ? obj.attention : [];
  const risks = risksRaw.map((r) => String(r || "").trim()).filter(Boolean);
  const testing = String(obj.testing || obj.verification || "").trim();
  if (!overview && decisions.length === 0 && risks.length === 0 && !testing) return null;
  return { overview, decisions, risks, testing };
}

/** Builds a structured, localized prompt with all inline and macro review comments. */
export function buildReviewSubmissionPrompt(
  comments: ReviewDraftComment[],
  repos: ReviewRepoDiff[],
): string {
  const multiRepo = repos.length > 1 || new Set(comments.filter((c) => c.repoId !== "__summary__").map((c) => c.repoId)).size > 1;
  const lines: string[] = [t("review.prompt.reviewHeader"), ""];

  comments.forEach((c, idx) => {
    if (c.filePath === "__summary__") {
      lines.push(`${idx + 1}. ${t("review.macroOverviewTitle")}`);
    } else {
      const lineRef = c.lineStart === c.lineEnd ? `L${c.lineStart}` : `L${c.lineStart}-${c.lineEnd}`;
      const location = multiRepo ? `${c.repoName}/${c.filePath}:${lineRef}` : `${c.filePath}:${lineRef}`;
      lines.push(`${idx + 1}. \`${location}\``);
    }
    if (c.replyToNote) {
      lines.push(`   ${t("review.prompt.replyingToAi", { note: c.replyToNote.body })}`);
    }
    if (c.snippet.trim()) {
      lines.push("```diff");
      lines.push(c.snippet.trimEnd());
      lines.push("```");
    }
    lines.push(`   ${t("review.prompt.commentLabel")}: ${c.body.trim()}`);
    lines.push("");
  });

  lines.push(t("review.prompt.reviewFooter"));
  return lines.join("\n").trim();
}

/**
 * Builds a concise, localized prompt asking the active session for both a macro walkthrough
 * (overview, decisions, risks, testing) and inline hunk annotations.
 */
export function buildAnnotateDiffPrompt(
  repos: ReviewRepoDiff[],
  notesFilePath: string,
): string {
  const changedRepos = repos.filter((r) => r.stats.files > 0);
  const summaryLines = changedRepos.map((r) => {
    const scope =
      r.mode === "branch" && r.baseBranch
        ? `${r.currentBranch} -> ${r.baseBranch}`
        : t("review.localChanges");
    const files = r.files
      .slice(0, 25)
      .map((f) => `  - ${f.path} (+${f.additions} -${f.deletions})`)
      .join("\n");
    const extra = r.files.length > 25 ? `\n  - (+${r.files.length - 25} more)` : "";
    return `- ${r.name} (${scope}):\n${files}${extra}`;
  });

  return [
    t("review.prompt.annotateHeader"),
    "",
    summaryLines.join("\n"),
    "",
    t("review.prompt.annotateInstructions", { path: notesFilePath }),
    "",
    "```json",
    JSON.stringify(
      {
        summary: {
          overview: "<2-4 sentences explaining what changed end-to-end and why>",
          decisions: ["<key architectural choice or trade-off>"],
          risks: ["<edge case, assumption, or spot to double-check>"],
          testing: "<what was tested or should be verified manually>",
        },
        notes: [
          {
            repo: "<repo-name>",
            file: "<relative/path>",
            lineStart: 42,
            lineEnd: 45,
            kind: "why|tradeoff|risk",
            body: "<1-2 sentence explanation for this hunk>",
          },
        ],
      },
      null,
      2,
    ),
    "```",
    "",
    t("review.prompt.annotateFallback"),
  ].join("\n");
}

/** Extracts fallback ```beagledock-diff-notes``` payload (summary + notes) from chat messages. */
export function extractDiffPayloadFromMessages(
  messages: ChatMessage[],
): { messageId: string | null; summary: ReviewSummary | null; notes: ReviewNote[] } {
  const regex = /```beagledock-diff-notes\s*\r?\n([\s\S]*?)```/g;
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.sender === "user" || !msg.text || !msg.text.includes("beagledock-diff-notes")) {
      continue;
    }
    let summary: ReviewSummary | null = null;
    const collected: ReviewNote[] = [];
    let match: RegExpExecArray | null;
    regex.lastIndex = 0;
    while ((match = regex.exec(msg.text)) !== null) {
      try {
        const parsed = JSON.parse(match[1].trim());
        if (!Array.isArray(parsed) && parsed && typeof parsed === "object") {
          const s = normalizeSummary((parsed as Record<string, unknown>).summary);
          if (s) summary = s;
        }
        const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.notes) ? parsed.notes : [];
        for (const item of list) {
          if (!item || typeof item !== "object") continue;
          const file = String(item.file || "").replace(/\\/g, "/").replace(/^\.\//, "").trim();
          const body = String(item.body || item.comment || item.text || "").trim();
          if (!file || !body) continue;
          const lineStart = Math.max(1, Number.parseInt(String(item.lineStart ?? item.line ?? 1), 10) || 1);
          const parsedEnd = Number.parseInt(String(item.lineEnd ?? lineStart), 10);
          const lineEnd = Number.isFinite(parsedEnd) && parsedEnd >= lineStart ? parsedEnd : lineStart;
          const repo = String(item.repo || "").trim();
          collected.push({
            id: String(item.id || `msg:${msg.id}:${repo}:${file}:${lineStart}:${collected.length}`),
            repo,
            file,
            lineStart,
            lineEnd,
            kind: normalizeKind(item.kind),
            body,
          });
        }
      } catch {
        // Ignore incomplete JSON during streaming.
      }
    }
    if (summary || collected.length > 0) {
      return { messageId: msg.id, summary, notes: collected };
    }
  }
  return { messageId: null, summary: null, notes: [] };
}

/** Matches a ReviewNote to a specific repo + file (handles single-repo empty repo names too). */
export function noteMatchesFile(
  note: ReviewNote,
  repoName: string,
  filePath: string,
  singleRepo: boolean,
): boolean {
  const normFile = filePath.replace(/\\/g, "/").replace(/^\.\//, "");
  const normNoteFile = note.file.replace(/\\/g, "/").replace(/^\.\//, "");
  const fileMatch =
    normNoteFile === normFile ||
    normNoteFile.endsWith(`/${normFile}`) ||
    normFile.endsWith(`/${normNoteFile}`);
  if (!fileMatch) return false;
  if (singleRepo || !note.repo) return true;
  return (
    note.repo === repoName ||
    note.repo.toLowerCase() === repoName.toLowerCase() ||
    repoName.endsWith(`/${note.repo}`)
  );
}
