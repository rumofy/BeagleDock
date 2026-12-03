const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const {
  discoverGitRepos,
  collectWorkspaceDiff,
  parseUnifiedDiff,
} = require("../electron/git-diff");

function git(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  });
}

function initRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-b", "main"]);
  fs.writeFileSync(path.join(dir, "app.js"), "const a = 1;\nconst b = 2;\n");
  git(dir, ["add", "."]);
  git(dir, ["commit", "-m", "initial"]);
}

test("parseUnifiedDiff parses hunks, renames, additions, deletions and binary files", () => {
  const sample = [
    "diff --git a/src/old.js b/src/new.js",
    "similarity index 80%",
    "rename from src/old.js",
    "rename to src/new.js",
    "--- a/src/old.js",
    "+++ b/src/new.js",
    "@@ -1,3 +1,4 @@",
    " const x = 1;",
    "-const y = 2;",
    "+const y = 3;",
    "+const z = 4;",
    " export { x, y };",
    "diff --git a/logo.png b/logo.png",
    "Binary files a/logo.png and b/logo.png differ",
  ].join("\n");

  const files = parseUnifiedDiff(sample);
  assert.equal(files.length, 2);

  assert.equal(files[0].status, "renamed");
  assert.equal(files[0].oldPath, "src/old.js");
  assert.equal(files[0].path, "src/new.js");
  assert.equal(files[0].additions, 2);
  assert.equal(files[0].deletions, 1);
  assert.equal(files[0].hunks.length, 1);
  assert.deepEqual(
    files[0].hunks[0].lines.map((l) => [l.type, l.oldLine, l.newLine]),
    [
      ["context", 1, 1],
      ["del", 2, null],
      ["add", null, 2],
      ["add", null, 3],
      ["context", 3, 4],
    ],
  );

  assert.equal(files[1].path, "logo.png");
  assert.equal(files[1].binary, true);
});

test("collectWorkspaceDiff discovers only changed sub-repos, prefers origin branches, and supports working vs branch modes", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "beagledock-gitdiff-"));
  try {
    const apiDir = path.join(root, "api-gateway");
    const webDir = path.join(root, "web-app");
    const cleanDir = path.join(root, "clean-repo");
    const remoteDir = path.join(root, ".remote-origin.git");
    initRepo(apiDir);
    initRepo(webDir);
    initRepo(cleanDir);

    // Attach a bare origin remote to api-gateway with origin/main and origin/dev
    fs.mkdirSync(remoteDir, { recursive: true });
    git(remoteDir, ["init", "--bare"]);
    git(apiDir, ["remote", "add", "origin", remoteDir]);
    git(apiDir, ["push", "-u", "origin", "main"]);
    git(apiDir, ["checkout", "-b", "dev"]);
    git(apiDir, ["push", "-u", "origin", "dev"]);
    git(apiDir, ["checkout", "-b", "local-only-branch"]);
    git(apiDir, ["checkout", "-b", "feat/billing", "main"]);

    // api-gateway: feature branch with a committed change (clean working tree) -> defaults to branch mode against origin/main
    fs.writeFileSync(path.join(apiDir, "app.js"), "const a = 10;\nconst b = 2;\n");
    git(apiDir, ["add", "."]);
    git(apiDir, ["commit", "-m", "billing change"]);

    // web-app: stays on main with an uncommitted edit -> defaults to working mode
    fs.writeFileSync(path.join(webDir, "app.js"), "const a = 1;\nconst b = 20;\n");

    const discovered = await discoverGitRepos(root);
    assert.deepEqual(
      discovered.map((r) => r.name),
      ["api-gateway", "clean-repo", "web-app"],
    );

    const diff = await collectWorkspaceDiff(root);
    // clean-repo must be excluded because it has no changes
    assert.deepEqual(
      diff.repos.map((r) => r.name).sort(),
      ["api-gateway", "web-app"],
    );

    const apiRepo = diff.repos.find((r) => r.name === "api-gateway");
    const webRepo = diff.repos.find((r) => r.name === "web-app");

    // api-gateway has origin remote -> lists only origin/* branches, NOT local-only-branch
    assert.equal(apiRepo.mode, "branch");
    assert.equal(apiRepo.baseBranch, "origin/main");
    assert.ok(apiRepo.branches.includes("origin/main"));
    assert.ok(apiRepo.branches.includes("origin/dev"));
    assert.equal(apiRepo.branches.includes("local-only-branch"), false);
    assert.deepEqual(
      apiRepo.files.map((f) => f.path),
      ["app.js"],
    );

    // web-app is on main with uncommitted edit -> defaults to working mode
    assert.equal(webRepo.mode, "working");
    assert.equal(webRepo.files.length, 1);
    assert.equal(webRepo.files[0].path, "app.js");

    // Explicit override switches api-gateway to working mode (0 uncommitted files)
    const workingOnly = await collectWorkspaceDiff(root, {
      repoOverrides: { [apiRepo.id]: { mode: "working" } },
    });
    const apiWorking = workingOnly.repos.find((r) => r.name === "api-gateway");
    assert.equal(apiWorking.mode, "working");
    assert.deepEqual(apiWorking.files, []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("collectWorkspaceDiff rejects option-like baseBranch, uses merge-base, and handles non-ASCII paths", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "beagledock-gitdiff-sec-"));
  const forbiddenOut = path.join(root, "pwned.txt");
  try {
    initRepo(root);
    // Create feature branch with a commit and a non-ASCII untracked file
    git(root, ["checkout", "-b", "feat/acentos"]);
    fs.writeFileSync(path.join(root, "app.js"), "const a = 99;\nconst b = 2;\n");
    git(root, ["add", "app.js"]);
    git(root, ["commit", "-m", "feature commit"]);

    // Advance main with a separate file after feat/acentos branched off
    git(root, ["checkout", "main"]);
    fs.writeFileSync(path.join(root, "main-only.js"), "export const m = 1;\n");
    git(root, ["add", "main-only.js"]);
    git(root, ["commit", "-m", "main advanced"]);

    // Back on feature branch, add non-ASCII untracked file
    git(root, ["checkout", "feat/acentos"]);
    fs.writeFileSync(path.join(root, "ação.js"), "export const ok = true;\n");

    // 1. merge-base: main-only.js must NOT appear as a deletion in feat/acentos -> main diff
    const diff = await collectWorkspaceDiff(root, {
      repoOverrides: { [fs.realpathSync(root)]: { mode: "branch", baseBranch: "main" } },
    });
    const repo = diff.repos[0];
    assert.equal(repo.error, null);
    assert.deepEqual(
      repo.files.map((f) => f.path).sort(),
      ["app.js", "ação.js"],
    );

    // 2. Option injection via baseBranch must be rejected and never write files
    const injected = await collectWorkspaceDiff(root, {
      repoOverrides: {
        [fs.realpathSync(root)]: { mode: "branch", baseBranch: `--output=${forbiddenOut}` },
      },
    });
    assert.ok(injected.repos[0].error);
    assert.equal(fs.existsSync(forbiddenOut), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
