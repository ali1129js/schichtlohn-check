// @vitest-environment jsdom
import { SCHEMA_VERSION } from "@/lib/model";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataPage } from "@/pages/DataPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { DATA_KEY, loadData, memoryKV } from "@/lib/storage";
import type { AppData, Settings } from "@/lib/model";
import {
  ALL_RULES,
  IGBCE_CHEMIE_GROUPS,
  IGBCE_CHEMIE_RULE,
  IGBCE_CHEMIE_TABLES,
  igbceChemieRate,
  igbceChemieTable,
} from "@/rules/defaults";
import { I18nProvider } from "@/i18n";
import { DataProvider } from "@/state/DataContext";
import type { HolidaySyncState } from "@/state/HolidaySync";
import { settings } from "./helpers";

vi.mock("@/state/HolidaySync", () => ({
  useHolidaySync: (): HolidaySyncState => ({ status: "off", note: null, diffs: [], lastFetched: null, refetch: () => {} }),
}));

function setupStorage(over: Partial<Settings> = {}) {
  const data: AppData = {
    schemaVersion: SCHEMA_VERSION,
    labelMap: {},
    settings: settings({ region: "BE", ...over }),
    shifts: [],
    payslips: {},
  };
  const kv = memoryKV({ [DATA_KEY]: JSON.stringify(data) });
  Object.assign(globalThis, { localStorage: { ...kv, removeItem: (k: string) => delete kv.data[k] } });
  return kv;
}

describe("IGBCE Chemie Berlin West 2027 pay table", () => {
  afterEach(() => {
    cleanup();
  });

  it("validates tariffs.json metadata and all 13 Entgeltgruppen", () => {
    expect(IGBCE_CHEMIE_RULE.verified).toBe(false); // SL-32: amounts not found in a public IGBCE publication
    expect(IGBCE_CHEMIE_RULE.kind).toBe("exact");
    expect(IGBCE_CHEMIE_RULE.asOf).toBe("2026-12-29");
    expect(ALL_RULES).toContain(IGBCE_CHEMIE_RULE);

    expect(IGBCE_CHEMIE_TABLES).toHaveLength(1);
    const t = igbceChemieTable("2027-01-01");
    expect(t.validFrom).toBe("2027-01-01");
    expect(t.validTo).toBeNull();
    expect(t.increasePct).toBe(2.1);
    expect(Object.keys(t.groups)).toEqual([...IGBCE_CHEMIE_GROUPS]);
    expect(igbceChemieTable("2026-12-18").validFrom).toBe("2027-01-01");
  });

  it("spot-checks exact values and Tätigkeitsjahre step lookups", () => {
    expect(igbceChemieRate("1", 0, "2027-01-01")).toEqual({ fromYears: 0, monthly: 3159, hourly: 19.36 });
    expect(igbceChemieRate("4", 5, "2027-01-01")).toEqual({ fromYears: 0, monthly: 3475, hourly: 21.3 });

    // EG 5: 0, 3, 6 years
    expect(igbceChemieRate("5", 0, "2027-01-01")).toEqual({ fromYears: 0, monthly: 3538, hourly: 21.69 });
    expect(igbceChemieRate("5", 2, "2027-01-01")).toEqual({ fromYears: 0, monthly: 3538, hourly: 21.69 });
    expect(igbceChemieRate("5", 3, "2027-01-01")).toEqual({ fromYears: 3, monthly: 3626, hourly: 22.23 });
    expect(igbceChemieRate("5", 6, "2027-01-01")).toEqual({ fromYears: 6, monthly: 3715, hourly: 22.77 });

    // EG 6 & EG 8: 0, 2, 4, 6 years
    expect(igbceChemieRate("6", 0, "2027-01-01")).toEqual({ fromYears: 0, monthly: 3664, hourly: 22.46 });
    expect(igbceChemieRate("6", 2, "2027-01-01")).toEqual({ fromYears: 2, monthly: 3884, hourly: 23.81 });
    expect(igbceChemieRate("6", 4, "2027-01-01")).toEqual({ fromYears: 4, monthly: 4067, hourly: 24.93 });
    expect(igbceChemieRate("6", 6, "2027-01-01")).toEqual({ fromYears: 6, monthly: 4250, hourly: 26.05 });
    expect(igbceChemieRate("8", 6, "2027-01-01")).toEqual({ fromYears: 6, monthly: 4700, hourly: 28.81 });

    // EG 9, 12, 13: monthly only (no hourly field)
    expect(igbceChemieRate("9", 0, "2027-01-01")).toEqual({ fromYears: 0, monthly: 3740 });
    expect(igbceChemieRate("9", 4, "2027-01-01")).toEqual({ fromYears: 4, monthly: 4498 });
    expect(igbceChemieRate("12", 6, "2027-01-01")).toEqual({ fromYears: 6, monthly: 6476 });
    expect(igbceChemieRate("13", 10, "2027-01-01")).toEqual({ fromYears: 0, monthly: 6950 });
  });

  it("Settings picker applies hourly rates for EG 1-8 and handles EG 9-13 monthly-only cleanly", async () => {
    const user = userEvent.setup();
    const kv = setupStorage({ eg: "1", baseRate: 15.33 });

    render(
      <I18nProvider initialLocale="en"><DataProvider>
        <SettingsPage />
      </DataProvider></I18nProvider>,
    );

    const egSelect = screen.getByLabelText("Entgeltgruppe (IGBCE)") as HTMLSelectElement;
    const stepSelect = screen.getByLabelText("Tätigkeitsjahre") as HTMLSelectElement;

    // Default EG 1 is flat -> step select disabled
    expect(egSelect.value).toBe("1");
    expect(stepSelect.disabled).toBe(true);

    // Pick EG 6, nach 2 Jahren -> 23,81 €/h
    await user.selectOptions(egSelect, "6");
    expect(stepSelect.disabled).toBe(false);
    await user.selectOptions(stepSelect, "2");
    await user.click(screen.getByRole("button", { name: /Use 23,81 €\/h as base rate/i }));

    const baseInput = screen.getByLabelText("Base hourly rate (€)") as HTMLInputElement;
    const dgbEgSelect = screen.getByLabelText("Entgeltgruppe (EG)") as HTMLSelectElement;
    expect(baseInput.value).toBe("23.81");
    expect(dgbEgSelect.value).toBe("custom");

    // Saved data in storage is updated and valid
    const reloaded = loadData(kv);
    expect(reloaded.ok).toBe(true);
    expect(reloaded.data.settings.baseRate).toBe(23.81);
    expect(reloaded.data.settings.eg).toBe("custom");

    // Pick EG 9, nach 4 Jahren -> monthly only, no apply-hourly button
    await user.selectOptions(egSelect, "9");
    await user.selectOptions(stepSelect, "4");
    expect(screen.queryByRole("button", { name: /as base rate/i })).toBeNull();
    expect(screen.getByText(/4\.498 €\/month/i)).toBeTruthy();
    expect(screen.getByText(/lists no hourly rate for EG 9/i)).toBeTruthy();

    // Pick EG 13 -> flat monthly only
    await user.selectOptions(egSelect, "13");
    expect(stepSelect.disabled).toBe(true);
    expect(screen.queryByRole("button", { name: /as base rate/i })).toBeNull();
    expect(screen.getByText(/6\.950 €\/month/i)).toBeTruthy();
  });

  it("DataPage renders the IGBCE Chemie Berlin West 2027 section and table values", () => {
    setupStorage();

    render(
      <I18nProvider initialLocale="en"><DataProvider>
        <DataPage month="2027-01" />
      </DataProvider></I18nProvider>,
    );

    const section = screen.getByRole("region", { name: /IGBCE Chemie Berlin West pay table/i });
    expect(within(section).getByText("unconfirmed")).toBeTruthy();
    expect(within(section).getByText("Valid from 01.01.2027 (+2,1 %)")).toBeTruthy();
    expect(within(section).getByText("3.159 €")).toBeTruthy();
    expect(within(section).getByText("19,36 €/h")).toBeTruthy();
    expect(within(section).getByText("3.626 €")).toBeTruthy();
    expect(within(section).getByText("22,23 €/h")).toBeTruthy();
    expect(within(section).getByText("4.700 €")).toBeTruthy();
    expect(within(section).getByText("28,81 €/h")).toBeTruthy();
    expect(within(section).getByText("3.740 €")).toBeTruthy();
    expect(within(section).getByText("5.054 €")).toBeTruthy();
    expect(within(section).getByText("6.950 €")).toBeTruthy();
  });
});
