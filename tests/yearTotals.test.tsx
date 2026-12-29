// @vitest-environment jsdom
import { SCHEMA_VERSION } from "@/lib/model";
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { I18nProvider } from "@/i18n";
import { calcMonth, cents } from "@/lib/calc";
import { monthsToDate, yearToDateTotals } from "@/lib/yearTotals";
import { DATA_KEY } from "@/lib/storage";
import type { AppData } from "@/lib/model";
import { PayPage } from "@/pages/PayPage";
import { DataProvider } from "@/state/DataContext";
import { settings, shift } from "./helpers";

const st = settings({ region: "BE" });
const shifts = [
  shift("2026-01-10", "06:00", "14:00"),
  shift("2026-02-14", "22:00", "06:00", [{ start: "02:00", minutes: 30 }]),
  shift("2026-03-08", "06:00", "14:00"), // Sunday
  shift("2026-04-02", "06:00", "14:00"),
  shift("2025-12-20", "06:00", "14:00"), // previous year, never counted
];

describe("yearTotals (SL-20)", () => {
  it("lists January through the active month", () => {
    expect(monthsToDate("2026-03")).toEqual(["2026-01", "2026-02", "2026-03"]);
    expect(monthsToDate("2026-01")).toEqual(["2026-01"]);
  });

  it("sums hours, gross and allowances from January to the active month via calcMonth", () => {
    const ytd = yearToDateTotals(shifts, {}, "2026-03", st);
    const months = ["2026-01", "2026-02", "2026-03"].map((m) => calcMonth(shifts, m, st));
    const surcharge = (r: ReturnType<typeof calcMonth>) =>
      r.components.filter((c) => ["night", "sunday", "holiday"].includes(c.key)).reduce((a, c) => a + c.amount, 0);

    expect(ytd.from).toBe("2026-01");
    expect(ytd.to).toBe("2026-03");
    expect(ytd.rows.map((r) => r.month)).toEqual(["2026-01", "2026-02", "2026-03"]);
    expect(ytd.monthsWorked).toBe(3);
    expect(ytd.hours).toBeCloseTo(months.reduce((a, r) => a + r.hours.worked / 60, 0), 2);
    expect(ytd.gross).toBe(cents(months.reduce((a, r) => a + r.total, 0)));
    expect(ytd.allowances).toBe(cents(months.reduce((a, r) => a + surcharge(r), 0)));
    expect(ytd.allowances).toBeGreaterThan(0);
  });

  it("stops at the active month and ignores later months", () => {
    const feb = yearToDateTotals(shifts, {}, "2026-02", st);
    expect(feb.rows).toHaveLength(2);
    expect(feb.hours).toBeCloseTo(
      (calcMonth(shifts, "2026-01", st).hours.worked + calcMonth(shifts, "2026-02", st).hours.worked) / 60,
      2,
    );
  });

  it("uses the payslip Tarifurlaub hours of each month like PayPage does", () => {
    const payslips = { "2026-02": { lines: { tarifurlaub: { hours: 40 } } } };
    const withVacation = yearToDateTotals(shifts, payslips, "2026-02", st);
    const expected = cents(calcMonth(shifts, "2026-01", st).total + calcMonth(shifts, "2026-02", st, 40, 0).total);
    expect(withVacation.gross).toBe(expected);
  });
});

describe("PayPage year-to-date strip (SL-20)", () => {
  afterEach(() => {
    localStorage.clear();
  });

  function seed() {
    const data: AppData = { schemaVersion: SCHEMA_VERSION, labelMap: {}, settings: st, shifts, payslips: {} };
    localStorage.setItem(DATA_KEY, JSON.stringify(data));
  }

  it("shows the strip with English labels", () => {
    seed();
    render(
      <I18nProvider initialLocale="en">
        <DataProvider>
          <PayPage month="2026-03" onMonth={() => {}} />
        </DataProvider>
      </I18nProvider>,
    );
    const ytd = yearToDateTotals(shifts, {}, "2026-03", st);
    expect(screen.getByRole("heading", { name: "Year to date 2026" })).toBeTruthy();
    expect(screen.getByTestId("ytd-strip").textContent).toContain("2026-01 to 2026-03, 3 months with shifts");
    expect(screen.getByTestId("ytd-hours").textContent).toBe(
      ytd.hours.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    );
    expect(within(screen.getByTestId("ytd-strip")).getByText("Allowances (night, Sunday, holiday)")).toBeTruthy();
  });

  it("shows the strip with German labels", () => {
    seed();
    render(
      <I18nProvider initialLocale="de">
        <DataProvider>
          <PayPage month="2026-02" onMonth={() => {}} />
        </DataProvider>
      </I18nProvider>,
    );
    expect(screen.getByRole("heading", { name: "Seit Jahresbeginn 2026" })).toBeTruthy();
    expect(within(screen.getByTestId("ytd-strip")).getByText("Zuschläge (Nacht, Sonntag, Feiertag)")).toBeTruthy();
  });
});
