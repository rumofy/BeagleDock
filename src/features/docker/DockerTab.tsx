import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, FileText, Play, RotateCcw, Search, Square, TriangleAlert } from "lucide-react";
import { beagleApi } from "../../api/beagleApi";
import { useApp } from "../../hooks/AppStateProvider";
import { t, tn } from "../../i18n";
import type { DockerContainer } from "../../types/api";
import {
  type DockerGroup,
  formatBytes,
  groupContainers,
  heaviest,
  isCurrentProject,
  isLive,
  pressureLevel,
  sumCpu,
  sumMemory,
  usedMemory,
} from "./dockerUtils";

const LEVEL_BAR = { ok: "bg-emerald-500", warn: "bg-amber-500", critical: "bg-rose-500" } as const;
const LEVEL_TEXT = { ok: "text-emerald-800", warn: "text-amber-700", critical: "text-rose-700" } as const;

function stateLabel(container: DockerContainer): string {
  if (container.state === "running") return t("docker.state.running");
  if (container.state === "restarting") return t("docker.state.restarting");
  if (container.state === "paused") return t("docker.state.paused");
  return t("docker.state.stopped");
}

function Meter({ value, total, className }: { value: number; total: number; className: string }) {
  const width = total > 0 ? Math.min(100, Math.max(value > 0 ? 2 : 0, (value / total) * 100)) : 0;
  return (
    <div className="h-1.5 rounded-full bg-[#e7e1d2] overflow-hidden">
      <div className={`h-full rounded-full ${className}`} style={{ width: `${width}%` }} />
    </div>
  );
}

function ContainerRow({ container, totalMemory }: { container: DockerContainer; totalMemory: number }) {
  const { docker } = useApp();
  const [logs, setLogs] = useState<string | null>(null);
  const [logsOpen, setLogsOpen] = useState(false);
  const live = isLive(container);
  // A container holding more than 15% of the engine memory is drawn as a heavy one.
  const heavy = totalMemory > 0 && container.memoryBytes >= totalMemory * 0.15;

  const toggleLogs = async () => {
    if (logsOpen) return setLogsOpen(false);
    setLogsOpen(true);
    setLogs(null);
    const result = await beagleApi.dockerLogs({ id: container.id });
    setLogs(result.success ? result.text : result.error || "");
  };

  return (
    <li className="px-4 py-2.5 border-t border-[#ece7db]">
      <div className="flex items-center gap-3">
        <span
          className={`w-2 h-2 rounded-full shrink-0 ${live ? "bg-emerald-500" : "bg-[#c9c2b0]"}`}
          title={stateLabel(container)}
        />
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold text-[#1c1b18] truncate" title={container.name}>
            {container.service || container.name}
            {container.state !== "running" && live && (
              <span className="ml-2 text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800">
                {stateLabel(container)}
              </span>
            )}
          </div>
          <div className="text-[10px] font-mono text-[#8a8170] truncate" title={container.image}>
            {container.image}
            {container.ports.length > 0 && ` · ${container.ports.join(" ")}`}
          </div>
        </div>
        {live && docker.snapshot.metrics ? (
          <div className="w-40 shrink-0 space-y-1 text-[10px] font-mono text-[#5d5648]">
            <div className="flex justify-between" title={t("docker.container.memory")}>
              <span className={heavy ? "font-bold text-rose-700" : ""}>{formatBytes(container.memoryBytes)}</span>
              <span>{container.cpuPercent.toFixed(1)}%</span>
            </div>
            <Meter value={container.memoryBytes} total={totalMemory} className={heavy ? LEVEL_BAR.critical : LEVEL_BAR.ok} />
          </div>
        ) : (
          <span className="text-[10px] font-bold text-[#8a8170]">{live ? "—" : stateLabel(container)}</span>
        )}
        <div className="flex items-center gap-1 shrink-0">
          {container.state === "paused" && (
            <button
              type="button"
              disabled={docker.busy}
              onClick={() => void docker.start([container])}
              className="p-1.5 rounded-lg text-emerald-800 hover:bg-emerald-50 disabled:opacity-40"
              title={t("docker.container.resume")}
              aria-label={`${t("docker.container.resume")} ${container.name}`}
            >
              <Play size={13} />
            </button>
          )}
          {live ? (
            <button
              type="button"
              disabled={docker.busy}
              onClick={() => void docker.stop([container])}
              className="p-1.5 rounded-lg text-rose-700 hover:bg-rose-50 disabled:opacity-40"
              title={t("docker.container.stop")}
              aria-label={`${t("docker.container.stop")} ${container.name}`}
            >
              <Square size={13} />
            </button>
          ) : (
            <button
              type="button"
              disabled={docker.busy}
              onClick={() => void docker.start([container])}
              className="p-1.5 rounded-lg text-emerald-800 hover:bg-emerald-50 disabled:opacity-40"
              title={t("docker.container.start")}
              aria-label={`${t("docker.container.start")} ${container.name}`}
            >
              <Play size={13} />
            </button>
          )}
          {live && container.state !== "paused" && (
            <button
              type="button"
              disabled={docker.busy}
              onClick={() => void docker.restart(container)}
              className="p-1.5 rounded-lg text-[#5d5648] hover:bg-[#e4dec9] disabled:opacity-40"
              title={t("docker.container.restart")}
              aria-label={`${t("docker.container.restart")} ${container.name}`}
            >
              <RotateCcw size={13} />
            </button>
          )}
          <button
            type="button"
            onClick={() => void toggleLogs()}
            className={`p-1.5 rounded-lg hover:bg-[#e4dec9] ${logsOpen ? "bg-[#dfdacd] text-[#181715]" : "text-[#5d5648]"}`}
            title={logsOpen ? t("docker.container.hideLogs") : t("docker.container.logs")}
            aria-label={`${logsOpen ? t("docker.container.hideLogs") : t("docker.container.logs")} ${container.name}`}
          >
            <FileText size={13} />
          </button>
        </div>
      </div>
      {logsOpen && (
        <pre className="mt-2 max-h-56 overflow-auto rounded-lg bg-[#1c1b18] text-[#e4e4e7] text-[10px] leading-snug font-mono p-3 whitespace-pre-wrap break-all">
          {logs === null ? t("docker.container.logsLoading") : logs.trim() || t("docker.container.logsEmpty")}
        </pre>
      )}
    </li>
  );
}

function GroupCard({ group, tag, totalMemory }: { group: DockerGroup; tag: "current" | "other" | null; totalMemory: number }) {
  const { docker } = useApp();
  const [open, setOpen] = useState(true);
  const [confirmStart, setConfirmStart] = useState(false);
  const name = group.project || t("docker.group.noProject");
  // Starting a big stack at once is what freezes a short-on-memory machine: ask first.
  const toStart = group.stoppedIds.length;
  const startStack = () => {
    setConfirmStart(false);
    void docker.startStack(group);
  };
  return (
    <section className="rounded-2xl border border-[#e5dfd0] bg-white overflow-hidden">
      <header className="flex items-center gap-2 px-4 py-2.5 bg-[#f7f5ef]">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="p-1 rounded-lg text-[#5d5648] hover:bg-[#e4dec9]"
          aria-label={open ? t("docker.group.collapse", { name }) : t("docker.group.expand", { name })}
          aria-expanded={open}
        >
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        <span className="text-xs font-bold text-[#1c1b18] truncate">{name}</span>
        {tag && (
          <span
            className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ${tag === "current" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}
          >
            {tag === "current" ? t("docker.group.currentProject") : t("docker.group.otherProject")}
          </span>
        )}
        <span className="text-[10px] text-[#8a8170] truncate">
          {t("docker.group.summary", { running: group.runningIds.length, total: group.containers.length })}
        </span>
        <span className="ml-auto text-[11px] font-mono font-bold text-[#5d5648] shrink-0">{formatBytes(group.memoryBytes)}</span>
        {group.runningIds.length > 0 ? (
          <button
            type="button"
            disabled={docker.busy}
            onClick={() => void docker.stop(group.containers)}
            className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 disabled:opacity-40 shrink-0"
          >
            {t("docker.group.stop")}
          </button>
        ) : (
          <button
            type="button"
            disabled={docker.busy}
            onClick={() => (toStart > 3 ? setConfirmStart(true) : startStack())}
            className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-40 shrink-0"
          >
            {t("docker.group.start")}
          </button>
        )}
      </header>
      {confirmStart && (
        <div
          role="alertdialog"
          aria-label={tn("docker.group.startConfirm", toStart, { name })}
          className="px-4 py-3 border-t border-amber-200 bg-amber-50 flex flex-wrap items-center gap-3"
          onKeyDown={(e) => e.key === "Escape" && setConfirmStart(false)}
        >
          <span className="text-xs font-bold text-amber-900 flex-1">{tn("docker.group.startConfirm", toStart, { name })}</span>
          <button
            type="button"
            autoFocus
            onClick={startStack}
            className="px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white"
          >
            {t("docker.group.start")}
          </button>
          <button
            type="button"
            onClick={() => setConfirmStart(false)}
            className="px-3 py-1.5 rounded-xl text-xs font-bold bg-white hover:bg-[#f1ede1] text-[#36322b] border border-[#e5dfd0]"
          >
            {t("docker.cancel")}
          </button>
        </div>
      )}
      {open && (
        <ul>
          {group.containers.map((container) => (
            <ContainerRow key={container.id} container={container} totalMemory={totalMemory} />
          ))}
        </ul>
      )}
    </section>
  );
}

function StatusCard({ status, error }: { status: string; error?: string }) {
  const { docker } = useApp();
  const copy =
    status === "not-installed"
      ? { title: t("docker.status.notInstalled.title"), hint: t("docker.status.notInstalled.hint") }
      : status === "permission"
        ? { title: t("docker.status.permission.title"), hint: t("docker.status.permission.hint") }
        : status === "daemon-down"
          ? { title: t("docker.status.daemonDown.title"), hint: t("docker.status.daemonDown.hint") }
          : { title: t("docker.status.error.title"), hint: error || "" };
  return (
    <div className="max-w-md mx-auto mt-16 text-center space-y-3">
      <TriangleAlert size={28} className="mx-auto text-amber-600" />
      <div className="text-sm font-bold text-[#1c1b18]">{copy.title}</div>
      {copy.hint && <p className="text-xs text-[#6d6657] leading-relaxed break-words">{copy.hint}</p>}
      <button
        type="button"
        onClick={() => void docker.refresh()}
        className="px-3 py-1.5 rounded-xl text-xs font-bold bg-[#ede9de] hover:bg-[#e2dcce] text-[#36322b]"
      >
        {t("docker.retry")}
      </button>
    </div>
  );
}

export function DockerTab() {
  const { docker, currentSession } = useApp();
  const { snapshot } = docker;
  const [query, setQuery] = useState("");
  const [onlyRunning, setOnlyRunning] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);

  const containers = snapshot.containers;
  const running = useMemo(() => containers.filter(isLive), [containers]);
  const containersMemory = sumMemory(containers);
  const used = usedMemory(snapshot);
  const total = snapshot.memoryTotalBytes;
  const level = pressureLevel(used, total);
  const asPercent = (bytes: number) => (total > 0 ? Math.round((bytes / total) * 100) : 0);
  const percent = asPercent(used);

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const shown = containers.filter(
      (c) =>
        (!onlyRunning || isLive(c)) &&
        (!needle || `${c.name} ${c.image} ${c.project} ${c.service}`.toLowerCase().includes(needle)),
    );
    return groupContainers(shown);
  }, [containers, query, onlyRunning]);
  const anyCurrent = groups.some((g) => isCurrentProject(g.workingDir, currentSession?.cwd));
  const tagFor = (group: DockerGroup) =>
    isCurrentProject(group.workingDir, currentSession?.cwd)
      ? ("current" as const)
      : anyCurrent && group.runningIds.length > 0 && group.project
        ? ("other" as const)
        : null;

  if (!docker.loaded) {
    return <div className="flex-1 p-8 text-xs text-[#7e7565]">{t("docker.loading")}</div>;
  }
  if (snapshot.status !== "ok") {
    return (
      <div className="flex-1 overflow-y-auto p-6">
        <StatusCard status={snapshot.status} error={snapshot.error} />
      </div>
    );
  }

  const stopHeaviest = heaviest(containers, 3);
  const stopAll = async () => {
    setConfirmAll(false);
    await docker.stop(running);
  };

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-4xl mx-auto p-6 space-y-4">
        <div className="rounded-2xl border border-[#e5dfd0] bg-white p-4 flex flex-wrap items-center gap-x-8 gap-y-3">
          <div className="min-w-[220px] flex-1">
            <div className="flex items-baseline justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wide text-[#8a8170]">{t("docker.summary.memory")}</span>
              <span className={`text-sm font-bold font-mono ${LEVEL_TEXT[level]}`}>
                {t("docker.summary.memoryOf", { used: formatBytes(used), total: formatBytes(total) })}
              </span>
            </div>
            <div className="relative mt-2">
              <div className="h-1.5 rounded-full bg-[#e7e1d2] overflow-hidden flex">
                <div className={`h-full ${LEVEL_BAR[level]}`} style={{ width: `${Math.min(100, asPercent(containersMemory))}%` }} />
                <div
                  className={`h-full ${LEVEL_BAR[level]} opacity-40`}
                  style={{ width: `${Math.max(0, Math.min(100, asPercent(used)) - Math.min(100, asPercent(containersMemory)))}%` }}
                />
              </div>
              <span className="absolute top-[-2px] h-2.5 w-px bg-amber-500/70" style={{ left: "70%" }} />
              <span className="absolute top-[-2px] h-2.5 w-px bg-rose-500/70" style={{ left: "85%" }} />
            </div>
            <div className="mt-1 text-[10px] text-[#8a8170]">
              {t("docker.summary.containersUse", { amount: formatBytes(containersMemory) })}
              {" · "}
              {t("docker.summary.free", { amount: formatBytes(Math.max(0, total - used)) })}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wide text-[#8a8170]">{t("docker.summary.cpu")}</div>
            <div className="text-sm font-bold font-mono text-[#1c1b18]">{sumCpu(containers).toFixed(0)}%</div>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wide text-[#8a8170]">{t("docker.summary.containers")}</div>
            <div className="text-xs font-bold text-[#1c1b18]">
              {t("docker.summary.counts", { running: running.length, stopped: containers.length - running.length })}
            </div>
          </div>
          <button
            type="button"
            disabled={docker.busy || running.length === 0}
            onClick={() => setConfirmAll(true)}
            className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-40 transition"
          >
            {t("docker.stopAll")}
          </button>
        </div>

        {confirmAll && (
          <div
            role="alertdialog"
            aria-label={tn("docker.stopAll.title", running.length)}
            className="rounded-2xl border border-rose-200 bg-rose-50 p-4 space-y-3"
            onKeyDown={(e) => e.key === "Escape" && setConfirmAll(false)}
          >
            <div className="text-xs font-bold text-rose-900">{tn("docker.stopAll.title", running.length)}</div>
            <ul className="text-[11px] text-rose-900/80 space-y-0.5">
              {groupContainers(running).map((g) => (
                <li key={g.project} className="flex justify-between font-mono">
                  <span>{g.project || t("docker.group.noProject")} ({g.runningIds.length})</span>
                  <span>{formatBytes(g.memoryBytes)}</span>
                </li>
              ))}
            </ul>
            <div className="text-[11px] text-rose-900">
              {t("docker.stopAll.effect", {
                amount: formatBytes(containersMemory),
                from: percent,
                to: asPercent(Math.max(0, used - containersMemory)),
              })}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => void stopAll()}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white"
              >
                {t("docker.stopAll.confirm")}
              </button>
              <button
                type="button"
                onClick={() => setConfirmAll(false)}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-white hover:bg-[#f1ede1] text-[#36322b] border border-[#e5dfd0]"
              >
                {t("docker.cancel")}
              </button>
            </div>
          </div>
        )}

        {level !== "ok" && stopHeaviest.length > 0 && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 flex flex-wrap items-center gap-3">
            <TriangleAlert size={16} className="text-amber-700 shrink-0" />
            <span className="text-xs font-bold text-amber-900 flex-1">{t("docker.pressure.title", { percent })}</span>
            <button
              type="button"
              disabled={docker.busy}
              onClick={() => void docker.stop(stopHeaviest)}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white disabled:opacity-40"
            >
              {tn("docker.pressure.stopHeaviest", stopHeaviest.length, { amount: formatBytes(sumMemory(stopHeaviest)) })}
            </button>
          </div>
        )}

        {!snapshot.metrics && (
          <div className="rounded-2xl border border-[#e5dfd0] bg-[#f7f5ef] px-4 py-2.5 text-xs text-[#5d5648]">
            {t("docker.noMetrics")}
          </div>
        )}

        <div className="flex items-center gap-3">
          <div className="relative flex-1">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#8a8170]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("docker.filter.search")}
              aria-label={t("docker.filter.search")}
              className="w-full pl-8 pr-3 py-2 rounded-xl border border-[#e5dfd0] bg-white text-xs outline-none focus:border-[#b8af99]"
            />
          </div>
          <label className="flex items-center gap-1.5 text-xs font-bold text-[#5d5648] select-none">
            <input type="checkbox" checked={onlyRunning} onChange={(e) => setOnlyRunning(e.target.checked)} />
            {t("docker.filter.onlyRunning")}
          </label>
        </div>

        {groups.length === 0 ? (
          <p className="text-xs text-[#7e7565] py-8 text-center">
            {containers.length === 0 ? t("docker.empty") : t("docker.emptyFiltered")}
          </p>
        ) : (
          groups.map((group) => (
            <GroupCard key={group.project || "_none"} group={group} tag={tagFor(group)} totalMemory={total} />
          ))
        )}
      </div>

      {docker.notice && (
        <div
          role="status"
          className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 rounded-xl px-4 py-2.5 text-xs font-bold shadow-lg ${docker.notice.kind === "error" ? "bg-rose-700 text-white" : "bg-[#1c1b18] text-white"}`}
        >
          <span>
            {docker.notice.kind === "stopped"
              ? tn("docker.notice.stopped", docker.notice.count, { amount: formatBytes(docker.notice.freedBytes) })
              : docker.notice.kind === "started"
                ? tn("docker.notice.started", docker.notice.count)
                : docker.notice.kind === "restarted"
                  ? tn("docker.notice.restarted", docker.notice.count)
                : t("docker.notice.error", { error: docker.notice.text || "" })}
          </span>
          {docker.notice.undoIds.length > 0 && (
            <button type="button" onClick={() => void docker.undo()} className="underline text-amber-200 hover:text-amber-100">
              {t("docker.notice.undo")}
            </button>
          )}
          <button type="button" onClick={docker.dismissNotice} className="opacity-70 hover:opacity-100" aria-label={t("docker.notice.close")}>
            ×
          </button>
        </div>
      )}
    </div>
  );
}
