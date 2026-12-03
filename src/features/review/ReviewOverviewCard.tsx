import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitBranch,
  MessageSquare,
  Sparkles,
  Trash2,
} from "lucide-react";
import { t } from "../../i18n";
import type { ReviewSummary } from "../../types/api";
import type { ReviewDraftComment } from "./types";

interface ReviewOverviewCardProps {
  summary: ReviewSummary;
  summaryComments: ReviewDraftComment[];
  onAddComment: (body: string) => void;
  onRemoveComment: (id: string) => void;
}

export function ReviewOverviewCard({
  summary,
  summaryComments,
  onAddComment,
  onRemoveComment,
}: ReviewOverviewCardProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [asking, setAsking] = useState(false);
  const [draft, setDraft] = useState("");

  const submitDraft = () => {
    if (!draft.trim()) return;
    onAddComment(draft);
    setDraft("");
    setAsking(false);
  };

  return (
    <div className="rounded-xl border border-amber-300 bg-amber-50/70 overflow-hidden shadow-xs">
      <div className="px-3.5 py-2.5 bg-amber-100/70 border-b border-amber-200 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="flex items-center gap-2 text-left min-w-0 flex-1"
        >
          {collapsed ? (
            <ChevronRight className="w-4 h-4 text-amber-800 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-amber-800 shrink-0" />
          )}
          <Sparkles className="w-4 h-4 text-amber-700 shrink-0" />
          <span className="text-xs font-bold text-amber-950 truncate">
            {t("review.macroOverviewTitle")}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setCollapsed(false);
            setAsking((v) => !v);
          }}
          className="text-[11px] font-semibold px-2.5 py-1 rounded-md bg-[#fcfbfa] border border-amber-300 text-amber-900 hover:bg-amber-100 transition-colors shrink-0"
        >
          {t("review.questionOverview")}
        </button>
      </div>

      {!collapsed && (
        <div className="p-3.5 space-y-3 text-xs text-[#2c2822]">
          {summary.overview && (
            <p className="leading-relaxed whitespace-pre-wrap text-[#1c1b18] font-medium">
              {summary.overview}
            </p>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {summary.decisions.length > 0 && (
              <div className="rounded-lg bg-[#fcfbfa] border border-amber-200/80 p-2.5 space-y-1.5">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#4e483d]">
                  <GitBranch className="w-3.5 h-3.5 text-amber-700" />
                  <span>{t("review.macroDecisions")}</span>
                </div>
                <ul className="list-disc pl-4 space-y-1 text-[11.5px] leading-relaxed text-[#3d382e]">
                  {summary.decisions.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            )}

            {summary.risks.length > 0 && (
              <div className="rounded-lg bg-orange-50/80 border border-orange-200 p-2.5 space-y-1.5">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-orange-900">
                  <AlertTriangle className="w-3.5 h-3.5 text-orange-600" />
                  <span>{t("review.macroRisks")}</span>
                </div>
                <ul className="list-disc pl-4 space-y-1 text-[11.5px] leading-relaxed text-orange-950">
                  {summary.risks.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {summary.testing && (
            <div className="rounded-lg bg-[#fcfbfa] border border-emerald-200 px-3 py-2 flex items-start gap-2 text-[11.5px] text-[#3d382e]">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold text-emerald-900">{t("review.macroTesting")}: </span>
                <span>{summary.testing}</span>
              </div>
            </div>
          )}

          {summaryComments.map((c) => (
            <div
              key={c.id}
              className="px-3 py-2 rounded-lg bg-indigo-50 border border-indigo-200 border-l-4 border-l-indigo-500 flex items-start justify-between gap-2"
            >
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-indigo-900">
                  <MessageSquare className="w-3 h-3 text-indigo-600" />
                  <span>{t("review.youLabel")}</span>
                </div>
                <p className="text-xs text-[#1c1b18] whitespace-pre-wrap">{c.body}</p>
              </div>
              <button
                type="button"
                onClick={() => onRemoveComment(c.id)}
                className="text-[#6b6357] hover:text-rose-700 p-1 shrink-0"
                title={t("common.remove")}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}

          {asking && (
            <div className="p-2.5 rounded-lg bg-[#fcfbfa] border-2 border-[#1c1b18] space-y-2">
              <textarea
                rows={2}
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setAsking(false);
                  } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    submitDraft();
                  }
                }}
                placeholder={t("review.questionOverviewPlaceholder")}
                className="w-full text-xs p-2 rounded-md bg-white border border-[#dfdacd] text-[#1c1b18] placeholder-[#9a927f] focus:outline-none"
              />
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setAsking(false)}
                  className="text-xs font-semibold px-2.5 py-1 rounded-md border border-[#dfdacd] text-[#5c5446]"
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="button"
                  disabled={!draft.trim()}
                  onClick={submitDraft}
                  className="text-xs font-semibold px-3 py-1 rounded-md bg-[#1c1b18] text-white disabled:opacity-40"
                >
                  {t("review.addToReview")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
