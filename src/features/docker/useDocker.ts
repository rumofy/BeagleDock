import { useCallback, useEffect, useRef, useState } from "react";
import { beagleApi, dockerAvailable } from "../../api/beagleApi";
import type { DockerContainer, DockerSnapshot, OkResult } from "../../types/api";
import { type DockerGroup, isLive, sumMemory } from "./dockerUtils";

const FAST_MS = 3000;
const SLOW_MS = 20000;
const HIDDEN_MS = 60000;
const UNDO_MS = 8000;

export interface DockerNotice {
  kind: "stopped" | "started" | "restarted" | "error";
  /** Docker's own message, for errors. */
  text?: string;
  count: number;
  freedBytes: number;
  /** Containers to start again when the user presses Undo. */
  undoIds: string[];
}

const EMPTY: DockerSnapshot = {
  status: "ok",
  containers: [],
  memoryTotalBytes: 0,
  systemUsedBytes: null,
  metrics: true,
  takenAt: 0,
};

const ids = (list: DockerContainer[]) => list.map((c) => c.id);

/** Runs the calls in order and returns the first failure (the later ones still run). */
async function all(calls: Array<() => Promise<OkResult>>): Promise<OkResult> {
  let failure: OkResult | null = null;
  for (const call of calls) {
    const result = await call().catch((error: Error) => ({ success: false, error: error.message }));
    if (!result.success && !failure) failure = result;
  }
  return failure ?? { success: true };
}

/**
 * Docker state for the whole app. It polls quickly while the Docker screen is open, slowly for the
 * sidebar badge, rarely while the window is hidden, and not at all when docker isn't installed
 * (opening the screen tries again).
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
      setSnapshot(await beagleApi.dockerSnapshot());
    } finally {
      setLoaded(true);
    }
  }, [available]);

  useEffect(() => {
    if (!available) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (timer) clearTimeout(timer);
      timer = undefined;
      await refresh().catch(() => undefined);
      if (cancelled || timer) return;
      if (snapshotRef.current.status === "not-installed") return;
      // `docker stats` has a cost of its own: fast only while the screen is in view.
      const visible = document.visibilityState === "visible";
      timer = setTimeout(tick, !visible ? HIDDEN_MS : screenOpen ? FAST_MS : SLOW_MS);
    };
    // Coming back from the tray shows fresh numbers right away instead of after the slow timer.
    const onVisible = () => {
      if (document.visibilityState === "visible") void tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    void tick();
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      if (timer) clearTimeout(timer);
    };
  }, [available, screenOpen, refresh]);

  const showNotice = useCallback((next: DockerNotice | null) => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    setNotice(next);
    if (next) noticeTimer.current = setTimeout(() => setNotice(null), UNDO_MS);
  }, []);

  useEffect(
    () => () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    },
    [],
  );

  const perform = useCallback(
    async (work: () => Promise<OkResult>, done: (result: OkResult) => DockerNotice) => {
      setBusy(true);
      try {
        showNotice(done(await work()));
      } finally {
        setBusy(false);
        await refresh().catch(() => undefined);
      }
    },
    [refresh, showNotice],
  );

  /**
   * Stops the containers that hold memory. Paused ones are resumed first, since docker won't
   * stop a frozen container. Even when docker reports a failure (one container vanished, say),
   * the rest were stopped, so Undo stays available for them.
   */
  const stop = useCallback(
    (targets: DockerContainer[]) => {
      const live = targets.filter(isLive);
      if (!live.length) return Promise.resolve();
      const paused = live.filter((c) => c.state === "paused");
      return perform(
        () =>
          all([
            ...(paused.length ? [() => beagleApi.dockerAction({ action: "unpause", ids: ids(paused) })] : []),
            () => beagleApi.dockerAction({ action: "stop", ids: ids(live) }),
          ]),
        (result) => ({
          kind: result.success ? "stopped" : "error",
          text: result.error,
          count: live.length,
          freedBytes: result.success ? sumMemory(live) : 0,
          undoIds: ids(live),
        }),
      );
    },
    [perform],
  );

  /** Starts stopped containers and resumes paused ones. */
  const start = useCallback(
    (targets: DockerContainer[]) => {
      const paused = targets.filter((c) => c.state === "paused");
      const stopped = targets.filter((c) => !isLive(c));
      if (!paused.length && !stopped.length) return Promise.resolve();
      return perform(
        () =>
          all([
            ...(paused.length ? [() => beagleApi.dockerAction({ action: "unpause", ids: ids(paused) })] : []),
            ...(stopped.length ? [() => beagleApi.dockerAction({ action: "start", ids: ids(stopped) })] : []),
          ]),
        (result) => ({
          kind: result.success ? "started" : "error",
          text: result.error,
          count: paused.length + stopped.length,
          freedBytes: 0,
          undoIds: [],
        }),
      );
    },
    [perform],
  );

  /** A compose stack starts through compose, which follows `depends_on`. */
  const startStack = useCallback(
    (group: DockerGroup) => {
      if (!group.project) return start(group.containers);
      const count = group.containers.filter((c) => !isLive(c)).length;
      return perform(
        () => beagleApi.dockerStartProject({ project: group.project }),
        (result) => ({
          kind: result.success ? "started" : "error",
          text: result.error,
          count,
          freedBytes: 0,
          undoIds: [],
        }),
      );
    },
    [perform, start],
  );

  const restart = useCallback(
    (container: DockerContainer) =>
      perform(
        () => beagleApi.dockerAction({ action: "restart", ids: [container.id] }),
        (result) => ({
          kind: result.success ? "restarted" : "error",
          text: result.error,
          count: 1,
          freedBytes: 0,
          undoIds: [],
        }),
      ),
    [perform],
  );

  const undo = useCallback(async () => {
    const undoIds = notice?.undoIds ?? [];
    if (!undoIds.length) return;
    // Starting a container that is already running is harmless, so a partial stop undoes fine.
    await perform(
      () => beagleApi.dockerAction({ action: "start", ids: undoIds }),
      (result) => ({
        kind: result.success ? "started" : "error",
        text: result.error,
        count: undoIds.length,
        freedBytes: 0,
        undoIds: [],
      }),
    );
  }, [notice, perform]);

  return {
    available,
    snapshot,
    loaded,
    busy,
    notice,
    dismissNotice: () => showNotice(null),
    refresh,
    stop,
    start,
    startStack,
    restart,
    undo,
  };
}

export type DockerState = ReturnType<typeof useDocker>;
