const { execFile } = require("child_process");
const fs = require("fs");
const path = require("path");

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".nuxt",
  ".output",
  "target",
  "vendor",
  ".venv",
  "venv",
  "__pycache__",
  ".cache",
  ".turbo",
  "coverage",
  "release",
]);

const MAX_DIFF_BYTES = 8 * 1024 * 1024;
const MAX_FILE_DIFF_LINES = 500;
const MAX_FILES_PER_REPO = 150;
const MAX_UNTRACKED_BYTES = 200 * 1024;
const MAX_UNTRACKED_LINES = 500;
const MAX_UNTRACKED_FILES = 60;
const GIT_TIMEOUT_MS = 12000;

function execGit(cwd, args, { maxBuffer = MAX_DIFF_BYTES } = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      ["-c", "core.quotepath=false", ...args],
      {
        cwd,
        maxBuffer,
        timeout: GIT_TIMEOUT_MS,
        windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" },
      },
      (error, stdout, stderr) => {
        if (error) {
          const msg = (stderr || error.message || "git error").trim();
          const wrapped = new Error(msg);
          wrapped.code = error.code;
          wrapped.stderr = stderr;
          reject(wrapped);
          return;
        }
        resolve(String(stdout || ""));
      },
    );
  });
}

function unquoteGitPath(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed.startsWith('"') || !trimmed.endsWith('"')) return trimmed;
  try {
    return JSON.parse(trimmed);
  } catch {
    return trimmed.slice(1, -1);
  }
}

function stripDiffPrefix(p) {
  const clean = unquoteGitPath(p);
  if (clean.startsWith("a/") || clean.startsWith("b/")) return clean.slice(2);
  return clean;
}

function parseDiffHeaderPaths(line) {
  // Format: diff --git a/path b/path (or quoted paths with spaces)
  const rest = line.slice("diff --git ".length);
  const parts = [];
  let i = 0;
  while (i < rest.length && parts.length < 2) {
    while (i < rest.length && rest[i] === " ") i++;
    if (i >= rest.length) break;
    if (rest[i] === '"') {
      let j = i + 1;
      while (j < rest.length) {
        if (rest[j] === "\\" && j + 1 < rest.length) {
          j += 2;
          continue;
        }
        if (rest[j] === '"') {
          j++;
          break;
        }
        j++;
      }
      parts.push(rest.slice(i, j));
      i = j;
    } else {
      const next = rest.indexOf(" b/", i);
      if (parts.length === 0 && next !== -1) {
        parts.push(rest.slice(i, next));
        i = next + 1;
      } else {
        parts.push(rest.slice(i));
        i = rest.length;
      }
    }
  }
  const oldPath = stripDiffPrefix(parts[0] || "");
  const newPath = stripDiffPrefix(parts[1] || parts[0] || "");
  return { oldPath, newPath };
}

function parseUnifiedDiff(raw) {
  const text = String(raw || "");
  if (!text.trim()) return [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const files = [];
  let current = null;
  let currentLineCount = 0;
  let hunk = null;
  let oldLine = 0;
  let newLine = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.startsWith("diff --git ")) {
      if (files.length >= MAX_FILES_PER_REPO) {
        current = null;
        hunk = null;
        continue;
      }
      const { oldPath, newPath } = parseDiffHeaderPaths(line);
      current = {
        path: newPath,
        oldPath: oldPath !== newPath ? oldPath : null,
        status: "modified",
        binary: false,
        truncated: false,
        additions: 0,
        deletions: 0,
        hunks: [],
      };
      currentLineCount = 0;
      files.push(current);
      hunk = null;
      continue;
    }

    if (!current) continue;

    if (!hunk) {
      if (line.startsWith("new file mode ")) {
        current.status = "added";
        continue;
      }
      if (line.startsWith("deleted file mode ")) {
        current.status = "deleted";
        continue;
      }
      if (line.startsWith("rename from ")) {
        current.status = "renamed";
        current.oldPath = unquoteGitPath(line.slice("rename from ".length));
        continue;
      }
      if (line.startsWith("rename to ")) {
        current.status = "renamed";
        current.path = unquoteGitPath(line.slice("rename to ".length));
        continue;
      }
      if (line.startsWith("Binary files ") || line === "GIT binary patch") {
        current.binary = true;
        continue;
      }
      if (line.startsWith("--- ") || line.startsWith("+++ ") || line.startsWith("index ") || line.startsWith("old mode ") || line.startsWith("new mode ") || line.startsWith("similarity index ")) {
        continue;
      }
    }

    const hunkMatch = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/);
    if (hunkMatch) {
      const oldStart = Number(hunkMatch[1]);
      const oldLines = hunkMatch[2] === undefined ? 1 : Number(hunkMatch[2]);
      const newStart = Number(hunkMatch[3]);
      const newLines = hunkMatch[4] === undefined ? 1 : Number(hunkMatch[4]);
      oldLine = oldStart;
      newLine = newStart;
      hunk = {
        header: line,
        context: (hunkMatch[5] || "").trim(),
        oldStart,
        oldLines,
        newStart,
        newLines,
        lines: [],
      };
      current.hunks.push(hunk);
      continue;
    }

    if (!hunk) continue;

    if (line.startsWith("+")) {
      if (currentLineCount < MAX_FILE_DIFF_LINES) {
        hunk.lines.push({
          type: "add",
          oldLine: null,
          newLine: newLine++,
          content: line.slice(1),
        });
        currentLineCount++;
      } else {
        newLine++;
        current.truncated = true;
      }
      current.additions++;
    } else if (line.startsWith("-")) {
      if (currentLineCount < MAX_FILE_DIFF_LINES) {
        hunk.lines.push({
          type: "del",
          oldLine: oldLine++,
          newLine: null,
          content: line.slice(1),
        });
        currentLineCount++;
      } else {
        oldLine++;
        current.truncated = true;
      }
      current.deletions++;
    } else if (line.startsWith(" ")) {
      if (currentLineCount < MAX_FILE_DIFF_LINES) {
        hunk.lines.push({
          type: "context",
          oldLine: oldLine++,
          newLine: newLine++,
          content: line.slice(1),
        });
        currentLineCount++;
      } else {
        oldLine++;
        newLine++;
        current.truncated = true;
      }
    } else if (line.startsWith("\\ No newline at end of file")) {
      // Metadata line, ignore in line numbering.
    }
  }

  return files;
}

async function buildUntrackedFileEntry(repoPath, relPath) {
  const fullPath = path.join(repoPath, relPath);
  let stat;
  try {
    stat = await fs.promises.stat(fullPath);
  } catch {
    return null;
  }
  if (!stat.isFile()) return null;

  if (stat.size > MAX_UNTRACKED_BYTES) {
    return {
      path: relPath,
      oldPath: null,
      status: "untracked",
      binary: false,
      truncated: true,
      additions: 0,
      deletions: 0,
      hunks: [],
    };
  }

  let buffer;
  try {
    buffer = await fs.promises.readFile(fullPath);
  } catch {
    return null;
  }

  const probeLen = Math.min(buffer.length, 8192);
  for (let i = 0; i < probeLen; i++) {
    if (buffer[i] === 0) {
      return {
        path: relPath,
        oldPath: null,
        status: "untracked",
        binary: true,
        truncated: false,
        additions: 0,
        deletions: 0,
        hunks: [],
      };
    }
  }

  const rawText = buffer.toString("utf8").replace(/\r\n/g, "\n");
  const allLines = rawText.length === 0 ? [] : rawText.split("\n");
  if (allLines.length > 0 && allLines[allLines.length - 1] === "") {
    allLines.pop();
  }
  const truncated = allLines.length > MAX_UNTRACKED_LINES;
  const visible = truncated ? allLines.slice(0, MAX_UNTRACKED_LINES) : allLines;
  const hunks =
    visible.length > 0
      ? [
          {
            header: `@@ -0,0 +1,${visible.length} @@`,
            context: "",
            oldStart: 0,
            oldLines: 0,
            newStart: 1,
            newLines: visible.length,
            lines: visible.map((content, idx) => ({
              type: "add",
              oldLine: null,
              newLine: idx + 1,
              content,
            })),
          },
        ]
      : [];

  return {
    path: relPath,
    oldPath: null,
    status: "untracked",
    binary: false,
    truncated,
    additions: allLines.length,
    deletions: 0,
    hunks,
  };
}

async function discoverGitRepos(cwd, { maxDepth = 2 } = {}) {
  if (!cwd) return [];
  let rootReal;
  try {
    rootReal = await fs.promises.realpath(cwd);
  } catch {
    return [];
  }

  const found = new Map();
  const addRepo = async (dir) => {
    try {
      const real = await fs.promises.realpath(dir);
      if (!found.has(real)) {
        const rel = path.relative(rootReal, real);
        found.set(real, {
          path: real,
          name: rel && !rel.startsWith("..") ? rel.replace(/\\/g, "/") : path.basename(real),
        });
      }
    } catch {}
  };

  // First check if cwd itself is inside a git repository.
  try {
    const top = (await execGit(rootReal, ["rev-parse", "--show-toplevel"])).trim();
    if (top) await addRepo(top);
  } catch {}

  // Also scan child directories (multi-repo workspaces like ~/dev/DrOnline).
  async function scan(dir, depth) {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name) || entry.name.startsWith(".")) continue;
      if (!entry.isDirectory()) continue;
      const child = path.join(dir, entry.name);
      if (fs.existsSync(path.join(child, ".git"))) {
        await addRepo(child);
        continue;
      }
      if (depth < maxDepth) {
        await scan(child, depth + 1);
      }
    }
  }

  if (found.size === 0) {
    await scan(rootReal, 1);
  } else {
    // Even if root is a repo, check direct sub-repos (submodules or nested repos).
    await scan(rootReal, 1);
  }

  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

async function getRepoMetadata(repoPath) {
  let currentBranch = "";
  let hasHead = true;
  try {
    currentBranch = (await execGit(repoPath, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
    if (currentBranch === "HEAD") {
      currentBranch = (await execGit(repoPath, ["rev-parse", "--short", "HEAD"])).trim();
    }
  } catch {
    hasHead = false;
    try {
      currentBranch = (await execGit(repoPath, ["symbolic-ref", "--short", "HEAD"])).trim();
    } catch {
      currentBranch = "HEAD";
    }
  }

  // Prefer remote branches from origin (matches PR targets on the server); fall back to local
  // branches only when the repository has no origin remote.
  const branchSet = new Set();
  let hasRemoteBranches = false;
  try {
    const remotes = (
      await execGit(repoPath, ["for-each-ref", "--format=%(refname:short)", "refs/remotes/origin"])
    ).trim();
    for (const b of remotes.split("\n")) {
      const clean = b.trim();
      if (!clean || clean === "origin" || clean === "origin/HEAD") continue;
      branchSet.add(clean);
      hasRemoteBranches = true;
    }
  } catch {}

  if (!hasRemoteBranches) {
    try {
      const locals = (
        await execGit(repoPath, ["for-each-ref", "--format=%(refname:short)", "refs/heads"])
      ).trim();
      for (const b of locals.split("\n")) {
        if (b.trim()) branchSet.add(b.trim());
      }
    } catch {}
  }

  let defaultBase = "";
  try {
    const sym = (await execGit(repoPath, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])).trim();
    if (sym && branchSet.has(sym)) {
      defaultBase = sym;
    }
  } catch {}

  if (!defaultBase) {
    const candidates = hasRemoteBranches
      ? ["origin/main", "origin/master", "origin/develop", "origin/dev"]
      : ["main", "master", "develop", "dev"];
    for (const candidate of candidates) {
      if (branchSet.has(candidate)) {
        defaultBase = candidate;
        break;
      }
    }
  }
  if (!defaultBase) {
    for (const b of branchSet) {
      const bare = b.replace(/^origin\//, "");
      if (bare !== currentBranch) {
        defaultBase = b;
        break;
      }
    }
  }
  if (!defaultBase) defaultBase = currentBranch || "main";

  const priority = (b) => {
    if (b === defaultBase) return 0;
    const bare = b.replace(/^origin\//, "");
    if (bare === "main") return 1;
    if (bare === "master") return 2;
    if (bare === "develop" || bare === "dev") return 3;
    return 4;
  };
  const branches = [...branchSet].sort((a, b) => priority(a) - priority(b) || a.localeCompare(b));

  let dirtyCount = 0;
  try {
    const porcelain = await execGit(repoPath, ["status", "--porcelain"]);
    dirtyCount = porcelain
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean).length;
  } catch {}

  let aheadCount = 0;
  if (hasHead && defaultBase) {
    const bareBase = defaultBase.replace(/^origin\//, "");
    if (bareBase !== currentBranch) {
      try {
        const out = (await execGit(repoPath, ["rev-list", "--count", `${defaultBase}..HEAD`])).trim();
        aheadCount = Number(out) || 0;
      } catch {
        aheadCount = 0;
      }
    }
  }

  return { currentBranch, hasHead, defaultBase, branches, aheadCount, dirtyCount };
}

async function resolveDiffBaseSha(repoPath, baseBranch, hasHead) {
  const ref = String(baseBranch || "").trim();
  if (!ref || ref.startsWith("-") || /[\x00-\x1f\x7f]/.test(ref)) {
    throw new Error(`Invalid base branch reference: ${ref || "(empty)"}`);
  }
  const baseSha = (
    await execGit(repoPath, ["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`])
  ).trim();
  if (!/^[0-9a-f]{40,64}$/i.test(baseSha)) {
    throw new Error(`Could not resolve base branch: ${ref}`);
  }
  if (!hasHead) return baseSha;
  try {
    const mergeBase = (await execGit(repoPath, ["merge-base", baseSha, "HEAD"])).trim();
    if (/^[0-9a-f]{40,64}$/i.test(mergeBase)) return mergeBase;
  } catch {
    // Unrelated histories: fall back to direct comparison against baseSha.
  }
  return baseSha;
}

async function collectRepoDiff(repo, override = {}, metaArg = null) {
  const meta = metaArg || (await getRepoMetadata(repo.path));
  const bareDefault = (meta.defaultBase || "").replace(/^origin\//, "");
  const autoMode =
    meta.dirtyCount > 0
      ? "working"
      : meta.aheadCount > 0 && meta.defaultBase && bareDefault !== meta.currentBranch
        ? "branch"
        : "working";
  const mode = override.mode === "working" || override.mode === "branch" ? override.mode : autoMode;
  const baseBranch =
    typeof override.baseBranch === "string" && override.baseBranch.trim()
      ? override.baseBranch.trim()
      : meta.defaultBase;

  let diffRaw = "";
  let error = "";
  try {
    if (mode === "branch" && baseBranch) {
      const targetSha = await resolveDiffBaseSha(repo.path, baseBranch, meta.hasHead);
      diffRaw = await execGit(repo.path, [
        "diff",
        "--unified=3",
        "--no-color",
        "--find-renames",
        targetSha,
      ]);
    } else if (meta.hasHead) {
      diffRaw = await execGit(repo.path, [
        "diff",
        "--unified=3",
        "--no-color",
        "--find-renames",
        "HEAD",
      ]);
    } else {
      diffRaw = await execGit(repo.path, [
        "diff",
        "--unified=3",
        "--no-color",
        "--cached",
      ]);
    }
  } catch (err) {
    error = err.message || "Failed to collect git diff";
  }

  const files = parseUnifiedDiff(diffRaw);
  const existingPaths = new Set(files.map((f) => f.path));

  // Include untracked files (so newly created files appear before git add).
  try {
    const untrackedRaw = await execGit(repo.path, [
      "ls-files",
      "--others",
      "--exclude-standard",
    ]);
    const untrackedList = untrackedRaw
      .split("\n")
      .map((s) => unquoteGitPath(s))
      .filter((s) => s && !existingPaths.has(s))
      .slice(0, MAX_UNTRACKED_FILES);
    for (const relPath of untrackedList) {
      const entry = await buildUntrackedFileEntry(repo.path, relPath);
      if (entry) files.push(entry);
    }
  } catch {}

  let additions = 0;
  let deletions = 0;
  for (const f of files) {
    additions += f.additions;
    deletions += f.deletions;
  }

  return {
    id: repo.path,
    name: repo.name,
    path: repo.path,
    currentBranch: meta.currentBranch,
    defaultBase: meta.defaultBase,
    branches: meta.branches,
    aheadCount: meta.aheadCount,
    mode,
    baseBranch,
    error: error || null,
    stats: {
      files: files.length,
      additions,
      deletions,
    },
    files,
  };
}

async function collectWorkspaceDiff(cwd, { repoOverrides = {} } = {}) {
  const discovered = await discoverGitRepos(cwd);
  if (discovered.length === 0) {
    return {
      cwd,
      repos: [],
      totalFiles: 0,
      totalAdditions: 0,
      totalDeletions: 0,
    };
  }

  // First inspect metadata for each discovered repo; in multi-repo workspaces, filter to only
  // repositories that have uncommitted changes, commits ahead of defaultBase, or an explicit override.
  const withMeta = await Promise.all(
    discovered.map(async (repo) => ({
      repo,
      meta: await getRepoMetadata(repo.path),
      override: repoOverrides[repo.path] || repoOverrides[repo.name] || {},
    })),
  );

  const isMulti = withMeta.length > 1;
  const active = isMulti
    ? withMeta.filter(
        ({ meta, override }) =>
          meta.dirtyCount > 0 ||
          meta.aheadCount > 0 ||
          override.mode !== undefined ||
          override.baseBranch !== undefined,
      )
    : withMeta;

  const targetRepos = active.length > 0 ? active : withMeta.slice(0, 1);

  const results = await Promise.all(
    targetRepos.map(({ repo, meta, override }) => collectRepoDiff(repo, override, meta)),
  );

  // Drop completely clean repos in multi-repo mode unless explicitly overridden.
  const finalRepos = isMulti
    ? results.filter(
        (r) =>
          r.stats.files > 0 ||
          repoOverrides[r.path]?.mode !== undefined ||
          repoOverrides[r.path]?.baseBranch !== undefined,
      )
    : results;

  const sorted = (finalRepos.length > 0 ? finalRepos : results.slice(0, 1)).sort((a, b) => {
    const aHas = a.stats.files > 0 ? 0 : 1;
    const bHas = b.stats.files > 0 ? 0 : 1;
    return aHas - bHas || a.name.localeCompare(b.name);
  });

  let totalFiles = 0;
  let totalAdditions = 0;
  let totalDeletions = 0;
  for (const r of sorted) {
    totalFiles += r.stats.files;
    totalAdditions += r.stats.additions;
    totalDeletions += r.stats.deletions;
  }

  return {
    cwd,
    repos: sorted,
    totalFiles,
    totalAdditions,
    totalDeletions,
  };
}

module.exports = {
  discoverGitRepos,
  collectRepoDiff,
  collectWorkspaceDiff,
  parseUnifiedDiff,
};
