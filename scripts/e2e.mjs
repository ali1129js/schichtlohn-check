// Browser tests (SL-42) for Schichtlohn-Check in real Chrome, with synthetic fixtures only.
//
// Runs in CI as the `e2e` job in .github/workflows/ci.yml (the runner's Chrome), and locally with:
//   npm run build && npm run e2e
// It starts `vite preview` on the existing build itself and stops it at the end, also on failure.
// Needs a Chrome binary (CHROME, default /usr/bin/google-chrome). APP_URL skips starting the server.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 4181;
const BASE = process.env.APP_URL ?? `http://127.0.0.1:${PORT}/`;
const ORIGIN = new URL(BASE).origin;
const SHOTS = process.env.E2E_SHOTS ?? path.join(ROOT, "e2e-screenshots");
const fixture = (name) => path.join(ROOT, "tests", "fixtures", name);

let server;
function stopServer() {
  if (server && server.exitCode === null) {
    try {
      process.kill(-server.pid, "SIGTERM");
    } catch {
      server.kill("SIGTERM");
    }
  }
}
process.on("exit", stopServer);
process.on("SIGINT", () => process.exit(130));
process.on("SIGTERM", () => process.exit(143));

async function ensureServer() {
  if (process.env.APP_URL) return;
  server = spawn("npx", ["vite", "preview", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"], {
    cwd: ROOT,
    detached: true,
    stdio: "ignore",
  });
  let up = false;
  for (let i = 0; i < 60 && !up; i += 1) {
    try {
      up = (await fetch(BASE)).ok;
    } catch {
      up = false;
    }
    if (!up) await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (!up) {
    console.error(`vite preview did not start on ${BASE}. Run npm run build first.`);
    process.exit(1);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const failures = [];
let passed = 0;

/** Text that only exists inside the synthetic payslips; it must never leave the browser. */
const PAYSLIP_MARKERS = ["Max Beispiel", "Musterzeit", "Normalstunden", "Gesamtbrutto"];

async function newPage(browser, { theme = "khaki", width = 1280, storage = {}, locale = "en" } = {}) {
  const ctx = await browser.newContext({
    viewport: { width, height: 900 },
    reducedMotion: "reduce",
    acceptDownloads: true,
    timezoneId: "Europe/Berlin",
  });
  await ctx.addInitScript(
    ([t, l, entries]) => {
      if (!sessionStorage.getItem("e2e-seeded")) {
        localStorage.setItem("schichtlohn.theme.v1", JSON.stringify(t));
        localStorage.setItem("schichtlohn-check.locale", l);
        for (const [k, v] of entries) localStorage.setItem(k, v);
        sessionStorage.setItem("e2e-seeded", "1");
      }
    },
    [theme, locale, Object.entries(storage)],
  );
  const page = await ctx.newPage();
  const requests = [];
  page.on("request", (r) => requests.push({ url: r.url(), method: r.method(), body: r.postData() ?? "" }));
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => void d.accept());
  return { ctx, page, requests, errors };
}

function checkNetwork(requests, label) {
  for (const r of requests) {
    const u = new URL(r.url);
    if (u.protocol === "blob:" || u.protocol === "data:") continue;
    assert(u.origin === ORIGIN, `${label}: request to another origin ${u.origin} (${r.method})`);
    const hay = decodeURIComponent(r.url) + " " + r.body;
    for (const m of PAYSLIP_MARKERS) assert(!hay.includes(m), `${label}: request carries payslip content (${m})`);
    assert(r.method === "GET" || r.method === "HEAD", `${label}: unexpected ${r.method} request to ${r.url}`);
  }
}

const nav = (page, name) => page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name, exact: true });

async function test(browser, name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`ok   ${name}`);
  } catch (err) {
    failures.push(name);
    console.error(`FAIL ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function shot(page, name) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }).catch(() => {});
}

async function setupFromSample(page) {
  await nav(page, "Settings").click();
  await page.getByRole("button", { name: "Try sample payslip" }).click();
  const preview = page.getByTestId("payslip-setup-preview");
  await preview.waitFor({ timeout: 30000 });
  await preview.getByRole("button", { name: "Apply detected settings" }).click();
  await page.getByText(/Applied \d+ selected setting/).waitFor();
}

const stored = (page) => page.evaluate(() => localStorage.getItem("schichtlohn.data.v1"));

// Load the same constant the app uses, so the migration test follows every schema bump.
async function loadSchemaVersion() {
  const { build } = await import("vite");
  const result = await build({
    root: ROOT,
    configFile: false,
    logLevel: "error",
    resolve: { alias: { "@": path.join(ROOT, "src") } },
    ssr: { noExternal: true },
    build: { ssr: path.join(ROOT, "src", "lib", "model.ts"), write: false, target: "node22" },
  });
  const output = Array.isArray(result) ? result[0] : result;
  const chunk = output?.output.find((o) => o.type === "chunk" && o.isEntry);
  if (!chunk) throw new Error("could not load SCHEMA_VERSION from src/lib/model.ts");
  const model = await import("data:text/javascript;base64," + Buffer.from(chunk.code).toString("base64"));
  if (!Number.isInteger(model.SCHEMA_VERSION)) throw new Error("src/lib/model.ts does not export a valid SCHEMA_VERSION");
  return model.SCHEMA_VERSION;
}
const SCHEMA_VERSION = await loadSchemaVersion();

await ensureServer();
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? "/usr/bin/google-chrome",
  args: ["--no-sandbox"],
});

await test(browser, "set up from the sample PDF and apply the preview", async () => {
  const { ctx, page, requests } = await newPage(browser);
  try {
    await page.goto(BASE);
    await setupFromSample(page);
    const data = JSON.parse((await stored(page)) ?? "{}");
    assert(data.settings && data.settings.baseRate > 0, "settings not saved");
    assert(data.settings.eg !== "1" || data.settings.baseRate !== 15.33, "sample settings were not applied");
    checkNetwork(requests, "setup");
  } catch (err) {
    await shot(page, "setup-sample");
    throw err;
  }
  await ctx.close();
});

await test(browser, "import a scanned sample with OCR", async () => {
  const { ctx, page, requests } = await newPage(browser);
  try {
    await page.goto(BASE);
    await nav(page, "Payslip").click();
    await page.getByLabel("Choose payslip file").setInputFiles(fixture("scan-zvoove.png"));
    const apply = page.getByRole("button", { name: /^Apply \d+ value/ });
    await apply.waitFor({ timeout: 120000 });
    const steps = await page.getByRole("list", { name: "Import steps" }).innerText();
    assert(/OCR|recogni/i.test(steps), `OCR step not shown: ${steps}`);
    await page.getByRole("checkbox", { name: /I have checked the ticked values/ }).check();
    await apply.click();
    await page.waitForTimeout(300);
    const data = JSON.parse((await stored(page)) ?? "{}");
    assert(Object.keys(data.payslips ?? {}).length > 0, "scanned payslip not applied");
    checkNetwork(requests, "ocr import");
    assert(requests.some((r) => /\/ocr\//.test(r.url)), "OCR assets were not loaded from the app");
  } catch (err) {
    await shot(page, "ocr-import");
    throw err;
  }
  await ctx.close();
});

await test(browser, "add a night shift and check the monthly pay", async () => {
  const { ctx, page } = await newPage(browser);
  try {
    await page.goto(BASE);
    await setupFromSample(page);
    await nav(page, "Shifts").click();
    await page.getByRole("button", { name: /^\+ Nacht/ }).click();
    await page.locator("[aria-label*='1 shift(s)']").first().waitFor();
    await nav(page, "Pay").click();
    const gross = page.getByText("Gross total (from shifts)").first();
    await gross.waitFor();
    const text = await page.locator("main").innerText();
    const m = text.match(/Gross total \(from shifts\)\s*([\d.,]+)\s*€/);
    assert(m, "gross total not found on the Pay page");
    const value = Number(m[1].replace(/\./g, "").replace(",", "."));
    assert(value > 0, `gross total is ${m[1]}`);
    assert(/Night|Nacht/.test(text), "night surcharge not shown");
  } catch (err) {
    await shot(page, "night-shift-pay");
    throw err;
  }
  await ctx.close();
});

await test(browser, "reload and confirm the data persists", async () => {
  const { ctx, page } = await newPage(browser);
  try {
    await page.goto(BASE);
    await setupFromSample(page);
    await nav(page, "Shifts").click();
    await page.getByRole("button", { name: /^\+ Nacht/ }).click();
    await page.locator("[aria-label*='1 shift(s)']").first().waitFor();
    const before = JSON.parse((await stored(page)) ?? "{}");
    await page.reload();
    const after = JSON.parse((await stored(page)) ?? "{}");
    assert(after.shifts?.length === 1, "shift lost after reload");
    assert(after.settings.baseRate === before.settings.baseRate, "settings changed after reload");
    await nav(page, "Shifts").click();
    await page.locator("[aria-label*='1 shift(s)']").first().waitFor();
  } catch (err) {
    await shot(page, "reload-persist");
    throw err;
  }
  await ctx.close();
});

// Saved by app version 0.1 (schema 1), same shape as tests/migrations.test.ts.
const V1 = {
  version: 1,
  settings: {
    eg: "2a", baseRate: 15.5, bzMonths: 10, bzAuto: false, bzPct: 20, region: "BE", weeklyHours: 35,
    overtimePct: 25, overtimeThresholdPct: 15, nightStart: "23:00", nightEnd: "06:00", nightPct: 25,
    sundayPct: 50, holidayPct: 100, combine: "highest", surchargeBase: "base", overtimeBase: "base",
    baseHoursMode: "worked", contractStart: "2026-01-01", tolerance: 0.05,
  },
  shifts: [{ id: "s1", date: "2026-03-04", start: "22:00", end: "06:00", breaks: [{ start: "02:00", minutes: 30 }], kind: "N" }],
  payslips: { "2026-03": { lines: { nacht: { hours: 7.5, rate: 3.88, amount: 29.1 } }, gesamtbrutto: 100 } },
};

await test(browser, "load saved data from an older schema version", async () => {
  assert(V1.version < SCHEMA_VERSION, "migration fixture must be older than the current schema");
  const { ctx, page } = await newPage(browser, { storage: { "schichtlohn.data.v1": JSON.stringify(V1) } });
  try {
    await page.goto(BASE);
    await nav(page, "Settings").click();
    assert((await page.locator("#eg").inputValue()) === "2a", "older settings not loaded");
    await nav(page, "Shifts").click();
    // Save something so the migrated data is written back.
    await page.getByRole("button", { name: /^\+ Früh/ }).click();
    await page.waitForTimeout(300);
    const data = JSON.parse((await stored(page)) ?? "{}");
    assert(data.schemaVersion === SCHEMA_VERSION, `schema version is ${data.schemaVersion}, expected ${SCHEMA_VERSION}`);
    const original = await page.evaluate((key) => localStorage.getItem(key), `schichtlohn.data.v1.pre-v${SCHEMA_VERSION}`);
    assert(original === JSON.stringify(V1), "original older data was not kept as a copy");
    assert(data.shifts.some((s) => s.id === "s1"), "older shift lost in migration");
    assert(data.shifts.length === 2, `expected 2 shifts, got ${data.shifts.length}`);
    assert(data.payslips?.["2026-03"], "older payslip lost in migration");
    assert(data.settings.baseRate === 15.5, "older base rate changed");
  } catch (err) {
    await shot(page, "older-schema");
    throw err;
  }
  await ctx.close();
});

await test(browser, "export and restore a backup", async () => {
  const { ctx, page } = await newPage(browser);
  try {
    await page.goto(BASE);
    await setupFromSample(page);
    await nav(page, "Shifts").click();
    await page.getByRole("button", { name: /^\+ Nacht/ }).click();
    await page.locator("[aria-label*='1 shift(s)']").first().waitFor();
    const before = JSON.parse((await stored(page)) ?? "{}");
    await nav(page, "Data & sources").click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Export JSON backup" }).click(),
    ]);
    const file = path.join(SHOTS, "backup.json");
    mkdirSync(SHOTS, { recursive: true });
    await download.saveAs(file);
    const envelope = JSON.parse(readFileSync(file, "utf8"));
    const backup = envelope.data ?? envelope;
    assert(backup.shifts?.length === 1, "backup does not contain the shift");
    // Change the data, then restore the backup into it.
    await nav(page, "Shifts").click();
    await page.getByRole("button", { name: /^\+ Früh/ }).click();
    await page.locator("[aria-label*='2 shift(s)']").first().waitFor();
    await nav(page, "Data & sources").click();
    await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
    await page.getByText(/Imported/).waitFor();
    const after = JSON.parse((await stored(page)) ?? "{}");
    assert(after.shifts.length === 1, `restored ${after.shifts.length} shifts`);
    assert(after.settings.baseRate === before.settings.baseRate, "settings not restored");
  } catch (err) {
    await shot(page, "backup");
    throw err;
  }
  await ctx.close();
});

for (const [theme, label] of [["khaki", "light"], ["graphite", "dark"]]) {
  await test(browser, `main flow in the ${label} theme (${theme}) at 1280 px`, async () => {
    const { ctx, page, errors, requests } = await newPage(browser, { theme, width: 1280 });
    try {
      await page.goto(BASE);
      await setupFromSample(page);
      await nav(page, "Shifts").click();
      await page.getByRole("button", { name: /^\+ Nacht/ }).click();
      await nav(page, "Pay").click();
      await page.getByText("Gross total (from shifts)").first().waitFor();
      const current = await page.evaluate(() => document.documentElement.dataset.theme ?? "");
      assert(current === theme, `theme is ${current}, expected ${theme}`);
      for (const tab of ["Shifts", "Pay", "Payslip", "Settings", "Data & sources"]) {
        await nav(page, tab).click();
        const overflow = await page.evaluate(() => {
          window.scrollTo(10000, 0);
          const x = window.scrollX;
          window.scrollTo(0, 0);
          return x;
        });
        assert(overflow <= 0, `${tab}: horizontal overflow ${overflow}px at 1280 px`);
      }
      assert(errors.length === 0, `page errors: ${errors.join("; ")}`);
      checkNetwork(requests, `${theme} flow`);
    } catch (err) {
      await shot(page, `${theme}-1280`);
      throw err;
    }
    await ctx.close();
  });
}

await test(browser, "pages do not overflow at 390 px", async () => {
  const { ctx, page } = await newPage(browser, { width: 390 });
  try {
    await page.goto(BASE);
    await setupFromSample(page);
    for (const tab of ["Shifts", "Pay", "Payslip", "Settings", "Data & sources"]) {
      await nav(page, tab).click();
      const overflow = await page.evaluate(() => {
        window.scrollTo(10000, 0);
        const x = window.scrollX;
        window.scrollTo(0, 0);
        return x;
      });
      assert(overflow <= 0, `${tab}: horizontal overflow ${overflow}px at 390 px`);
    }
  } catch (err) {
    await shot(page, "390");
    throw err;
  }
  await ctx.close();
});

await browser.close();
stopServer();
console.log(`${passed} passed, ${failures.length} failed`);
process.exit(failures.length > 0 ? 1 : 0);
