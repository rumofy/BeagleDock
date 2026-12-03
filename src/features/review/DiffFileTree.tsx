import { useMemo, useState } from "react";
import { Check, FolderGit2, MessageSquare, Search, Sparkles } from "lucide-react";
import { t } from "../../i18n";
import type { ReviewNote, ReviewRepoDiff } from "../../types/api";
import type { ReviewDraftComment } from "./types";
import { noteMatchesFile } from "./reviewPrompts";

interface DiffFileTreeProps {
  repos: ReviewRepoDiff[];
  aiNotes: ReviewNote[];
  draftComments: ReviewDraftComment[];
  reviewedFiles: Record<string, boolean>;
  activeFileKey: string | null;
  onSelectFile: (fileKey: string) => void;
}

export function DiffFileTree({
  repos,
  aiNotes,
  draftComments,
  reviewedFiles,
  activeFileKey,
  onSelectFile,
}: DiffFileTreeProps) {
  const [query, setQuery] = useState("");
  const singleRepo = repos.length === 1;

  const filteredRepos = useMemo(() => {
    const q = query.trim().toLowerCase();
    return repos
      .map((repo) => {
        const files = q
          ? repo.files.filter(
              (f) =>
                f.path.toLowerCase().includes(q) ||
                repo.name.toLowerCase().includes(q),
            )
          : repo.files;
        return { repo, files };
      })
      .filter(({ repo, files }) => files.length > 0 || (!q && (repo.stats.files > 0 || repos.length === 1)));
  }, [query, repos]);

  return (
    <div className="w-72 min-w-[260px] max-w-[300px] shrink-0 bg-[#f7f5ef] border-r border-[#e4dfd3] flex flex-col overflow-hidden">
      <div className="p-2.5 border-b border-[#e4dfd3]">
        <div className="relative flex items-center">
          <Search className="w-3.5 h-3.5 text-[#8c8270] absolute left-2.5 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("review.filterPlaceholder")}
            className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg bg-[#fcfbfa] border border-[#dfdacd] text-[#1c1b18] placeholder-[#9a927f] focus:outline-none focus:border-[#8c8270]"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-3">
        {filteredRepos.length === 0 && (
          <div className="text-xs text-[#8c8270] px-2 py-4 text-center">
            {t("review.noMatchingFiles")}
          </div>
        )}

        {filteredRepos.map(({ repo, files }) => {
          const scopeLabel =
            repo.mode === "working" ? t("review.localShort") : `→ ${repo.baseBranch || repo.defaultBase}`;
          return (
            <div key={repo.id} className="space-y-1">
              <div className="flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg bg-[#ede9de] border border-[#dfdacd]">
                <div className="flex items-center gap-1.5 min-w-0">
                  <FolderGit2 className="w-3.5 h-3.5 text-[#6b6357] shrink-0" />
                  <span
                    className="text-[11px] font-bold text-[#1c1b18] truncate"
                    title={repo.path}
                  >
                    {repo.name}
                  </span>
                </div>
                <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-[#fcfbfa] border border-[#d4cdbd] text-[#4e483d] max-w-[120px] truncate">
                  {scopeLabel}
                </span>
              </div>

              {files.length === 0 ? (
                <div className="text-[11px] text-[#8c8270] px-3 py-1">
                  {t("review.cleanRepo")}
                </div>
              ) : (
                <div className="space-y-0.5 pl-1">
                  {files.map((file) => {
                    const fileKey = `${repo.id}::${file.path}`;
                    const isReviewed = !!reviewedFiles[fileKey];
                    const isActive = activeFileKey === fileKey;
                    const noteCount = aiNotes.filter((n) =>
                      noteMatchesFile(n, repo.name, file.path, singleRepo),
                    ).length;
                    const commentCount = draftComments.filter(
                      (c) => c.repoId === repo.id && c.filePath === file.path,
                    ).length;
                    const slashIdx = file.path.lastIndexOf("/");
                    const baseName = slashIdx >= 0 ? file.path.slice(slashIdx + 1) : file.path;
                    const dirName = slashIdx >= 0 ? file.path.slice(0, slashIdx + 1) : "";

                    return (
                      <button
                        key={fileKey}
                        type="button"
                        onClick={() => onSelectFile(fileKey)}
                        className={`w-full text-left px-2 py-1.5 rounded-lg border transition-colors ${
                          isActive
                            ? "bg-[#fcfbfa] border-[#d4cdbd] shadow-xs"
                            : "border-transparent hover:bg-[#ede9de]/70"
                        } ${isReviewed ? "opacity-65" : ""}`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="font-mono text-[11.5px] font-semibold text-[#1c1b18] truncate">
                            {baseName}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            {noteCount > 0 && (
                              <span className="inline-flex items-center gap-0.5 text-[9.5px] font-bold px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-800">
                                <Sparkles className="w-2.5 h-2.5" />
                                {noteCount}
                              </span>
                            )}
                            {commentCount > 0 && (
                              <span className="inline-flex items-center gap-0.5 text-[9.5px] font-bold px-1.5 py-0.2 rounded-full bg-indigo-100 text-indigo-800">
                                <MessageSquare className="w-2.5 h-2.5" />
                                {commentCount}
                              </span>
                            )}
                            {isReviewed && (
                              <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            )}
                          </div>
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          <span className="font-mono text-[10px] text-[#8c8270] truncate">
                            {dirName || "."}
                          </span>
                          <span className="font-mono text-[10px] font-bold shrink-0 flex gap-1">
                            <span className="text-emerald-700">+{file.additions}</span>
                            <span className="text-rose-700">-{file.deletions}</span>
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
