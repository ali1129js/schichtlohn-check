import { describe, expect, it } from "vitest";
import { baseRateForDate } from "@/lib/calc";
import { experienceOnDate } from "@/lib/experience";
import { defaultSettings, SCHEMA_VERSION } from "@/lib/model";
import { migrate } from "@/lib/storage";

function enabled(patch: Partial<ReturnType<typeof defaultSettings>> = {}) {
  return {
    ...defaultSettings("2026-12-30"),
    eg: "2a" as const,
    followTariffByDate: true,
    experienceEnabled: true,
    experienceRule: "standard" as const,
    employmentStart: "2025-01-15",
    assignmentStart: "2025-01-15",
    ...patch,
  };
}

describe("SL-35 Erfahrungszuschlag", () => {
  it("pays nothing before 9 assignment months, 1.5 % after 9, and 3 % after 12", () => {
    // Assignment starts 15.01.2026. Employment started earlier, so the 12-month employment clock is already met.
    const st = enabled({ employmentStart: "2024-01-15", assignmentStart: "2026-01-15" });
    expect(baseRateForDate(st, "2026-10-14")).toBe(15.67); // day before 9 assignment months
    expect(baseRateForDate(st, "2026-10-15")).toBe(15.91); // 1.5 %
    expect(baseRateForDate(st, "2027-01-14")).toBe(15.91); // day before 12 assignment months
    expect(baseRateForDate(st, "2027-01-15")).toBe(16.14); // 3 %
  });

  it("uses the published 2026 and April 2027 resulting rates", () => {
    const st = enabled({ employmentStart: "2024-01-01", assignmentStart: "2025-01-01" });
    // on 2026-09-01: assignment 20 months, employment more than 12
    expect(baseRateForDate(st, "2026-09-01")).toBe(16.14); // 3 %
    expect(baseRateForDate(st, "2027-04-01")).toBe(16.71); // April 2027, 3 %
    const nine = enabled({ employmentStart: "2025-01-01", assignmentStart: "2026-01-01" });
    expect(baseRateForDate(nine, "2026-10-01")).toBe(15.91); // 1.5 % from Sep 2026 table
    expect(baseRateForDate(nine, "2027-01-01")).toBe(16.14); // 12 assignment months
  });

  it("does not pay the standard supplement when employment is shorter than 12 months", () => {
    const st = enabled({ employmentStart: "2026-06-01", assignmentStart: "2025-01-01" });
    expect(baseRateForDate(st, "2026-12-01")).toBe(15.67);
    expect(experienceOnDate(st, "2026-12-01", 15.67).employmentMonths).toBeLessThan(12);
  });

  it("applies the transitional allowance only when employment is 14 months and assignment is 9 months", () => {
    const st = enabled({
      experienceRule: "transitional",
      employmentStart: "2025-01-01",
      assignmentStart: "2025-06-01",
      eg: "2a",
    });
    // 2026-03-01: employment 14 months, assignment 9 months
    expect(baseRateForDate(st, "2026-03-01")).toBe(15.49);
    const shortEmp = enabled({
      experienceRule: "transitional",
      employmentStart: "2025-06-01",
      assignmentStart: "2025-01-01",
    });
    // employment under 14 months
    expect(baseRateForDate(shortEmp, "2026-03-01")).toBe(15.29);
    const eg5 = enabled({
      experienceRule: "transitional",
      eg: "5",
      employmentStart: "2024-01-01",
      assignmentStart: "2024-01-01",
    });
    expect(baseRateForDate(eg5, "2026-09-01")).toBe(20.62);
  });

  it("switches a transitional user to the standard rule from 01.07.2027", () => {
    const st = enabled({
      experienceRule: "transitional",
      employmentStart: "2024-01-01",
      assignmentStart: "2024-01-01",
    });
    expect(baseRateForDate(st, "2027-06-30")).toBe(16.42); // transitional allowance on April 2027 table
    expect(baseRateForDate(st, "2027-07-01")).toBe(16.71); // standard 3 %
    expect(experienceOnDate(st, "2027-07-01", 16.22).switchedToStandard).toBe(true);
  });

  it("keeps migrated users disabled so the hourly rate does not change", () => {
    const old = {
      schemaVersion: 5,
      settings: { ...defaultSettings("2026-12-30"), eg: "2a", baseRate: 15.67, followTariffByDate: true },
      shifts: [],
      payslips: {},
      labelMap: {},
    };
    const m = migrate(old);
    expect(m.ok).toBe(true);
    if (!m.ok) return;
    const data = m.data as { schemaVersion: number; settings: { experienceEnabled: boolean; baseRate: number } };
    expect(data.schemaVersion).toBe(SCHEMA_VERSION);
    expect(data.settings.experienceEnabled).toBe(false);
    expect(baseRateForDate({ ...defaultSettings(), ...data.settings, eg: "2a" }, "2026-12-30")).toBe(15.67);
  });

  it("stays off by default", () => {
    const st = { ...defaultSettings("2026-12-30"), eg: "2a" as const, followTariffByDate: true, employmentStart: "2020-01-01", assignmentStart: "2020-01-01" };
    expect(st.experienceEnabled).toBe(false);
    expect(baseRateForDate(st, "2026-12-30")).toBe(15.67);
  });
});
