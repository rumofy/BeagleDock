const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  normalizeNotes,
  normalizeReviewPayload,
  parseFencedDiffNotes,
  createReviewNotesStore,
} = require("../electron/review-notes");

test("normalizeNotes validates kinds, paths, and line ranges", () => {
  const notes = normalizeNotes([
    { repo: "api", file: "./src\\index.ts", lineStart: 12, lineEnd: 18, kind: "attention", body: "Check timeout" },
    { file: "README.md", lineStart: 0, kind: "decision", body: "Kept concise" },
    { file: "", body: "Missing file should be dropped" },
    { file: "ok.js", body: "   " },
  ]);

  assert.equal(notes.length, 2);
  assert.equal(notes[0].file, "src/index.ts");
  assert.equal(notes[0].kind, "risk");
  assert.equal(notes[0].lineStart, 12);
  assert.equal(notes[0].lineEnd, 18);

  assert.equal(notes[1].file, "README.md");
  assert.equal(notes[1].kind, "tradeoff");
  assert.equal(notes[1].lineStart, 1);
  assert.equal(notes[1].lineEnd, 1);
});

test("parseFencedDiffNotes extracts fallback JSON blocks and ignores invalid ones", () => {
  const md = [
    "Here are the notes:",
    "```beagledock-diff-notes",
    '[{"repo":"web","file":"src/App.tsx","lineStart":10,"kind":"why","body":"Avoids re-mounting terminal."}]',
    "```",
    "```beagledock-diff-notes",
    "{broken json",
    "```",
  ].join("\n");

  const parsed = parseFencedDiffNotes(md);
  assert.equal(parsed.summary, null);
  assert.equal(parsed.notes.length, 1);
  assert.equal(parsed.notes[0].repo, "web");
  assert.equal(parsed.notes[0].file, "src/App.tsx");
  assert.equal(parsed.notes[0].kind, "why");

  const macro = normalizeReviewPayload({
    summary: {
      overview: "Adds coupon validation before Stripe session creation.",
      decisions: ["Fail fast on invalid coupon"],
      risks: ["Stripe API timeout returns 502"],
      testing: "Unit tests added for valid and expired coupons.",
    },
    notes: [{ file: "src/checkout.ts", lineStart: 12, kind: "why", body: "Avoid orphan intents" }],
  });
  assert.equal(macro.summary.overview, "Adds coupon validation before Stripe session creation.");
  assert.deepEqual(macro.summary.decisions, ["Fail fast on invalid coupon"]);
  assert.deepEqual(macro.summary.risks, ["Stripe API timeout returns 502"]);
  assert.equal(macro.notes.length, 1);
});

test("createReviewNotesStore reads, watches, and clears per-session notes", async () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "beagledock-rnotes-"));
  const updates = [];
  const store = createReviewNotesStore({
    baseDir,
    onUpdated: (sessionId, notes) => updates.push({ sessionId, notes }),
  });

  try {
    const filePath = store.watchSession("sess-1");
    assert.deepEqual(store.readNotes("sess-1"), []);

    fs.writeFileSync(
      filePath,
      JSON.stringify([{ file: "a.js", lineStart: 5, kind: "risk", body: "Watch null case" }]),
    );

    assert.equal(store.readNotes("sess-1").length, 1);
    assert.equal(store.readNotes("sess-1")[0].body, "Watch null case");

    store.clearNotes("sess-1");
    assert.deepEqual(store.readNotes("sess-1"), []);
    assert.ok(updates.some((u) => u.sessionId === "sess-1" && u.notes.notes.length === 0));
  } finally {
    store.closeAll();
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});
