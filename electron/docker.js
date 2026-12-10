const { execFile } = require("child_process");
const os = require("os");

// Docker control: lists containers with their memory/CPU use and stops/starts them through the
// docker CLI. Everything goes through execFile with validated container ids (no shell).

const DOCKER_TIMEOUT_MS = 20000;
const STOP_GRACE_SECONDS = 3;
const MAX_LOG_LINES = 200;
const ID_PATTERN = /^[a-f0-9]{12,64}$/;
const COMPOSE_PROJECT = "com.docker.compose.project";
const COMPOSE_WORKDIR = "com.docker.compose.project.working_dir";
const COMPOSE_SERVICE = "com.docker.compose.service";

const UNITS = { b: 1, kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12, kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3, tib: 1024 ** 4 };

/** "1.5GiB" / "512MB" / "0B" → bytes. */
function parseBytes(text) {
  const match = String(text || "").trim().match(/^([\d.]+)\s*([a-zA-Z]*)$/);
  if (!match) return 0;
  const factor = UNITS[(match[2] || "b").toLowerCase()];
  const value = Number.parseFloat(match[1]);
  return factor && Number.isFinite(value) ? Math.round(value * factor) : 0;
}

function parsePercent(text) {
  const value = Number.parseFloat(String(text || "").replace("%", ""));
  return Number.isFinite(value) ? value : 0;
}

/** "a=b,c=d" → { a: "b", c: "d" } (the format `docker ps --format json` uses for labels). */
function parseLabels(text) {
  const labels = {};
  for (const part of String(text || "").split(",")) {
    const index = part.indexOf("=");
    if (index > 0) labels[part.slice(0, index)] = part.slice(index + 1);
  }
  return labels;
}

/** Published host ports out of "0.0.0.0:8080->80/tcp, :::8080->80/tcp, 5432/tcp". */
function parsePorts(text) {
  const ports = new Set();
  for (const part of String(text || "").split(",")) {
    const match = part.trim().match(/:(\d+)(?:-\d+)?->(\d+)/);
    if (match) ports.add(`${match[1]}:${match[2]}`);
  }
  return [...ports];
}

function parseJsonLines(stdout) {
  const rows = [];
  for (const line of String(stdout || "").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      rows.push(JSON.parse(trimmed));
    } catch {
      // A partial line (the docker CLI was cut off): skip it.
    }
  }
  return rows;
}

function normalizeState(state) {
  const value = String(state || "").toLowerCase();
  if (["running", "restarting", "paused", "created", "exited", "dead", "removing"].includes(value)) return value;
  return "exited";
}

/**
 * Joins `docker ps -a` rows and `docker stats` rows into one list. Stats only exist for running
 * containers, so stopped ones get zeroes.
 */
function mergeContainers(psRows, statsRows) {
  const stats = new Map();
  for (const row of statsRows) {
    const id = String(row.ID || row.Container || "");
    if (id) stats.set(id.slice(0, 12), row);
  }
  return psRows.map((row) => {
    const id = String(row.ID || "");
    const labels = parseLabels(row.Labels);
    const stat = stats.get(id.slice(0, 12));
    const memoryUsage = stat ? String(stat.MemUsage || "").split("/")[0] : "";
    const state = normalizeState(row.State);
    const live = state === "running" || state === "restarting";
    return {
      id,
      name: String(row.Names || "").split(",")[0],
      image: String(row.Image || ""),
      state,
      status: String(row.Status || ""),
      ports: parsePorts(row.Ports),
      project: labels[COMPOSE_PROJECT] || "",
      workingDir: labels[COMPOSE_WORKDIR] || "",
      service: labels[COMPOSE_SERVICE] || "",
      memoryBytes: live && stat ? parseBytes(memoryUsage) : 0,
      cpuPercent: live && stat ? parsePercent(stat.CPUPerc) : 0,
    };
  });
}

/** Tells apart the three situations the interface explains differently. */
function classifyDockerError(error) {
  if (error?.code === "ENOENT") return "not-installed";
  const text = `${error?.stderr || ""} ${error?.message || ""}`.toLowerCase();
  if (text.includes("permission denied") || text.includes("access is denied")) return "permission";
  if (text.includes("cannot connect to the docker daemon") || text.includes("is the docker daemon running") || text.includes("error during connect") || text.includes("pipe/docker_engine") || text.includes("pipe/dockerdesktoplinuxengine") || text.includes("the system cannot find the file specified"))
    return "daemon-down";
  return "error";
}

function runDocker(args, { timeout = DOCKER_TIMEOUT_MS, maxBuffer = 8 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    execFile("docker", args, { timeout, maxBuffer, windowsHide: true }, (error, stdout, stderr) => {
      if (error) {
        const wrapped = new Error(String(stderr || error.message || "docker error").trim());
        wrapped.code = error.code;
        wrapped.stderr = String(stderr || "");
        reject(wrapped);
        return;
      }
      resolve({ stdout: String(stdout || ""), stderr: String(stderr || "") });
    });
  });
}

function createDockerService({ run = runDocker, totalMemory = () => os.totalmem() } = {}) {
  let inFlight = null;

  async function readSnapshot() {
    const [ps, stats, info] = await Promise.all([
      run(["ps", "-a", "--format", "{{json .}}"]),
      run(["stats", "--no-stream", "--format", "{{json .}}"], { timeout: 30000 }),
      run(["info", "--format", "{{.MemTotal}}"]).catch(() => ({ stdout: "" })),
    ]);
    const containers = mergeContainers(parseJsonLines(ps.stdout), parseJsonLines(stats.stdout));
    // `docker info` reports the memory the engine really has (the VM's, with Docker Desktop).
    const engineMemory = Number.parseInt(String(info.stdout).trim(), 10);
    return {
      status: "ok",
      containers,
      memoryTotalBytes: engineMemory > 0 ? engineMemory : totalMemory(),
      takenAt: Date.now(),
    };
  }

  /** One snapshot at a time: concurrent callers share the call that is already running. */
  function snapshot() {
    if (!inFlight) {
      inFlight = readSnapshot()
        .catch((error) => ({
          status: classifyDockerError(error),
          error: String(error.message || "").slice(0, 400),
          containers: [],
          memoryTotalBytes: totalMemory(),
          takenAt: Date.now(),
        }))
        .finally(() => {
          inFlight = null;
        });
    }
    return inFlight;
  }

  function validIds(ids) {
    const list = Array.isArray(ids) ? ids.map(String) : [];
    if (!list.length) throw new Error("No containers given.");
    if (list.length > 200 || list.some((id) => !ID_PATTERN.test(id))) throw new Error("Invalid container id.");
    return list;
  }

  async function act(action, ids) {
    const list = validIds(ids);
    const grace = ["-t", String(STOP_GRACE_SECONDS)];
    // One call per batch: docker stops them in parallel, so "stop everything" doesn't wait
    // container by container.
    if (action === "stop") await run(["stop", ...grace, ...list], { timeout: 120000 });
    else if (action === "kill") await run(["kill", ...list], { timeout: 60000 });
    else if (action === "start") await run(["start", ...list], { timeout: 120000 });
    else if (action === "restart") await run(["restart", ...grace, ...list], { timeout: 120000 });
    else throw new Error("Unknown action.");
  }

  async function logs(id, lines = MAX_LOG_LINES) {
    const [valid] = validIds([id]);
    const tail = Math.min(Math.max(Number.parseInt(lines, 10) || MAX_LOG_LINES, 1), 1000);
    const { stdout, stderr } = await run(["logs", "--tail", String(tail), valid], { timeout: 15000 });
    // Containers write to both streams; docker keeps them apart, so they come back joined.
    return `${stdout}${stderr}`;
  }

  return { snapshot, act, logs };
}

module.exports = {
  createDockerService,
  parseBytes,
  parsePercent,
  parseLabels,
  parsePorts,
  parseJsonLines,
  mergeContainers,
  classifyDockerError,
};
