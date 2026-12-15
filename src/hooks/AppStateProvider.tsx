import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { backendAvailable, beagleApi } from "../api/beagleApi";
import { useMaintenanceChat } from "../features/memory/useMaintenanceChat";
import { useReviewSession } from "../features/review/useReviewSession";
import { useApprovals } from "./useApprovals";
import { useComposer } from "./useComposer";
import { useHistoryActions } from "./useHistoryActions";
import { useMemoryStatus } from "./useMemoryStatus";
import { useNotifications } from "./useNotifications";
import { useProviders } from "./useProviders";
import { useSessions } from "./useSessions";
import { useSettings } from "./useSettings";
import { useInstalledSkills } from "./useInstalledSkills";
import { useUi } from "./useUi";
import { useCliTerminals } from "./useCliTerminals";
import { useDocker } from "../features/docker/useDocker";
import { useUserProfile } from "./useUserProfile";
import { useWorkspaces } from "./useWorkspaces";
import { resolveLocale, setLocale, t } from "../i18n";
import { cliEnabled } from "../../shared/cli-selection.mjs";

function useAppStateValue() {
  const ui = useUi();
  const { setAppError, setActiveTab, setShowWorkspaceModal } = ui;
  const notifications = useNotifications();
  const { providers, setProviders } = useProviders({
    onUpdates: (updates) => {
      notifications.setNotifications(updates.notifications || []);
      notifications.setUpdateInfo(updates);
    },
    setAppError,
  });
  const { userProfile } = useUserProfile();
  const { workspaces, setWorkspaces } = useWorkspaces();
  const settings = useSettings(setAppError);
  // Applied during render so every string drawn in this pass already uses the chosen language.
  const locale = resolveLocale(settings.settings.language);
  setLocale(locale);
  const cliTerminals = useCliTerminals(setAppError, settings.settings.conversationMode !== "chat");
  const approvals = useApprovals(setAppError);
  const docker = useDocker(ui.activeTab === "docker");
  const library = useInstalledSkills();
  const memory = useMemoryStatus();
  const sessions = useSessions({
    isTerminalStarted: (id) => cliTerminals.hasStarted(id) || cliTerminals.isOpening(id),
    providers,
    setProviders,
    workspaces,
    userProfile,
    setAppError,
    setActiveTab,
    setShowWorkspaceModal,
    rememberSessionChoices: settings.settings.rememberSessionChoices,
    lastSessionChoices: settings.settings.lastSessionChoices,
    onSessionChoice: settings.recordSessionChoice,
  });
  const composer = useComposer({
    currentSession: sessions.currentSession,
    currentModel: sessions.currentModelSelection.model,
    pendingTurns: sessions.pendingTurns,
    setAppError,
    handleStopSession: sessions.handleStopSession,
    handleTriggerHandoff: sessions.handleTriggerHandoff,
    contextBySession: sessions.contextBySession,
    sendPrompt: sessions.sendPrompt,
  });
  const historyActions = useHistoryActions({
    sessions,
    cliTerminals,
    setProviders,
    setAppError,
    setActiveTab,
    setInputMessage: composer.setInputMessage,
    setShowSkillsModal: ui.setShowSkillsModal,
    setShowHistoryModal: ui.setShowHistoryModal,
  });
  const maintenance = useMaintenanceChat({
    sessions,
    cliApprovals: approvals.cliApprovals,
    setAppError,
    setActiveTab,
  });
  const currentTerminalMode = cliTerminals.isTerminal(sessions.currentSession?.id);
  const currentTerminalState = sessions.currentSession
    ? cliTerminals.terminals[sessions.currentSession.id]
    : undefined;
  const review = useReviewSession({
    currentSession: sessions.currentSession,
    currentMessages: sessions.currentMessages,
    terminalMode: currentTerminalMode,
    terminalStarted:
      !!sessions.currentSession &&
      (cliTerminals.hasStarted(sessions.currentSession.id) ||
        cliTerminals.isOpening(sessions.currentSession.id)),
    terminalStatus: currentTerminalState?.status,
    isExecutingPrompt: sessions.isExecutingPrompt,
    sendPrompt: sessions.sendPrompt,
    pasteToTerminal: cliTerminals.pasteToTerminal,
    setAppError,
  });

  // State saved in SQLite (workspaces, settings, sessions and messages)
  const { setSettings } = settings;
  const { hydrateSessions } = sessions;
  const [sessionsHydrated, setSessionsHydrated] = useState(false);
  useEffect(() => {
    if (!backendAvailable()) {
      setAppError(
        t("app.backendUnavailable"),
      );
      return;
    }
    beagleApi
      .getSavedState()
      .then((saved) => {
        if (saved.workspaces && saved.workspaces.length > 0) {
          setWorkspaces(saved.workspaces);
        }
        if (saved.settings) {
          setSettings((prev) => ({ ...prev, ...saved.settings }));
        }
        if (saved.error) setAppError(saved.error);
        if (saved.settings?.securityWarning)
          setAppError(saved.settings.securityWarning);
        hydrateSessions(saved);
        setSessionsHydrated(true);
      })
      .catch((error: Error) => setAppError(error.message));
  }, []);

  // Closed conversations stay in history, but must not keep a terminal registered or running.
  const { terminals, closeTerminal } = cliTerminals;
  const sessionIds = sessions.allSessions.filter((s) => !s.archived).map((s) => s.id).join("|");
  useEffect(() => {
    if (!sessionsHydrated) return;
    const known = new Set(sessions.allSessions.filter((s) => !s.archived).map((s) => s.id));
    for (const id of Object.keys(terminals)) if (!known.has(id)) void closeTerminal(id);
  }, [sessionsHydrated, sessionIds, terminals, closeTerminal]);

  // Auto-scroll the terminals when new logs come in
  const ptyScrollRef = useRef<HTMLDivElement>(null);
  const fullPtyScrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ptyScrollRef.current) {
      ptyScrollRef.current.scrollTop = ptyScrollRef.current.scrollHeight;
    }
    if (fullPtyScrollRef.current) {
      fullPtyScrollRef.current.scrollTop =
        fullPtyScrollRef.current.scrollHeight;
    }
  }, [sessions.currentSession?.ptyLog?.length]);

  // The CLIs in use (Settings → CLIs in use); `providers` keeps all of them for lookups.
  const enabledProviders = providers.filter((p) => cliEnabled(settings.settings, p.id));

  return {
    ...ui,
    ...notifications,
    providers,
    enabledProviders,
    setProviders,
    userProfile,
    workspaces,
    setWorkspaces,
    ...settings,
    ...approvals,
    ...library,
    ...memory,
    ...sessions,
    ...composer,
    ...historyActions,
    ...maintenance,
    review,
    cliTerminals,
    docker,
    locale,
    ptyScrollRef,
    fullPtyScrollRef,
  };
}

export type AppState = ReturnType<typeof useAppStateValue>;
const AppStateContext = createContext<AppState | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const value = useAppStateValue();
  return (
    <AppStateContext.Provider value={value}>
      {children}
    </AppStateContext.Provider>
  );
}

export function useApp(): AppState {
  const value = useContext(AppStateContext);
  if (!value) throw new Error("useApp must be used inside AppStateProvider.");
  return value;
}
