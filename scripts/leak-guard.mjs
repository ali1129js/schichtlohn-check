#!/usr/bin/env node
// Leak guard. Usage: node leak-guard.mjs <dir> [--deny file] [--exclude relpath]...
//        git log -p | node leak-guard.mjs --stdin   (scan piped text, e.g. history)
// Env DENY_EXTRA=path adds a private list. Exit 1 on any hit.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
let stdin = false;
let dir = ".",
  denyFile = path.join(here, "deny-public.txt");
const excludes = new Set();
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--deny") denyFile = args[++i];
  else if (args[i] === "--stdin") stdin = true;
  else if (args[i] === "--exclude") excludes.add(path.normalize(args[++i]));
  else dir = args[i];
}
const SKIP_DIRS = new Set(["node_modules", "dist", ".git", ".vercel"]);
// generated, not committed: the self-hosted OCR engine copied from node_modules
const SKIP_PATHS = new Set([path.normalize("public/ocr")]);
// synthetic test fixtures (made-up person "Max Beispiel") and the README screenshot of the
// built-in sample, allowed despite their file type
const ALLOW_FILES = new Set(["tests/fixtures/scan-zvoove.png", "docs/screenshot.png"].map((p) => path.normalize(p)));
const BANNED_FILE = [
  /logo/i,
  /cross/i,
  /\.zip$/i,
  /\.heic$/i,
  /\.jpe?g$/i,
  /\.png$/i,
  /\.webp$/i,
  /\.gif$/i,
  /\.tiff?$/i,
  /\.raw$/i,
];
const BINARY = /\.(zip|heic|jpe?g|png|webp|gif|tiff?|raw|pdf|ico|woff2?|gz|wasm)$/i;

function loadList(f) {
  return fs
    .readFileSync(f, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => {
      const m = /^h(w?):(\d+):([0-9a-f]+)$/.exec(l);
      if (m) return { label: l, hash: m[3], len: +m[2], word: m[1] === "w" };
      return l.startsWith("re:")
        ? { label: l, re: new RegExp(l.slice(3), "gi") }
        : { label: l, re: new RegExp(l.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi") };
    });
}
const rules = loadList(denyFile);
if (process.env.DENY_EXTRA) rules.push(...loadList(process.env.DENY_EXTRA));

const h16 = (t) => crypto.createHash("sha256").update(t).digest("hex").slice(0, 16);
const hashRules = rules.filter((r) => r.hash);
const lens = [...new Set(hashRules.filter((r) => !r.word).map((r) => r.len))];
const wantSub = new Map(hashRules.filter((r) => !r.word).map((r) => [r.hash, r]));
const wantWord = new Map(hashRules.filter((r) => r.word).map((r) => [r.hash, r]));
const isWord = (c) => /\p{L}/u.test(c ?? "");
function lineHits(line) {
  const out = [];
  const low = line.toLowerCase();
  for (const r of rules) {
    if (!r.re) continue;
    r.re.lastIndex = 0;
    if (r.re.test(line)) out.push(r.label);
  }
  if (hashRules.length && /[a-z]/i.test(low)) {
    for (const L of lens)
      for (let i = 0; i + L <= low.length; i++) {
        const r = wantSub.get(h16(low.slice(i, i + L)));
        if (r) out.push(r.label);
      }
    for (const m of low.matchAll(/\p{L}+/gu)) {
      const r = wantWord.get(h16(m[0]));
      if (r && !isWord(low[m.index - 1])) out.push(r.label);
    }
  }
  return out;
}
// Skip only local browser-test output that Git ignores. --others excludes tracked files, so a file
// added with git add -f is still scanned. New untracked files elsewhere are scanned as well.
// Without Git (or outside a repository), scan everything.
function ignoredE2eFiles() {
  if (stdin) return new Set();
  try {
    const out = execFileSync("git", ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--", "e2e-screenshots"], {
      cwd: dir,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return new Set(
      out
        .split("\0")
        .filter((p) => p.startsWith("e2e-screenshots/") && !p.endsWith("/"))
        .map((p) => path.normalize(p)),
    );
  } catch {
    return new Set();
  }
}
const ignoredE2e = ignoredE2eFiles();

const hits = [];
function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const full = path.join(d, e.name),
      rel = path.relative(dir, full);
    if (ignoredE2e.has(path.normalize(rel)) && !e.isDirectory()) continue;
    if (excludes.has(path.normalize(rel)) || SKIP_PATHS.has(path.normalize(rel))) continue;
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(full);
      continue;
    }
    if ((!ALLOW_FILES.has(path.normalize(rel)) && BANNED_FILE.some((r) => r.test(e.name))) || lineHits(e.name).length)
      hits.push(`${rel}: banned file type/name`);
    if (BINARY.test(e.name)) continue;
    fs.readFileSync(full, "utf8")
      .split(/\r?\n/)
      .forEach((line, n) => {
        for (const l of lineHits(line)) hits.push(`${rel}:${n + 1}: "${l}"`);
      });
  }
}
function scanText(label, text) {
  text.split(/\r?\n/).forEach((line, n) => {
    for (const l of lineHits(line)) hits.push(`${label}:${n + 1}: "${l}"`);
  });
}
if (stdin) scanText("<stdin>", fs.readFileSync(0, "utf8"));
else walk(dir);
if (hits.length) {
  console.error(`LEAK GUARD: ${hits.length} hit(s)\n` + hits.join("\n"));
  process.exit(1);
}
console.log(`LEAK GUARD: clean (${rules.length} rules)`);
