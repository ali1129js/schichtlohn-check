// @vitest-environment jsdom
import { SCHEMA_VERSION } from "@/lib/model";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n";
import { calcMonth } from "@/lib/calc";
import { comparePayslip } from "@/lib/compare";
import { DATA_KEY } from "@/lib/storage";
import type { AppData, Payslip } from "@/lib/model";
import { DataPage } from "@/pages/DataPage";
import { PayPage } from "@/pages/PayPage";
import {
  BZ_CHEMIE_RULE,
  BZ_CHEMIE_STEPS,
  ETV_FIRST_TERMINATION,
  ETV_RULE,
  ETV_TABLES,
  IGBCE_CHEMIE_RULE,
  S3B_RULES,
  etvRate,
  etvTableForMonth,
  isAfterEtvTermination,
} from "@/rules/defaults";
import { DataProvider } from "@/state/DataContext";
import type { HolidaySyncState } from "@/state/HolidaySync";
import { settings, shift } from "./helpers";

vi.mock("@/state/HolidaySync", () => ({
  useHolidaySync: (): HolidaySyncState => ({ status: "off", note: null, diffs: [], lastFetched: null, refetch: () => {} }),
}));

function seed() {
  const data: AppData = { schemaVersion: SCHEMA_VERSION, labelMap: {}, settings: settings({ region: "BE" }), shifts: [], payslips: {} };
  localStorage.setItem(DATA_KEY, JSON.stringify(data));
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("SL-32: 2027 pay data checked against public sources", () => {
  it("has every ETV rate of the three DGB tables", () => {
    const expected: Record<string, Record<string, number>> = {
      "2026-01-01": { "1": 14.96, "2a": 15.29, "2b": 15.69, "3": 16.69, "4": 17.65, "5": 19.78, "6": 21.97, "7": 25.56, "8": 27.36, "9": 28.7 },
      "2026-09-01": { "1": 15.33, "2a": 15.67, "2b": 16.08, "3": 17.11, "4": 18.09, "5": 20.27, "6": 22.52, "7": 26.2, "8": 28.04, "9": 29.42 },
      "2027-04-01": { "1": 15.87, "2a": 16.22, "2b": 16.64, "3": 17.71, "4": 18.72, "5": 20.98, "6": 23.31, "7": 27.12, "8": 29.02, "9": 30.45 },
    };
    expect(ETV_TABLES.map((t) => t.validFrom)).toEqual(Object.keys(expected));
    for (const t of ETV_TABLES) expect(t.rates).toEqual(expected[t.validFrom]);
    for (const eg of ["1", "2a", "2b", "3", "4", "5", "6", "7", "8", "9"] as const) {
      expect(etvRate(eg, "2027-03-31")).toBe(expected["2026-09-01"]![eg]);
      expect(etvRate(eg, "2027-04-01")).toBe(expected["2027-04-01"]![eg]);
      expect(etvRate(eg, "2027-12-31")).toBe(expected["2027-04-01"]![eg]);
    }
  });

  it("cites the DGB PDF for the ETV, including the April 2027 table", () => {
    expect(ETV_RULE.verified).toBe(true);
    expect(ETV_RULE.sourceUrl).toBe("https://www.dgb.de/fileadmin/download_center/Uploads/2025-09-12_Entgelttarifvertrag_DGB-GVP_ab_01012026.pdf");
    expect(ETV_RULE.note ?? "").not.toMatch(/personaldienstleister/);
    expect(ETV_RULE.asOf).toBe("2026-12-29");
  });

  it("marks the Branchenzuschlag Chemie verified with the IGBCE step table", () => {
    expect(BZ_CHEMIE_RULE.verified).toBe(true);
    expect(BZ_CHEMIE_RULE.sourceUrl).toBe("https://igbce.de/igbce/leiharbeit");
    expect(BZ_CHEMIE_STEPS.map((s) => [s.fromMonths, s.pct["EG1-2b"], s.pct["EG3-5"], s.pct["EG6-9"]])).toEqual([
      [0, 15, 10, 4],
      [3, 20, 14, 6],
      [5, 30, 21, 8],
      [7, 45, 31, 16],
      [9, 53, 35, 20],
      [15, 67, 45, 24],
    ]);
  });

  it("keeps the IGBCE Berlin West amounts unconfirmed, with a working source link", () => {
    expect(IGBCE_CHEMIE_RULE.verified).toBe(false);
    expect(IGBCE_CHEMIE_RULE.sourceUrl).toMatch(/^https:\/\//);
  });

  it("requires a public https source URL for every verified table", () => {
    for (const rule of [ETV_RULE, BZ_CHEMIE_RULE, IGBCE_CHEMIE_RULE, ...S3B_RULES]) {
      if (rule.verified) expect(rule.sourceUrl).toMatch(/^https:\/\//);
    }
    for (const rule of S3B_RULES) expect(rule.sourceUrl).toMatch(/^https:\/\//);
  });

  it("stores the first possible termination date of the ETV", () => {
    expect(ETV_FIRST_TERMINATION).toBe("2027-09-30");
    expect(isAfterEtvTermination("2027-09")).toBe(false);
    expect(isAfterEtvTermination("2027-10")).toBe(true);
    expect(isAfterEtvTermination("2028-01")).toBe(true);
  });

  it("names the tariff change relevant to the selected month in the comparison hint", () => {
    expect(etvTableForMonth("2026-03")).toEqual({ validFrom: "2026-01-01", isIncrease: false });
    expect(etvTableForMonth("2026-10")).toEqual({ validFrom: "2026-09-01", isIncrease: true });
    expect(etvTableForMonth("2027-04")).toEqual({ validFrom: "2027-04-01", isIncrease: true });
    const st = settings({ baseRate: 14.5, tolerance: 1 });
    const hintFor = (month: string) => {
      const r = calcMonth([shift(`${month}-10`, "06:00", "14:00")], month, st);
      const p: Payslip = { lines: { grundlohn: { amount: 1 } } };
      return comparePayslip(r, p, st).find((x) => x.key === "grundlohn")!.hints.join(" ");
    };
    expect(hintFor("2026-03")).toContain("the tariff table valid from 01.01.2026");
    expect(hintFor("2026-10")).toContain("the tariff increase on 01.09.2026");
    expect(hintFor("2027-02")).toContain("the tariff increase on 01.09.2026");
    expect(hintFor("2027-05")).toContain("the tariff increase on 01.04.2027");
    expect(hintFor("2027-05")).not.toContain("01.09.2026");
  });

  it("shows the last-known-rate notice on the Pay and Data pages from October 2027 only", () => {
    seed();
    const pay = (month: string) =>
      render(
        <I18nProvider initialLocale="en">
          <DataProvider>
            <PayPage month={month} onMonth={() => {}} />
          </DataProvider>
        </I18nProvider>,
      );
    pay("2027-09");
    expect(screen.queryByTestId("etv-last-known")).toBeNull();
    cleanup();
    pay("2027-10");
    expect(screen.getByTestId("etv-last-known").textContent).toContain("last known tariff rate");
    expect(screen.getByTestId("etv-last-known").textContent).toContain("30.09.2027");
    cleanup();

    const data = (month: string) =>
      render(
        <I18nProvider initialLocale="de">
          <DataProvider>
            <DataPage month={month} />
          </DataProvider>
        </I18nProvider>,
      );
    data("2027-09");
    expect(screen.queryByTestId("etv-last-known")).toBeNull();
    cleanup();
    data("2027-10");
    expect(screen.getByTestId("etv-last-known").textContent).toContain("letzte bekannte Tarifsatz");
  });

  it("shows a source link for every table on the Data page and the unconfirmed badge for Berlin West", () => {
    seed();
    render(
      <I18nProvider initialLocale="en">
        <DataProvider>
          <DataPage month="2027-01" />
        </DataProvider>
      </I18nProvider>,
    );
    const section = screen.getByRole("region", { name: /IGBCE Chemie Berlin West pay table/i });
    expect(within(section).getByText("unconfirmed")).toBeTruthy();
    const link = within(section).getByRole("link", { name: "source" });
    expect(link.getAttribute("href")).toMatch(/^https:\/\//);
    const items = screen.getAllByRole("listitem").filter((li) => li.querySelector(".rule-badges"));
    expect(items.length).toBeGreaterThan(5);
    for (const li of items) {
      const a = li.querySelector("a");
      expect(a?.getAttribute("href")).toMatch(/^https:\/\//);
    }
  });
});
