import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { beagleApi, reviewAvailable } from "../../api/beagleApi";
import { t } from "../../i18n";
import type { ChatMessage, ChatSession } from "../../types";
import type {
  ReviewDiffResponse,
  ReviewNote,
  ReviewRepoOverride,
  ReviewSummary,
} from "../../types/api";
import type {
  ActiveCommentTarget,
  DiffLayoutStyle,
  ReviewDraftComment,
  SessionViewMode,
} from "./types";
import {
  buildAnnotateDiffPrompt,
  buildReviewSubmissionPrompt,
  extractDiffPayloadFromMessages,
} from "./reviewPrompts";

const VIEW_MODE_KEY = "beagledock.review.viewMode";
const DIFF_STYLE_KEY = "beagledock.review.diffStyle";

function readStorage<T extends string>(key: string, valid: T[], fallback: T): T {
  try {
    const raw = localStorage.getItem(key) as T | null;
    if (raw && valid.includes(raw)) return raw;
  } catch {}
  return fallback;
}

export interface UseReviewSessionArgs {
  currentSession: ChatSession | null | undefined;
  currentMessages: ChatMessage[];
  terminalMode: boolean;
  terminalStarted: boolean;
  terminalStatus?: "running" | "idle" | "waiting_input";
  isExecutingPrompt: boolean;
  sendPrompt: (session: ChatSession, promptText: string, attachments?: any[]) => Promise<void>;
  pasteToTerminal: (sessionId: string, text: string, submit?: boolean) => Promise<void | boolean>;
  setAppError: (message: string) => void;
}

export function useReviewSession({
  currentSession,
  currentMessages,
  terminalMode,
  terminalStarted,
  terminalStatus,
  isExecutingPrompt,
  sendPrompt,
  pasteToTerminal,
  setAppError,
}: UseReviewSessionArgs) {
  const [viewMode, setViewModeState] = useState<SessionViewMode>(() =>
    readStorage(VIEW_MODE_KEY, ["chat", "split", "diff"], "chat"),
  );
  const [diffStyle, setDiffStyleState] = useState<DiffLayoutStyle>(() =>
    readStorage(DIFF_STYLE_KEY, ["unified", "side-by-side"], "unified"),
  );
  const [diffData, setDiffData] = useState<ReviewDiffResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [notesBySession, setNotesBySession] = useState<
    Record<string, { summary: ReviewSummary | null; notes: ReviewNote[] }>
  >({});
  const [dismissedMsgBySession, setDismissedMsgBySession] = useState<Record<string, string>>({});
  const [draftsBySession, setDraftsBySession] = useState<Record<string, ReviewDraftComment[]>>({});
  const [reviewedBySession, setReviewedBySession] = useState<Record<string, Record<string, boolean>>>({});
  const [overridesBySession, setOverridesBySession] = useState<
    Record<string, Record<string, ReviewRepoOverride>>
  >({});
  const [selectedRepoId, setSelectedRepoId] = useState<string>("");
  const [activeComment, setActiveComment] = useState<ActiveCommentTarget | null>(null);
  const [isAnnotating, setIsAnnotating] = useState(false);
  const diffRequestIdRef = useRef(0);

  const sessionId = currentSession?.id || "";
  const cwd = currentSession?.cwd || "";
  const available = reviewAvailable() && !!cwd;

  const setViewMode = useCallback((mode: SessionViewMode) => {
    setViewModeState(mode);
    try {
      localStorage.setItem(VIEW_MODE_KEY, mode);
    } catch {}
  }, []);

  const setDiffStyle = useCallback((style: DiffLayoutStyle) => {
    setDiffStyleState(style);
    try {
      localStorage.setItem(DIFF_STYLE_KEY, style);
    } catch {}
  }, []);

  const repoOverrides = useMemo(
    () => (sessionId ? overridesBySession[sessionId] || {} : {}),
    [overridesBySession, sessionId],
  );

  const refreshDiff = useCallback(
    async (overridesArg?: Record<string, ReviewRepoOverride>) => {
      const reqId = ++diffRequestIdRef.current;
      if (!available || !cwd) {
        setDiffData(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const res = await beagleApi.reviewGetDiff({
          cwd,
          repoOverrides: overridesArg ?? repoOverrides,
        });
        if (diffRequestIdRef.current === reqId) {
          setDiffData(res);
        }
      } catch (err) {
        if (diffRequestIdRef.current === reqId) {
          setAppError((err as Error).message);
        }
      } finally {
        if (diffRequestIdRef.current === reqId) {
          setLoading(false);
        }
      }
    },
    [available, cwd, repoOverrides, setAppError],
  );

  // Reset per-session transient UI state when switching conversations or workspace folders.
  useEffect(() => {
    setSelectedRepoId("");
    setActiveComment(null);
    setIsAnnotating(false);
    setDiffData(null);
  }, [sessionId, cwd]);

  // Fetch diff whenever the session, workspace, or repo overrides change.
  useEffect(() => {
    if (!available || !cwd) {
      setDiffData(null);
      return;
    }
    void refreshDiff();
  }, [available, cwd, sessionId, refreshDiff]);

  // Auto-refresh diff when an AI turn finishes (both Chat and CLI Terminal modes).
  const prevBusyRef = useRef(false);
  const busy = terminalMode ? terminalStatus === "running" : isExecutingPrompt;
  useEffect(() => {
    if (prevBusyRef.current && !busy && available && cwd) {
      setIsAnnotating(false);
      void refreshDiff();
    }
    prevBusyRef.current = busy;
  }, [busy, available, cwd, refreshDiff]);

  // Load & subscribe to AI review notes for the active session.
  useEffect(() => {
    if (!available || !sessionId) return;
    let cancelled = false;
    beagleApi
      .reviewGetNotes({ sessionId })
      .then((res) => {
        if (!cancelled && res.success) {
          setNotesBySession((prev) => ({
            ...prev,
            [sessionId]: { summary: res.summary || null, notes: res.notes || [] },
          }));
        }
      })
      .catch(() => {});

    const unsub = beagleApi.on("review-notes-updated", (payload) => {
      if (payload?.sessionId) {
        setNotesBySession((prev) => ({
          ...prev,
          [payload.sessionId]: {
            summary: payload.summary || null,
            notes: payload.notes || [],
          },
        }));
        if (payload.sessionId === sessionId) setIsAnnotating(false);
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [available, sessionId]);

  const filePayload = sessionId ? notesBySession[sessionId] : undefined;
  const messagePayload = useMemo(
    () => extractDiffPayloadFromMessages(currentMessages),
    [currentMessages],
  );
  const dismissedMsgId = sessionId ? dismissedMsgBySession[sessionId] : undefined;
  const fallbackAllowed =
    !!messagePayload.messageId && messagePayload.messageId !== dismissedMsgId;
  const hasFileData =
    !!filePayload && (!!filePayload.summary || filePayload.notes.length > 0);
  const aiSummary = hasFileData
    ? filePayload.summary
    : fallbackAllowed
      ? messagePayload.summary
      : null;
  const aiNotes = hasFileData
    ? filePayload.notes
    : fallbackAllowed
      ? messagePayload.notes
      : [];

  const draftComments = useMemo(
    () => (sessionId ? draftsBySession[sessionId] || [] : []),
    [draftsBySession, sessionId],
  );
  const reviewedFiles = useMemo(
    () => (sessionId ? reviewedBySession[sessionId] || {} : {}),
    [reviewedBySession, sessionId],
  );

  const setRepoOverride = useCallback(
    (repoId: string, patch: ReviewRepoOverride) => {
      if (!sessionId) return;
      setOverridesBySession((prev) => ({
        ...prev,
        [sessionId]: {
          ...(prev[sessionId] || {}),
          [repoId]: {
            ...(prev[sessionId]?.[repoId] || {}),
            ...patch,
          },
        },
      }));
    },
    [sessionId],
  );

  const toggleFileReviewed = useCallback(
    (fileKey: string) => {
      if (!sessionId) return;
      setReviewedBySession((prev) => {
        const cur = prev[sessionId] || {};
        return {
          ...prev,
          [sessionId]: { ...cur, [fileKey]: !cur[fileKey] },
        };
      });
    },
    [sessionId],
  );

  const saveDraftComment = useCallback(
    (target: ActiveCommentTarget, body: string) => {
      if (!sessionId) return;
      const clean = body.trim();
      if (!clean) return;
      setDraftsBySession((prev) => {
        const list = prev[sessionId] || [];
        if (target.editingCommentId) {
          return {
            ...prev,
            [sessionId]: list.map((c) =>
              c.id === target.editingCommentId ? { ...c, body: clean } : c,
            ),
          };
        }
        const created: ReviewDraftComment = {
          id: `rc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          repoId: target.repoId,
          repoName: target.repoName,
          filePath: target.filePath,
          lineStart: target.lineStart,
          lineEnd: target.lineEnd,
          side: target.side,
          body: clean,
          snippet: target.snippet,
          replyToNote: target.replyToNote,
        };
        return { ...prev, [sessionId]: [...list, created] };
      });
      setActiveComment(null);
    },
    [sessionId],
  );

  const removeDraftComment = useCallback(
    (commentId: string) => {
      if (!sessionId) return;
      setDraftsBySession((prev) => ({
        ...prev,
        [sessionId]: (prev[sessionId] || []).filter((c) => c.id !== commentId),
      }));
    },
    [sessionId],
  );

  const clearDraftComments = useCallback(() => {
    if (!sessionId) return;
    setDraftsBySession((prev) => ({ ...prev, [sessionId]: [] }));
    setActiveComment(null);
  }, [sessionId]);

  const submitReview = useCallback(async () => {
    if (!currentSession || draftComments.length === 0) return;
    const sentSessionId = currentSession.id;
    const sentIds = new Set(draftComments.map((c) => c.id));
    const prompt = buildReviewSubmissionPrompt(draftComments, diffData?.repos || []);

    const clearSentDrafts = () => {
      setDraftsBySession((prev) => ({
        ...prev,
        [sentSessionId]: (prev[sentSessionId] || []).filter((c) => !sentIds.has(c.id)),
      }));
      setActiveComment(null);
      if (viewMode === "diff") setViewMode("split");
    };

    if (terminalMode) {
      if (!terminalStarted) {
        setAppError(t("review.startTerminalFirst"));
        return;
      }
      const ok = await pasteToTerminal(sentSessionId, prompt, true);
      if (ok) clearSentDrafts();
      return;
    }

    // Chat mode: clear only the submitted comments and reveal the chat immediately so the user
    // cannot double-submit and new comments written while the AI replies are preserved.
    clearSentDrafts();
    void sendPrompt(currentSession, prompt, []);
  }, [
    currentSession,
    diffData?.repos,
    draftComments,
    pasteToTerminal,
    sendPrompt,
    setAppError,
    setViewMode,
    terminalMode,
    terminalStarted,
    viewMode,
  ]);

  const requestAiAnnotations = useCallback(async () => {
    if (!currentSession || !diffData || diffData.totalFiles === 0) return;
    setIsAnnotating(true);
    try {
      const prepared = await beagleApi.reviewPrepareNotes({ sessionId: currentSession.id });
      if (!prepared.success || !prepared.path) {
        throw new Error(prepared.error || t("review.annotateFailed"));
      }
      const prompt = buildAnnotateDiffPrompt(diffData.repos, prepared.path);
      if (terminalMode) {
        if (!terminalStarted) {
          setAppError(t("review.startTerminalFirst"));
          setIsAnnotating(false);
          return;
        }
        const ok = await pasteToTerminal(currentSession.id, prompt, true);
        if (!ok) setIsAnnotating(false);
        return;
      }
      void sendPrompt(currentSession, prompt, []).finally(() => setIsAnnotating(false));
    } catch (err) {
      setIsAnnotating(false);
      setAppError((err as Error).message);
    }
  }, [
    currentSession,
    diffData,
    pasteToTerminal,
    sendPrompt,
    setAppError,
    terminalMode,
    terminalStarted,
  ]);

  const addSummaryComment = useCallback(
    (body: string) => {
      if (!sessionId) return;
      const clean = body.trim();
      if (!clean) return;
      const created: ReviewDraftComment = {
        id: `rc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        repoId: "__summary__",
        repoName: t("review.macroOverviewTitle"),
        filePath: "__summary__",
        lineStart: 1,
        lineEnd: 1,
        side: "new",
        body: clean,
        snippet: "",
        replyToNote: aiSummary?.overview
          ? { kind: "why", body: aiSummary.overview }
          : undefined,
      };
      setDraftsBySession((prev) => ({
        ...prev,
        [sessionId]: [...(prev[sessionId] || []), created],
      }));
    },
    [aiSummary?.overview, sessionId],
  );

  const clearAiNotes = useCallback(async () => {
    if (!sessionId) return;
    await beagleApi.reviewClearNotes({ sessionId }).catch(() => {});
    setNotesBySession((prev) => ({ ...prev, [sessionId]: { summary: null, notes: [] } }));
    if (messagePayload.messageId) {
      setDismissedMsgBySession((prev) => ({ ...prev, [sessionId]: messagePayload.messageId! }));
    }
  }, [messagePayload.messageId, sessionId]);

  return {
    available,
    viewMode,
    setViewMode,
    diffStyle,
    setDiffStyle,
    diffData,
    loading,
    refreshDiff,
    aiSummary,
    aiNotes,
    isAnnotating,
    requestAiAnnotations,
    clearAiNotes,
    draftComments,
    activeComment,
    setActiveComment,
    saveDraftComment,
    addSummaryComment,
    removeDraftComment,
    clearDraftComments,
    submitReview,
    reviewedFiles,
    toggleFileReviewed,
    selectedRepoId,
    setSelectedRepoId,
    setRepoOverride,
  };
}
