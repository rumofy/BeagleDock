const { execFile } = require("child_process");
const fs = require("fs");
const os = require("os");

// Docker control: lists containers with their memory/CPU use and stops/starts them through the
// docker CLI. Everything goes through execFile with validated ids and project names (no shell).

const DOCKER_TIMEOUT_MS = 20000;
const STATS_TIMEOUT_MS = 15000;
const STOP_GRACE_SECONDS = 3;
const MAX_LOG_LINES = 200;
const ID_PATTERN = /^[a-f0-9]{12,64}$/;
// Compose project names: lowercase letters, digits, dashes and underscores, starting with a
// letter or digit (the rule compose itself enforces).
const PROJECT_PATTERN = /^[a-z0-9][a-z0-9_-]{0,127}$/;

// The compose labels are read one by one: the `Labels` field joins every label with commas,
// which breaks paths that contain a comma.
const PS_FORMAT = [
  "{{json .}}",
  '{{json (.Label "com.docker.compose.project")}}',
  '{{json (.Label "com.docker.compose.project.working_dir")}}',
  '{{json (.Label "com.docker.compose.service")}}',
].join("\t");
const INFO_FORMAT = "{{json .MemTotal}}\t{{json .OperatingSystem}}";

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

/** Published host ports out of "0.0.0.0:8080->80/tcp, :::8080->80/tcp, 5432/tcp". */
function parsePorts(text) {
  const ports = new Set();
  for (const part of String(text || "").split(",")) {
    const match = part.trim().match(/:(\d+)(?:-\d+)?->(\d+)/);
    if (match) ports.add(`${match[1]}:${match[2]}`);
  }
  return [...ports];
}

function parseJson(text, fallback) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

function parseJsonLines(stdout) {
  const rows = [];
  for (const line of String(stdout || "").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    const row = parseJson(trimmed, null);
    if (row) rows.push(row);
  }
  return rows;
}

/**
 * `docker ps` lines in PS_FORMAT: the row as JSON, then the compose labels as JSON strings, split
 * by tabs (JSON escapes tabs inside values, so the separator is safe).
 */
function parsePsLines(stdout) {
  const rows = [];
  for (const line of String(stdout || "").split("\n")) {
    const fields = line.replace(/\r$/, "").split("\t");
    if (!fields[0]?.trim().startsWith("{")) continue;
    const row = parseJson(fields[0], null);
    if (!row) continue;
    row.project = String(parseJson(fields[1], "") || "");
    row.workingDir = String(parseJson(fields[2], "") || "");
    row.service = String(parseJson(fields[3], "") || "");
    rows.push(row);
  }
  return rows;
}

function normalizeState(state) {
  const value = String(state || "").toLowerCase();
  if (["running", "restarting", "paused", "created", "exited", "dead", "removing"].includes(value)) return value;
  return "exited";
}

/** States that still hold memory: running, restarting and paused (frozen, not freed). */
function holdsMemory(state) {
  return state === "running" || state === "restarting" || state === "paused";
}

/**
 * Joins `docker ps -a` rows (from parsePsLines) and `docker stats` rows into one list. Stats only
 * exist for containers that hold memory, so stopped ones get zeroes.
 */
function mergeContainers(psRows, statsRows) {
  const stats = new Map();
  for (const row of statsRows) {
    const id = String(row.ID || row.Container || "");
    if (id) stats.set(id.slice(0, 12), row);
  }
  return psRows.map((row) => {
    const id = String(row.ID || "");
    const stat = stats.get(id.slice(0, 12));
    const memoryUsage = stat ? String(stat.MemUsage || "").split("/")[0] : "";
    const state = normalizeState(row.State);
    const live = holdsMemory(state);
    return {
      id,
      name: String(row.Names || "").split(",")[0],
      image: String(row.Image || ""),
      state,
      status: String(row.Status || ""),
      ports: parsePorts(row.Ports),
      project: row.project || "",
      workingDir: row.workingDir || "",
      service: row.service || "",
      memoryBytes: live && stat ? parseBytes(memoryUsage) : 0,
      cpuPercent: live && stat ? parsePercent(stat.CPUPerc) : 0,
    };
  });
}

/** "MemAvailable" from /proc/meminfo, in bytes (null when it can't be read). */
function parseMemAvailable(text) {
  const match = String(text || "").match(/^MemAvailable:\s+(\d+)\s*kB/m);
  return match ? Number.parseInt(match[1], 10) * 1024 : null;
}

/** Tells apart the situations the interface explains differently. */
function classifyDockerError(error) {
  if (error?.code === "ENOENT") return "not-installed";
  const text = `${error?.stderr || ""} ${error?.message || ""}`.toLowerCase();
  if (text.includes("permission denied") || text.includes("access is denied")) return "permission";
  if (
    text.includes("cannot connect to the docker daemon") ||
    text.includes("is the docker daemon running") ||
    text.includes("error during connect") ||
    text.includes("pipe/docker_engine") ||
    text.includes("pipe/dockerdesktoplinuxengine") ||
    text.includes("the system cannot find the file specified")
  )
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

function readHostMemory() {
  // Linux: MemAvailable counts reclaimable cache as free, which is what "running out" means.
  if (process.platform === "linux") {
    try {
      const available = parseMemAvailable(fs.readFileSync("/proc/meminfo", "utf8"));
      if (available !== null) return { total: os.totalmem(), available };
    } catch {
      // Fall through to the generic numbers.
    }
  }
  return { total: os.totalmem(), available: os.freemem() };
}

function createDockerService({
  run = runDocker,
  hostMemory = readHostMemory,
  platform = process.platform,
} = {}) {
  let inFlight = null;
  // Engine facts that don't change while it runs: read once, and again after a failure.
  let engine = null;

  async function readEngine() {
    if (engine) return engine;
    const { stdout } = await run(["info", "--format", INFO_FORMAT]);
    const [memTotal, osName] = stdout.trim().split("\t");
    const total = Number(parseJson(memTotal, 0)) || 0;
    const name = String(parseJson(osName, "") || "");
    // Docker Desktop runs the engine in a VM: its memory is the VM's, and the host's own use
    // doesn't compete with it inside that limit.
    const vm = /docker desktop/i.test(name) || platform !== "linux";
    engine = { total, vm };
    return engine;
  }

  async function readSnapshot() {
    const ps = await run(["ps", "-a", "--format", PS_FORMAT]);
    const [stats, info] = await Promise.all([
      // Without stats the list still works: the containers can be stopped, just without numbers.
      run(["stats", "--no-stream", "--format", "{{json .}}"], { timeout: STATS_TIMEOUT_MS }).then(
        (result) => ({ ok: true, stdout: result.stdout }),
        () => ({ ok: false, stdout: "" }),
      ),
      readEngine().catch(() => ({ total: 0, vm: platform !== "linux" })),
    ]);
    const containers = mergeContainers(parsePsLines(ps.stdout), parseJsonLines(stats.stdout));
    let memoryTotalBytes;
    let systemUsedBytes = null;
    if (info.vm) {
      memoryTotalBytes = info.total || hostMemory().total;
    } else {
      // Native Linux engine: the containers share the machine's memory with everything else,
      // so pressure is measured on the whole machine.
      const host = hostMemory();
      memoryTotalBytes = host.total;
      systemUsedBytes = Math.max(0, host.total - host.available);
    }
    return {
      status: "ok",
      containers,
      memoryTotalBytes,
      systemUsedBytes,
      metrics: stats.ok,
      takenAt: Date.now(),
    };
  }

  /** One snapshot at a time: concurrent callers share the call that is already running. */
  function snapshot() {
    if (!inFlight) {
      inFlight = readSnapshot()
        .catch((error) => {
          engine = null;
          return {
            status: classifyDockerError(error),
            error: String(error.message || "").slice(0, 400),
            containers: [],
            memoryTotalBytes: hostMemory().total,
            systemUsedBytes: null,
            metrics: false,
            takenAt: Date.now(),
          };
        })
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
    else if (action === "start") await run(["start", ...list], { timeout: 120000 });
    else if (action === "restart") await run(["restart", ...grace, ...list], { timeout: 120000 });
    else if (action === "unpause") await run(["unpause", ...list], { timeout: 60000 });
    else throw new Error("Unknown action.");
  }

  /** Starts a compose stack in its dependency order (`depends_on`), from the containers' labels. */
  async function startProject(project) {
    const name = String(project || "");
    if (!PROJECT_PATTERN.test(name)) throw new Error("Invalid project name.");
    await run(["compose", "-p", name, "start"], { timeout: 180000 });
  }

  async function logs(id, lines = MAX_LOG_LINES) {
    const [valid] = validIds([id]);
    const tail = Math.min(Math.max(Number.parseInt(lines, 10) || MAX_LOG_LINES, 1), 1000);
    const { stdout, stderr } = await run(["logs", "--tail", String(tail), valid], { timeout: 15000 });
    // Containers write to both streams; docker keeps them apart, so they come back joined.
    return `${stdout}${stderr}`;
  }

  return { snapshot, act, startProject, logs };
}

module.exports = {
  createDockerService,
  parseBytes,
  parsePercent,
  parsePorts,
  parseJsonLines,
  parsePsLines,
  parseMemAvailable,
  mergeContainers,
  classifyDockerError,
};
