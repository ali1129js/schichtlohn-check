import { describe, expect, it } from "vitest";
import { buildAzkLedger } from "@/lib/azk";
import { contractMonthHours } from "@/lib/calc";
import { defaultSettings, emptyData, SCHEMA_VERSION, type AppData, type Shift } from "@/lib/model";
import { exportJson, importJson, loadData, memoryKV, DATA_KEY } from "@/lib/storage";
import { decryptBackup, encryptBackup } from "@/lib/encryptedBackup";

function shift(id: string, date: string, start = "08:00", end = "16:00"): Shift {
  return { id, date, start, end, breaks: [], kind: "F" };
}

function base(): AppData {
  const d = emptyData();
  d.settings = { ...defaultSettings(), weeklyHours: 35 };
  return d;
}

const contract = contractMonthHours(35);

describe("SL-41 working time account", () => {
  it("carries the balance across several months", () => {
    const d = base();
    d.azk = { openingBalance: 10, startMonth: "2026-01", confirmedMonths: [], corrections: [] };
    d.shifts = [shift("a", "2026-01-05"), shift("b", "2026-02-05"), shift("c", "2026-03-05")];
    d.payslips = {
      "2026-01": { lines: {}, azkSaldo: 10 + 8 - contract },
      "2026-02": { lines: {}, azkSaldo: 10 + 2 * (8 - contract) },
      "2026-03": { lines: {}, azkSaldo: 10 + 3 * (8 - contract) },
    };
    const ledger = buildAzkLedger(d, "2026-03", 200);
    expect(ledger.enabled).toBe(true);
    expect(ledger.rows.map((r) => r.month)).toEqual(["2026-01", "2026-02", "2026-03"]);
    expect(ledger.rows[0]!.calculated).toBeCloseTo(10 + 8 - contract, 2);
    expect(ledger.rows[2]!.calculated).toBeCloseTo(10 + 3 * (8 - contract), 2);
    expect(ledger.rows.every((r) => !r.mismatch)).toBe(true);
  });

  it("subtracts Freizeitauszahlung hours", () => {
    const d = base();
    d.azk = { openingBalance: 20, startMonth: "2026-01", confirmedMonths: [], corrections: [] };
    d.shifts = [shift("a", "2026-01-05")];
    d.payslips = { "2026-01": { lines: { freizeit: { hours: 5 } }, azkSaldo: 20 + 8 - contract - 5 } };
    const row = buildAzkLedger(d, "2026-01", 200).rows[0]!;
    expect(row.payout).toBe(5);
    expect(row.calculated).toBeCloseTo(20 + 8 - contract - 5, 2);
    expect(row.mismatch).toBe(false);
  });

  it("keeps a negative balance and marks a difference above 0.25 h", () => {
    const d = base();
    d.azk = { openingBalance: -4, startMonth: "2026-01", confirmedMonths: [], corrections: [] };
    d.shifts = [shift("a", "2026-01-05", "08:00", "10:00")];
    const calculated = -4 + 2 - contract;
    d.payslips = { "2026-01": { lines: {}, azkSaldo: calculated - 0.4 } };
    const row = buildAzkLedger(d, "2026-01", 200).rows[0]!;
    expect(row.calculated).toBeLessThan(0);
    expect(row.calculated).toBeCloseTo(calculated, 2);
    expect(row.mismatch).toBe(true);
  });

  it("does not mark a difference of 0.25 h", () => {
    const d = base();
    d.azk = { openingBalance: 0, startMonth: "2026-01", confirmedMonths: [], corrections: [] };
    d.shifts = [shift("a", "2026-01-05")];
    const calculated = 8 - contract;
    d.payslips = { "2026-01": { lines: {}, azkSaldo: calculated + 0.25 } };
    expect(buildAzkLedger(d, "2026-01", 200).rows[0]!.mismatch).toBe(false);
  });

  it("stops at a month without shifts or a payslip until it is confirmed", () => {
    const d = base();
    d.azk = { openingBalance: 0, startMonth: "2026-01", confirmedMonths: [], corrections: [] };
    d.shifts = [shift("a", "2026-01-05"), shift("c", "2026-03-05")];
    d.payslips = {
      "2026-01": { lines: {}, azkSaldo: 0 },
      "2026-03": { lines: {}, azkSaldo: 0 },
    };
    const stopped = buildAzkLedger(d, "2026-03", 200);
    expect(stopped.stoppedAt).toBe("2026-02");
    expect(stopped.rows[1]!.missing).toBe(true);
    expect(stopped.rows[1]!.calculated).toBeNull();
    expect(stopped.rows[2]!.blocked).toBe(true);
    expect(stopped.rows[2]!.calculated).toBeNull();

    d.azk.confirmedMonths = ["2026-02"];
    const resumed = buildAzkLedger(d, "2026-03", 200);
    expect(resumed.stoppedAt).toBeNull();
    expect(resumed.rows[1]!.calculated).not.toBeNull();
    expect(resumed.rows[2]!.calculated).not.toBeNull();
  });

  it("lets a dated correction continue the calculation and adjust the balance", () => {
    const d = base();
    d.azk = {
      openingBalance: 0,
      startMonth: "2026-01",
      confirmedMonths: [],
      corrections: [{ id: "c1", date: "2026-02-10", hours: 3, note: "Nachbuchung" }],
    };
    d.shifts = [shift("a", "2026-01-05"), shift("c", "2026-03-05")];
    d.payslips = { "2026-01": { lines: {} }, "2026-03": { lines: {} } };
    const ledger = buildAzkLedger(d, "2026-03", 200);
    expect(ledger.stoppedAt).toBeNull();
    expect(ledger.rows[1]!.correctionHours).toBe(3);
    const jan = ledger.rows[0]!.calculated!;
    expect(ledger.rows[1]!.calculated).toBeCloseTo(jan + 0 - contract + 3, 2);
  });

  it("warns when the balance exceeds the plus-hours limit from the data file", () => {
    const d = base();
    d.azk = { openingBalance: 201, startMonth: "2026-01", confirmedMonths: ["2026-01"], corrections: [] };
    d.payslips = { "2026-01": { lines: {}, azkSaldo: 201 } };
    const row = buildAzkLedger(d, "2026-01", 200).rows[0]!;
    expect(row.overLimit).toBe(true);
    const under = base();
    under.azk = { openingBalance: 0, startMonth: "2026-01", confirmedMonths: ["2026-01"], corrections: [] };
    expect(buildAzkLedger(under, "2026-01", 200).rows[0]!.overLimit).toBe(false);
  });

  it("migrates saved schema 6 data with the feature off", () => {
    const old = {
      schemaVersion: 6,
      settings: defaultSettings(),
      shifts: [shift("a", "2026-01-05")],
      payslips: {},
      labelMap: {},
    };
    const kv = memoryKV({ [DATA_KEY]: JSON.stringify(old) });
    const loaded = loadData(kv);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.data.schemaVersion).toBe(SCHEMA_VERSION);
    expect(loaded.data.shifts).toHaveLength(1);
    expect(loaded.data.azk?.openingBalance ?? null).toBeNull();
    expect(loaded.data.azk?.startMonth ?? null).toBeNull();
    expect(buildAzkLedger(loaded.data, "2026-01", 200).enabled).toBe(false);
  });

  it("round-trips the working time account through plain and encrypted backups", async () => {
    const d = base();
    d.azk = {
      openingBalance: 12.5,
      startMonth: "2026-04",
      confirmedMonths: ["2026-05"],
      corrections: [{ id: "c1", date: "2026-05-02", hours: -1.5, note: "Korrektur" }],
    };
    const plain = exportJson(d);
    const imported = importJson(plain);
    expect(imported.ok).toBe(true);
    if (imported.ok) expect(imported.data.azk).toEqual(d.azk);

    const encrypted = await encryptBackup(plain, "correct horse battery");
    const opened = await decryptBackup(encrypted, "correct horse battery");
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const again = importJson(opened.text);
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.data.azk).toEqual(d.azk);
  });
});
