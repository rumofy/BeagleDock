const fs = require("fs");
const path = require("path");

const VALID_KINDS = new Set(["why", "tradeoff", "risk"]);
const MAX_NOTES = 200;
const MAX_BODY_CHARS = 2000;
const MAX_LIST_ITEMS = 12;

function sanitizeSessionId(sessionId) {
  const clean = String(sessionId || "").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
  if (!clean || clean === "." || clean === "..") {
    throw new Error("Invalid session id");
  }
  return clean;
}

function normalizeKind(kind) {
  const k = String(kind || "why").toLowerCase().trim();
  if (VALID_KINDS.has(k)) return k;
  if (k === "attention" || k === "warning" || k === "caution" || k === "edge_case") return "risk";
  if (k === "decision" || k === "design") return "tradeoff";
  return "why";
}

function normalizeStringList(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => String(item || "").trim().slice(0, 600))
    .filter(Boolean)
    .slice(0, MAX_LIST_ITEMS);
}

function normalizeSummary(raw) {
  if (!raw || typeof raw !== "object") return null;
  const overview = String(raw.overview || raw.summary || "").trim().slice(0, MAX_BODY_CHARS);
  const decisions = normalizeStringList(raw.decisions);
  const risks = normalizeStringList(raw.risks || raw.attention);
  const testing = String(raw.testing || raw.verification || "").trim().slice(0, 1000);
  if (!overview && decisions.length === 0 && risks.length === 0 && !testing) return null;
  return { overview, decisions, risks, testing };
}

function normalizeNotes(raw) {
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.notes) ? raw.notes : [];
  const out = [];
  for (let i = 0; i < list.length && out.length < MAX_NOTES; i++) {
    const item = list[i];
    if (!item || typeof item !== "object") continue;
    const file = String(item.file || "").replace(/\\/g, "/").replace(/^\.\//, "").trim();
    const body = String(item.body || item.comment || item.text || "").trim().slice(0, MAX_BODY_CHARS);
    if (!file || !body) continue;
    const lineStart = Math.max(1, Number.parseInt(item.lineStart ?? item.line ?? 1, 10) || 1);
    const parsedEnd = Number.parseInt(item.lineEnd ?? lineStart, 10);
    const lineEnd = Number.isFinite(parsedEnd) && parsedEnd >= lineStart ? parsedEnd : lineStart;
    const repo = String(item.repo || "").trim();
    out.push({
      id: String(item.id || `${repo}:${file}:${lineStart}:${out.length}`),
      repo,
      file,
      lineStart,
      lineEnd,
      kind: normalizeKind(item.kind),
      body,
    });
  }
  return out;
}

function normalizeReviewPayload(raw) {
  if (Array.isArray(raw)) {
    return { summary: null, notes: normalizeNotes(raw) };
  }
  if (!raw || typeof raw !== "object") {
    return { summary: null, notes: [] };
  }
  return {
    summary: normalizeSummary(raw.summary),
    notes: normalizeNotes(raw),
  };
}

function parseFencedDiffNotes(markdown) {
  const text = String(markdown || "");
  if (!text.includes("beagledock-diff-notes")) return { summary: null, notes: [] };
  const regex = /```beagledock-diff-notes\s*\r?\n([\s\S]*?)```/g;
  let summary = null;
  const notes = [];
  let match;
  while ((match = regex.exec(text)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      const norm = normalizeReviewPayload(parsed);
      if (norm.summary) summary = norm.summary;
      notes.push(...norm.notes);
    } catch {
      // Ignore malformed JSON blocks while streaming or on invalid syntax.
    }
  }
  return { summary, notes };
}

function createReviewNotesStore({ baseDir, onUpdated = () => {} }) {
  const dir = path.join(baseDir, "review-notes");
  const watchedFiles = new Map(); // filename -> sessionId
  const timers = new Map(); // filename -> timeout handle
  let dirWatcher = null;

  function ensureDir() {
    fs.mkdirSync(dir, { recursive: true });
  }

  function ensureWatcher() {
    if (dirWatcher) return;
    ensureDir();
    try {
      dirWatcher = fs.watch(dir, (_eventType, filename) => {
        if (!filename) {
          for (const [name, sid] of watchedFiles.entries()) {
            scheduleNotify(name, sid);
          }
          return;
        }
        const name = String(filename);
        const sid = watchedFiles.get(name);
        if (sid) scheduleNotify(name, sid);
      });
      dirWatcher.on("error", () => {});
    } catch {}
  }

  function scheduleNotify(filename, sessionId) {
    const prev = timers.get(filename);
    if (prev) clearTimeout(prev);
    const handle = setTimeout(() => {
      timers.delete(filename);
      onUpdated(sessionId, readPayload(sessionId));
    }, 120);
    handle.unref?.();
    timers.set(filename, handle);
  }

  function getNotesPath(sessionId) {
    ensureDir();
    return path.join(dir, `${sanitizeSessionId(sessionId)}.json`);
  }

  function readPayload(sessionId) {
    let filePath;
    try {
      filePath = getNotesPath(sessionId);
    } catch {
      return { summary: null, notes: [] };
    }
    try {
      const raw = fs.readFileSync(filePath, "utf8");
      if (!raw.trim()) return { summary: null, notes: [] };
      return normalizeReviewPayload(JSON.parse(raw));
    } catch {
      return { summary: null, notes: [] };
    }
  }

  function readNotes(sessionId) {
    return readPayload(sessionId).notes;
  }

  function clearNotes(sessionId) {
    try {
      const filePath = getNotesPath(sessionId);
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {}
    onUpdated(sessionId, { summary: null, notes: [] });
  }

  function watchSession(sessionId) {
    const key = sanitizeSessionId(sessionId);
    watchedFiles.set(`${key}.json`, sessionId);
    ensureWatcher();
    return getNotesPath(sessionId);
  }

  function closeAll() {
    for (const handle of timers.values()) clearTimeout(handle);
    timers.clear();
    watchedFiles.clear();
    if (dirWatcher) {
      try {
        dirWatcher.close();
      } catch {}
      dirWatcher = null;
    }
  }

  return {
    getNotesPath,
    readPayload,
    readNotes,
    clearNotes,
    watchSession,
    closeAll,
  };
}

module.exports = {
  normalizeSummary,
  normalizeNotes,
  normalizeReviewPayload,
  parseFencedDiffNotes,
  createReviewNotesStore,
};
