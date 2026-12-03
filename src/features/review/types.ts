import type { ReviewNoteKind } from "../../types/api";

export type SessionViewMode = "chat" | "split" | "diff";
export type DiffLayoutStyle = "unified" | "side-by-side";

export interface ReviewDraftComment {
  id: string;
  repoId: string;
  repoName: string;
  filePath: string;
  lineStart: number;
  lineEnd: number;
  side: "new" | "old";
  body: string;
  snippet: string;
  replyToNote?: {
    kind: ReviewNoteKind;
    body: string;
  };
}

export interface ActiveCommentTarget {
  repoId: string;
  repoName: string;
  filePath: string;
  hunkIndex: number;
  lineStart: number;
  lineEnd: number;
  side: "new" | "old";
  snippet: string;
  replyToNote?: {
    kind: ReviewNoteKind;
    body: string;
  };
  editingCommentId?: string;
}
