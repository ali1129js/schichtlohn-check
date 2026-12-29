// @vitest-environment jsdom
import { SCHEMA_VERSION } from "@/lib/model";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { I18nProvider } from "@/i18n";
import { calcMonth, cents } from "@/lib/calc";
import { compareWithPreviousMonth } from "@/lib/monthCompare";
import { eur, num2 } from "@/lib/format";
import { DATA_KEY } from "@/lib/storage";
import type { AppData } from "@/lib/model";
import { PayPage } from "@/pages/PayPage";
import { DataProvider } from "@/state/DataContext";
import { settings, shift } from "./helpers";

const st = settings({ region: "BE" });
const shifts = [
  shift("2025-12-20", "06:00", "14:00"),
  shift("2025-12-21", "06:00", "14:00"),
  shift("2026-01-10", "06:00", "14:00"),
  shift("2026-02-14", "22:00", "06:00", [{ start: "02:00", minutes: 30 }]),
  shift("2026-02-15", "06:00", "14:00"),
  shift("2026-03-08", "06:00", "14:00"), // Sunday
];

describe("monthCompare (SL-21)", () => {
  it("compares January with December of the previous year", () => {
    const c = compareWithPreviousMonth(shifts, {}, "2026-01", st);
    expect(c.previousMonth).toBe("2025-12");
    const jan = calcMonth(shifts, "2026-01", st);
    const dec = calcMonth(shifts, "2025-12", st);
    expect(c.hours).toBeCloseTo(jan.hours.worked / 60, 2);
    expect(c.previousHours).toBeCloseTo(dec.hours.worked / 60, 2);
    expect(c.hoursDiff).toBeCloseTo(
      (jan.hours.worked - dec.hours.worked) / 60,
      2,
    );
    expect(c.hoursDiff).toBeLessThan(0);
    expect(c.gross).toBe(cents(jan.total));
    expect(c.previousGross).toBe(cents(dec.total));
    expect(c.grossDiff).toBe(cents(cents(jan.total) - cents(dec.total)));
  });

  it("compares a month inside the year with the month before", () => {
    const c = compareWithPreviousMonth(shifts, {}, "2026-03", st);
    expect(c.previousMonth).toBe("2026-02");
    expect(c.hoursDiff).toBeCloseTo(c.hours - c.previousHours, 2);
    expect(c.grossDiff).toBe(cents(c.gross - c.previousGross));
  });

  it("uses each month's payslip Tarifurlaub hours like PayPage does", () => {
    const payslips = {
      "2025-12": { lines: { tarifurlaub: { hours: 40 } } },
    } as unknown as Record<string, AppData["payslips"][string]>;
    const c = compareWithPreviousMonth(shifts, payslips, "2026-01", st);
    expect(c.previousGross).toBe(
      cents(calcMonth(shifts, "2025-12", st, 40, 0).total),
    );
  });
});

describe("PayPage compared-with-previous-month line (SL-21)", () => {
  afterEach(() => {
    localStorage.clear();
  });

  function seed() {
    const data: AppData = {
      schemaVersion: SCHEMA_VERSION,
      labelMap: {},
      settings: st,
      shifts,
      payslips: {},
    };
    localStorage.setItem(DATA_KEY, JSON.stringify(data));
  }

  function show(month: string, locale: "en" | "de") {
    seed();
    render(
      <I18nProvider initialLocale={locale}>
        <DataProvider>
          <PayPage month={month} onMonth={() => {}} />
        </DataProvider>
      </I18nProvider>,
    );
    return compareWithPreviousMonth(shifts, {}, month, st);
  }

  it("shows the English line naming December when January is open", () => {
    const c = show("2026-01", "en");
    const line = screen.getByTestId("month-compare");
    expect(line.textContent).toContain("Compared with previous month:");
    expect(line.textContent).toContain("December 2025");
    expect(line.textContent).toContain(
      "previous month " + num2(c.previousHours),
    );
    expect(line.textContent).toContain("\u2212" + num2(Math.abs(c.hoursDiff)));
  });

  it("shows the German line with the previous month's gross pay", () => {
    const c = show("2026-02", "de");
    const line = screen.getByTestId("month-compare");
    expect(line.textContent).toContain("Vergleich mit dem Vormonat:");
    expect(line.textContent).toContain("Januar 2026");
    expect(line.textContent).toContain(eur(c.previousGross));
    expect(line.textContent).toContain("+" + num2(c.hoursDiff));
  });
});
