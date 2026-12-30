import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const guard = fileURLToPath(new URL("../scripts/leak-guard.mjs", import.meta.url));
let root: string;

function put(file: string, content = "synthetic test marker"): void {
  const full = path.join(root, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, content);
}

function git(...args: string[]): void {
  execFileSync("git", args, { cwd: root, stdio: "ignore" });
}

function scan() {
  const deny = path.join(root, "..", path.basename(root) + "-deny.txt");
  writeFileSync(deny, "synthetic test marker\n");
  try {
    const env = { ...process.env };
    delete env.DENY_EXTRA;
    const r = spawnSync(process.execPath, [guard, root, "--deny", deny], { encoding: "utf8", env });
    return { status: r.status, output: r.stdout + r.stderr };
  } finally {
    rmSync(deny, { force: true });
  }
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "leak-guard-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("leak guard", () => {
  it("skips gitignored local browser-test output", () => {
    git("init", "-q");
    put(".gitignore", "e2e-screenshots\n");
    put("e2e-screenshots/failure.png");
    put("e2e-screenshots/backup.json");
    expect(scan().status).toBe(0);
  });

  it("still scans browser-test output that was force-added to Git", () => {
    git("init", "-q");
    put(".gitignore", "e2e-screenshots\n");
    put("e2e-screenshots/nested/failure.png");
    put("e2e-screenshots/backup.json");
    git("add", "-f", "e2e-screenshots");
    const r = scan();
    expect(r.status).toBe(1);
    expect(r.output).toContain("e2e-screenshots/nested/failure.png: banned file type/name");
    expect(r.output).toContain("e2e-screenshots/backup.json:1");
  });

  it("still scans new untracked files and other ignored files", () => {
    git("init", "-q");
    put(".gitignore", "e2e-screenshots\nignored.txt\n");
    put("new.txt");
    put("ignored.txt");
    put("tracked.txt");
    git("add", "tracked.txt");
    const r = scan();
    expect(r.status).toBe(1);
    for (const file of ["new.txt", "ignored.txt", "tracked.txt"]) expect(r.output).toContain(file + ":1");
  });

  it("scans browser-test output when Git does not ignore it or the directory is not a repository", () => {
    put("e2e-screenshots/failure.png");
    expect(scan().status).toBe(1);
    git("init", "-q");
    const r = scan();
    expect(r.status).toBe(1);
    expect(r.output).toContain("e2e-screenshots/failure.png: banned file type/name");
  });
});
