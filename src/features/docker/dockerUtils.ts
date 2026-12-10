import { decimal } from "../../i18n";
import type { DockerContainer, DockerSnapshot } from "../../types/api";

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

export type PressureLevel = "ok" | "warn" | "critical";

/** Memory as Docker itself shows it: binary units ("512 MB", "1.5 GB"). */
export function formatBytes(bytes: number): string {
  if (bytes >= GIB) return `${decimal(bytes / GIB, 1)} GB`;
  if (bytes >= MIB) return `${Math.round(bytes / MIB)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

/** Containers that hold memory: running, restarting and paused (frozen, not freed). */
export function isLive(container: DockerContainer): boolean {
  return container.state === "running" || container.state === "restarting" || container.state === "paused";
}

/**
 * Memory that counts toward the pressure: the whole machine's use on native Linux (the browser
 * and IDEs compete with the containers), the containers' own use against the VM with Docker Desktop.
 */
export function usedMemory(snapshot: DockerSnapshot): number {
  return snapshot.systemUsedBytes ?? sumMemory(snapshot.containers);
}

/** Share of the engine's memory in use: amber from 70%, red from 85%. */
export function pressureLevel(usedBytes: number, totalBytes: number): PressureLevel {
  if (totalBytes <= 0) return "ok";
  const ratio = usedBytes / totalBytes;
  if (ratio >= 0.85) return "critical";
  if (ratio >= 0.7) return "warn";
  return "ok";
}

export interface DockerGroup {
  /** Compose project name, or "" for containers that don't belong to one. */
  project: string;
  workingDir: string;
  containers: DockerContainer[];
  runningIds: string[];
  stoppedIds: string[];
  memoryBytes: number;
  cpuPercent: number;
}

/** Containers grouped by compose project; the heaviest stack first, running ones before idle ones. */
export function groupContainers(containers: DockerContainer[]): DockerGroup[] {
  const groups = new Map<string, DockerGroup>();
  for (const container of containers) {
    let group = groups.get(container.project);
    if (!group) {
      group = {
        project: container.project,
        workingDir: container.workingDir,
        containers: [],
        runningIds: [],
        stoppedIds: [],
        memoryBytes: 0,
        cpuPercent: 0,
      };
      groups.set(container.project, group);
    }
    group.containers.push(container);
    if (!group.workingDir && container.workingDir) group.workingDir = container.workingDir;
    if (isLive(container)) {
      group.runningIds.push(container.id);
      group.memoryBytes += container.memoryBytes;
      group.cpuPercent += container.cpuPercent;
    } else {
      group.stoppedIds.push(container.id);
    }
  }
  const list = [...groups.values()];
  for (const group of list) group.containers.sort((a, b) => b.memoryBytes - a.memoryBytes || a.name.localeCompare(b.name));
  list.sort(
    (a, b) =>
      Number(b.runningIds.length > 0) - Number(a.runningIds.length > 0) ||
      b.memoryBytes - a.memoryBytes ||
      a.project.localeCompare(b.project),
  );
  return list;
}

/** The `count` running containers using the most memory. */
export function heaviest(containers: DockerContainer[], count: number): DockerContainer[] {
  return containers
    .filter(isLive)
    .sort((a, b) => b.memoryBytes - a.memoryBytes)
    .slice(0, count);
}

function normalizePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

/** Whether the conversation's folder is the stack's folder or inside it. */
export function isCurrentProject(workingDir: string, cwd: string | undefined): boolean {
  if (!workingDir || !cwd) return false;
  const dir = normalizePath(workingDir);
  const current = normalizePath(cwd);
  return current === dir || current.startsWith(`${dir}/`);
}

export function sumMemory(containers: DockerContainer[]): number {
  return containers.filter(isLive).reduce((total, c) => total + c.memoryBytes, 0);
}

export function sumCpu(containers: DockerContainer[]): number {
  return containers.filter(isLive).reduce((total, c) => total + c.cpuPercent, 0);
}
