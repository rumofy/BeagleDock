import { useCallback, useEffect, useRef, useState } from "react";
import { beagleApi, dockerAvailable } from "../../api/beagleApi";
import type { DockerAction, DockerContainer, DockerSnapshot } from "../../types/api";
import { isLive, sumMemory } from "./dockerUtils";

const FAST_MS = 3000;
const SLOW_MS = 15000;
const HIDDEN_MS = 60000;
const UNDO_MS = 8000;

export interface DockerNotice {
  kind: "stopped" | "started" | "error";
  /** Message already translated by the caller; `text` is only used for errors from docker. */
  text?: string;
  count: number;
  freedBytes: number;
  /** Containers to start again when the user presses Undo. */
  undoIds: string[];
}

const EMPTY: DockerSnapshot = { status: "ok", containers: [], memoryTotalBytes: 0, takenAt: 0 };

/**
 * Docker state for the whole app. It polls quickly while the Docker screen is open and slowly
 * otherwise (the sidebar badge), and stops entirely when docker isn't installed.
 */
export function useDocker(screenOpen: boolean) {
  const available = dockerAvailable();
  const [snapshot, setSnapshot] = useState<DockerSnapshot>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<DockerNotice | null>(null);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    if (!available) return;
    try {
      const next = await beagleApi.dockerSnapshot();
      setSnapshot(next);
    } finally {
      setLoaded(true);
    }
  }, [available]);

  useEffect(() => {
    if (!available) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      await refresh().catch(() => undefined);
      if (cancelled) return;
      // Without docker there is nothing to watch; a refresh on opening the screen still retries.
      if (snapshotRef.current.status === "not-installed") return;
      // `docker stats` has a cost of its own: poll fast only while the screen is in view, and
      // barely at all while the window is hidden in the tray.
      const visible = document.visibilityState === "visible";
      timer = setTimeout(tick, !visible ? HIDDEN_MS : screenOpen ? FAST_MS : SLOW_MS);
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [available, screenOpen, refresh]);

  const showNotice = useCallback((next: DockerNotice | null) => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    setNotice(next);
    if (next) noticeTimer.current = setTimeout(() => setNotice(null), UNDO_MS);
  }, []);

  useEffect(() => () => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
  }, []);

  /** Stops or starts the given containers and reports what was freed so it can be undone. */
  const run = useCallback(
    async (action: DockerAction, targets: DockerContainer[]) => {
      const ids = targets.map((c) => c.id);
      if (!ids.length) return;
      setBusy(true);
      const freedBytes = action === "stop" || action === "kill" ? sumMemory(targets) : 0;
      try {
        const result = await beagleApi.dockerAction({ action, ids });
        if (!result.success) {
          showNotice({ kind: "error", text: result.error, count: ids.length, freedBytes: 0, undoIds: [] });
        } else if (action === "stop" || action === "kill") {
          showNotice({ kind: "stopped", count: ids.length, freedBytes, undoIds: targets.filter(isLive).map((c) => c.id) });
        } else {
          showNotice({ kind: "started", count: ids.length, freedBytes: 0, undoIds: [] });
        }
      } catch (error) {
        showNotice({ kind: "error", text: (error as Error).message, count: ids.length, freedBytes: 0, undoIds: [] });
      } finally {
        setBusy(false);
        await refresh().catch(() => undefined);
      }
    },
    [refresh, showNotice],
  );

  const undo = useCallback(async () => {
    const ids = notice?.undoIds ?? [];
    if (!ids.length) return;
    showNotice(null);
    setBusy(true);
    try {
      await beagleApi.dockerAction({ action: "start", ids });
    } finally {
      setBusy(false);
      await refresh().catch(() => undefined);
    }
  }, [notice, refresh, showNotice]);

  return {
    available,
    snapshot,
    loaded,
    busy,
    notice,
    dismissNotice: () => showNotice(null),
    refresh,
    run,
    undo,
  };
}

export type DockerState = ReturnType<typeof useDocker>;
