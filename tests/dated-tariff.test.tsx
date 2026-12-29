// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { I18nProvider } from "@/i18n";
import { baseRateForDate, calcMonth, cents } from "@/lib/calc";
import { comparePayslip } from "@/lib/compare";
import { computeShiftRows, shiftsToCsv } from "@/lib/csvExport";
import { defaultSettings, emptyData, SCHEMA_VERSION, type Shift } from "@/lib/model";
import { compareWithPreviousMonth } from "@/lib/monthCompare";
import { formatPaySummaryMarkdown } from "@/lib/paySummaryMarkdown";
import { computeShiftPay, formatShiftText } from "@/lib/shiftText";
import { DATA_KEY, loadData, memoryKV, migrate } from "@/lib/storage";
import { yearToDateTotals } from "@/lib/yearTotals";
import { SettingsPage } from "@/pages/SettingsPage";
import { DataProvider } from "@/state/DataContext";
import { HolidaySyncProvider } from "@/state/HolidaySync";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const shift = (id: string, date: string, start: string, end: string, kind: Shift["kind"] = "F"): Shift => ({
  id,
  date,
  start,
  end,
  breaks: [],
  kind,
});

describe("SL-33 dated tariff rates", () => {
  it("uses March 2027 rate in March and April 2027 rate in April for EG 2a", () => {
    const st = {
      ...defaultSettings("2026-10-01"),
      eg: "2a" as const,
      baseRate: 15.67,
      followTariffByDate: true,
      bzAuto: false,
      bzPct: 0,
      baseHoursMode: "worked" as const,
    };
    const shifts = [
      shift("m1", "2027-03-10", "08:00", "16:00"),
      shift("a1", "2027-04-10", "08:00", "16:00"),
    ];

    const march = calcMonth(shifts, "2027-03", st);
    const april = calcMonth(shifts, "2027-04", st);

    expect(baseRateForDate(st, "2027-03-31")).toBe(15.67);
    expect(baseRateForDate(st, "2027-04-01")).toBe(16.22);
    expect(march.baseRate).toBe(15.67);
    expect(april.baseRate).toBe(16.22);
    expect(march.components.find((c) => c.key === "grundlohn")?.amount).toBe(cents(8 * 15.67));
    expect(april.components.find((c) => c.key === "grundlohn")?.amount).toBe(cents(8 * 16.22));
  });

  it("splits a night shift from 31.03.2027 into 01.04.2027 across March and April rates", () => {
    const st = {
      ...defaultSettings("2026-10-01"),
      eg: "2a" as const,
      baseRate: 15.67,
      followTariffByDate: true,
      bzAuto: false,
      bzPct: 0,
      nightStart: "23:00",
      nightEnd: "06:00",
      nightPct: 25,
      surchargeBase: "base" as const,
      surchargeRounding: "rate" as const,
      baseHoursMode: "worked" as const,
    };
    // 22:00-24:00 on 31.03.2027 (2h total, 1h night at March rate 15.67)
    // 00:00-06:00 on 01.04.2027 (6h total, 6h night at April rate 16.22)
    const crossShift = shift("n-cross", "2027-03-31", "22:00", "06:00", "N");

    const march = calcMonth([crossShift], "2027-03", st);
    const april = calcMonth([crossShift], "2027-04", st);

    const marchBase = cents(2 * 15.67);
    const marchNight = cents(1 * cents(15.67 * 0.25));
    const aprilBase = cents(6 * 16.22);
    const aprilNight = cents(6 * cents(16.22 * 0.25));

    expect(march.total).toBe(cents(marchBase + marchNight));
    expect(april.total).toBe(cents(aprilBase + aprilNight));

    // Copied shift text and CSV compute the exact same combined total for that shift
    const shiftPay = computeShiftPay(crossShift, st);
    expect(shiftPay.total).toBe(cents(march.total + april.total));

    const text = formatShiftText(crossShift, st, "de");
    expect(text).toContain(shiftPay.total.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

    const rows = computeShiftRows([crossShift], st);
    expect(rows[0]?.baseRate).toBe("15.67/16.22");
    expect(rows[0]?.grossPay).toBe(shiftPay.total.toFixed(2));
  });

  it("never overwrites custom rates or manually entered fixed rates", () => {
    const customSt = {
      ...defaultSettings("2026-10-01"),
      eg: "custom" as const,
      baseRate: 21.5,
      followTariffByDate: true,
      bzAuto: false,
      bzPct: 0,
    };
    expect(baseRateForDate(customSt, "2027-03-15")).toBe(21.5);
    expect(baseRateForDate(customSt, "2027-04-15")).toBe(21.5);

    const manualSt = {
      ...defaultSettings("2026-10-01"),
      eg: "2a" as const,
      baseRate: 18.0,
      followTariffByDate: false,
      bzAuto: false,
      bzPct: 0,
    };
    expect(baseRateForDate(manualSt, "2027-04-15")).toBe(18.0);
  });

  it("migrates schema versions 1, 2 and 3 to current schema with followTariffByDate = false", () => {
    const baseSettings = {
      eg: "2a",
      baseRate: 15.67,
      bzMonths: 0,
      bzAuto: false,
      bzPct: 0,
      region: "BE",
      weeklyHours: 35,
      overtimePct: 25,
      overtimeThresholdPct: 15,
      nightStart: "23:00",
      nightEnd: "06:00",
      nightPct: 25,
      sundayPct: 50,
      holidayPct: 100,
      eveAsHoliday: true,
      combine: "highest",
      surchargeBase: "base",
      overtimeBase: "base",
      baseHoursMode: "worked",
      tolerance: 1,
    };

    const v1 = { version: 1, settings: baseSettings, shifts: [], payslips: {} };
    const v2 = { schemaVersion: 2, settings: baseSettings, shifts: [], payslips: {}, labelMap: {} };
    const v3 = { schemaVersion: 3, settings: baseSettings, shifts: [], payslips: {}, labelMap: {} };

    for (const snap of [v1, v2, v3]) {
      const m = migrate(snap);
      expect(m.ok).toBe(true);
      const r = loadData(memoryKV({ [DATA_KEY]: JSON.stringify(snap) }));
      expect(r.ok).toBe(true);
      expect(r.data.schemaVersion).toBe(SCHEMA_VERSION);
      expect(r.data.settings.baseRate).toBe(15.67);
      expect(r.data.settings.followTariffByDate).toBe(false);
    }

    // Brand-new users with an Entgeltgruppe get followTariffByDate enabled
    const fresh = defaultSettings("2026-10-01");
    expect(fresh.eg).not.toBe("custom");
    expect(fresh.followTariffByDate).toBe(true);
  });

  it("produces identical results across Pay, payslip compare, year totals, month compare, Markdown, CSV and shift text", () => {
    const st = {
      ...defaultSettings("2026-10-01"),
      eg: "2a" as const,
      baseRate: 15.67,
      followTariffByDate: true,
      bzAuto: false,
      bzPct: 0,
      baseHoursMode: "worked" as const,
    };
    const shifts = [
      shift("m1", "2027-03-10", "08:00", "16:00"),
      shift("a1", "2027-04-10", "08:00", "16:00"),
    ];

    const march = calcMonth(shifts, "2027-03", st);
    const april = calcMonth(shifts, "2027-04", st);

    const cmp = compareWithPreviousMonth(shifts, {}, "2027-04", st);
    expect(cmp.gross).toBe(april.total);
    expect(cmp.previousGross).toBe(march.total);

    const ytd = yearToDateTotals(shifts, {}, "2027-04", st);
    expect(ytd.gross).toBe(cents(march.total + april.total));

    const slipRows = comparePayslip(april, { lines: { grundlohn: { hours: 8, rate: 16.22, amount: april.total } }, gesamtbrutto: april.total }, st);
    expect(slipRows.find((x) => x.key === "grundlohn")?.status).toBe("ok");
    expect(slipRows.find((x) => x.key === "gesamtbrutto")?.status).toBe("ok");

    const md = formatPaySummaryMarkdown(april, "de");
    expect(md).toContain("16,22");
    expect(md).toContain(april.total.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

    const csv = shiftsToCsv([shifts[1]!], st);
    expect(csv).toContain(`;16.22;${april.total.toFixed(2)};`);

    const txt = formatShiftText(shifts[1]!, st, "en");
    expect(txt).toContain(april.total.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  });

  it("shows a preview in Settings for migrated users and turns off followTariffByDate on manual baseRate edit", () => {
    const existing = emptyData();
    existing.settings.eg = "2a";
    existing.settings.baseRate = 15.67;
    existing.settings.followTariffByDate = false;
    existing.shifts = [shift("a1", "2027-04-10", "08:00", "16:00")];
    localStorage.setItem(DATA_KEY, JSON.stringify(existing));

    render(
      <I18nProvider initialLocale="en">
        <DataProvider>
          <HolidaySyncProvider>
            <SettingsPage />
          </HolidaySyncProvider>
        </DataProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("dated-tariff-preview")).toBeTruthy();
    const toggle = screen.getByLabelText("Follow tariff by date") as HTMLInputElement;
    expect(toggle.checked).toBe(false);

    fireEvent.click(toggle);
    expect(toggle.checked).toBe(true);
    expect(screen.queryByTestId("dated-tariff-preview")).toBeNull();

    // Manually entering a base rate disables followTariffByDate so the manual rate is never overwritten
    const baseInput = screen.getByLabelText("Base hourly rate (€)") as HTMLInputElement;
    fireEvent.change(baseInput, { target: { value: "17.50" } });
    expect(toggle.checked).toBe(false);
    expect(Number(baseInput.value)).toBe(17.5);
  });
});
