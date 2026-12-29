// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { I18nProvider } from "@/i18n";
import { addCalendarMonths, applyBzCap, bzPercentOnDate, completedMonthsOn, nextBzStepOn } from "@/lib/assignment";
import { calcMonth, cents } from "@/lib/calc";
import { defaultSettings, emptyData, SCHEMA_VERSION, type Shift } from "@/lib/model";
import { DATA_KEY, loadData, memoryKV } from "@/lib/storage";
import { PayPage } from "@/pages/PayPage";
import { DataProvider } from "@/state/DataContext";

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

describe("SL-34 assignment-dated Branchenzuschlag", () => {
  it("advances through every TV BZ Chemie step (0, 3, 5, 7, 9, 15 months)", () => {
    const start = "2026-01-10";
    expect(bzPercentOnDate("2a", start, [], "2026-01-10")).toEqual({ months: 0, pct: 15 });
    expect(bzPercentOnDate("2a", start, [], "2026-04-09")).toEqual({ months: 2, pct: 15 });
    expect(bzPercentOnDate("2a", start, [], "2026-04-10")).toEqual({ months: 3, pct: 20 });
    expect(bzPercentOnDate("2a", start, [], "2026-06-10")).toEqual({ months: 5, pct: 30 });
    expect(bzPercentOnDate("2a", start, [], "2026-08-10")).toEqual({ months: 7, pct: 45 });
    expect(bzPercentOnDate("2a", start, [], "2026-10-10")).toEqual({ months: 9, pct: 53 });
    expect(bzPercentOnDate("2a", start, [], "2027-04-10")).toEqual({ months: 15, pct: 67 });

    // Next step helper
    expect(nextBzStepOn("2a", start, [], "2026-03-31")).toEqual({ fromMonths: 3, pct: 20, date: "2026-04-10" });
    expect(nextBzStepOn("2a", start, [], "2027-04-30")).toBeNull();
  });

  it("handles month-end start dates cleanly per BGB § 188 (2)-(3)", () => {
    // Starting 31.01.2026: Feb has 28 days, so 1st month ends 28.02 -> 1 completed month on 01.03.2026
    expect(addCalendarMonths("2026-01-31", 1)).toBe("2026-03-01");
    expect(completedMonthsOn("2026-01-31", [], "2026-02-28")).toBe(0);
    expect(completedMonthsOn("2026-01-31", [], "2026-03-01")).toBe(1);
    // 3rd month ends 30.04.2026 -> 3 completed months on 01.05.2026
    expect(addCalendarMonths("2026-01-31", 3)).toBe("2026-05-01");
    expect(completedMonthsOn("2026-01-31", [], "2026-04-30")).toBe(2);
    expect(completedMonthsOn("2026-01-31", [], "2026-05-01")).toBe(3);

    // Starting 30.01.2026: 3 months reaches 30.04.2026 directly
    expect(addCalendarMonths("2026-01-30", 3)).toBe("2026-04-30");
  });

  it("excludes interruptions up to 3 months and restarts after interruptions longer than 3 months", () => {
    const start = "2026-01-15";
    // Short interruption: 10 days (01.02 - 10.02) shifts 3-month step from 15.04 to 25.04
    const shortInt = [{ from: "2026-02-01", to: "2026-02-10" }];
    expect(completedMonthsOn(start, shortInt, "2026-04-24")).toBe(2);
    expect(completedMonthsOn(start, shortInt, "2026-04-25")).toBe(3);

    // Long interruption: > 3 months (01.03 - 15.06) restarts on 16.06.2026
    const longInt = [{ from: "2026-03-01", to: "2026-06-15" }];
    expect(completedMonthsOn(start, longInt, "2026-07-01")).toBe(0);
    expect(completedMonthsOn(start, longInt, "2026-09-15")).toBe(2);
    expect(completedMonthsOn(start, longInt, "2026-09-16")).toBe(3);
  });

  it("shows separate Branchenzuschlag lines on a mid-month step change and uses daily rates for surcharges", () => {
    const st = {
      ...defaultSettings("2026-10-01"),
      eg: "2a" as const,
      baseRate: 15.67,
      followTariffByDate: false,
      bzByAssignmentDate: true,
      assignmentStart: "2026-01-15",
      assignmentInterruptions: [],
      surchargeBase: "base+bz" as const,
      surchargeRounding: "rate" as const,
      baseHoursMode: "worked" as const,
      sundayPct: 50,
    };
    // 2026-04-12 is Sunday (before 15.04 -> 15 % BZ)
    // 2026-04-19 is Sunday (after 15.04 -> 20 % BZ)
    const shifts = [
      shift("s1", "2026-04-12", "08:00", "16:00", "F"),
      shift("s2", "2026-04-19", "08:00", "16:00", "F"),
    ];
    const r = calcMonth(shifts, "2026-04", st);
    const bzLines = r.components.filter((c) => c.key === "branchenzuschlag");
    expect(bzLines).toHaveLength(2);
    expect(bzLines[0]?.rate).toBe(cents(15.67 * 0.15));
    expect(bzLines[0]?.hours).toBe(8);
    expect(bzLines[1]?.rate).toBe(cents(15.67 * 0.2));
    expect(bzLines[1]?.hours).toBe(8);

    // Sunday surcharge also uses each day's rate (base + that day's BZ)
    const sunLines = r.components.filter((c) => c.key === "sunday");
    expect(sunLines).toHaveLength(2);
    expect(sunLines[0]?.rate).toBe(cents((15.67 + cents(15.67 * 0.15)) * 0.5));
    expect(sunLines[1]?.rate).toBe(cents((15.67 + cents(15.67 * 0.2)) * 0.5));

    // Contract-hours mode splits calendar days across the mid-month change
    const rContract = calcMonth([], "2026-04", { ...st, baseHoursMode: "contract" });
    const bzContract = rContract.components.filter((c) => c.key === "branchenzuschlag");
    expect(bzContract).toHaveLength(2);
    expect(cents(bzContract[0]!.hours + bzContract[1]!.hours)).toBe(rContract.contractHours);
  });

  it("caps Branchenzuschlag at 90 % before 15 months and 100 % from 15 months (§ 2 (5) TV BZ Chemie)", () => {
    // Comparable customer pay = 24.00 €/h, base = 15.67 €/h
    // At 9 months (53 %): uncapped BZ = 8.31 -> base+BZ = 23.98.
    // Before 15 months: cap is 90 % of 24.00 = 21.60 -> max BZ = 5.93 (capped!).
    const before15 = applyBzCap(15.67, 8.31, 24.0, 9);
    expect(before15.capped).toBe(true);
    expect(before15.capTotalHourly).toBe(21.6);
    expect(before15.bz).toBe(5.93);
    expect(before15.uncappedBz).toBe(8.31);

    // At 15 months (67 %): uncapped BZ = 10.50 -> base+BZ = 26.17.
    // From 15 months: cap is 100 % of 24.00 = 24.00 -> max BZ = 8.33 (capped, no 10 % discount!).
    const from15 = applyBzCap(15.67, 10.5, 24.0, 15);
    expect(from15.capped).toBe(true);
    expect(from15.capTotalHourly).toBe(24.0);
    expect(from15.bz).toBe(8.33);
    expect(from15.discountPct).toBe(0);
  });

  it("keeps manual percentage and euro modes working when bzByAssignmentDate is off", () => {
    const pctSt = {
      ...defaultSettings("2026-10-01"),
      eg: "2a" as const,
      baseRate: 15.67,
      followTariffByDate: false,
      bzByAssignmentDate: false,
      bzMode: "pct" as const,
      bzPct: 30,
      baseHoursMode: "worked" as const,
    };
    const eurSt = {
      ...pctSt,
      bzMode: "eur" as const,
      bzEur: 4.5,
    };
    const s = [shift("s1", "2026-04-10", "08:00", "16:00")];
    expect(calcMonth(s, "2026-04", pctSt).bzRate).toBe(cents(15.67 * 0.3));
    expect(calcMonth(s, "2026-04", eurSt).bzRate).toBe(4.5);
  });

  it("migrates schema 4 to 5 keeping manual BZ behaviour", () => {
    const v4 = {
      schemaVersion: 4,
      settings: {
        eg: "2a",
        baseRate: 15.67,
        followTariffByDate: false,
        bzMonths: 9,
        bzAuto: true,
        bzPct: 53,
        bzMode: "pct",
        bzEur: 0,
        bzHours: "paid",
        azkPayoutBase: "base",
        surchargeRounding: "rate",
        weeklyHours: 35,
        region: "BE",
        localHolidays: [],
        holidayFetch: false,
        holidaySource: "builtin",
        nightStart: "23:00",
        nightEnd: "06:00",
        nightPct: 25,
        sundayPct: 50,
        holidayPct: 100,
        eveAsHoliday: true,
        ocrVlm: false,
        overtimePct: 25,
        overtimeThresholdPct: 15,
        combine: "sum",
        surchargeBase: "base+bz",
        overtimeBase: "base",
        baseHoursMode: "worked",
        tolerance: 1,
      },
      shifts: [],
      payslips: {},
      labelMap: {},
    };
    const res = loadData(memoryKV({ [DATA_KEY]: JSON.stringify(v4) }));
    expect(res.ok).toBe(true);
    expect(res.data.schemaVersion).toBe(SCHEMA_VERSION);
    expect(res.data.settings.bzByAssignmentDate).toBe(false);
    expect(res.data.settings.bzCapEnabled).toBe(false);
    expect(res.data.settings.bzMonths).toBe(9);
    expect(res.data.settings.bzPct).toBe(53);
  });

  it("shows next step date and cap notice on PayPage", () => {
    const d = emptyData();
    d.settings.eg = "2a";
    d.settings.baseRate = 15.67;
    d.settings.followTariffByDate = false;
    d.settings.bzByAssignmentDate = true;
    d.settings.assignmentStart = "2026-01-15";
    d.settings.bzCapEnabled = true;
    d.settings.comparableHourlyPay = 19.0;
    d.shifts = [shift("s1", "2026-04-20", "08:00", "16:00")];
    localStorage.setItem(DATA_KEY, JSON.stringify(d));

    render(
      <I18nProvider initialLocale="en">
        <DataProvider>
          <PayPage month="2026-04" onMonth={() => {}} />
        </DataProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("bz-next-step").textContent).toContain("30,00 %");
    expect(screen.getByTestId("bz-next-step").textContent).toContain("15.06.2026");
    expect(screen.getByTestId("bz-cap-info").textContent).toContain("uncapped");
    expect(screen.getByTestId("bz-cap-info").textContent).toContain("capped");
  });
});
