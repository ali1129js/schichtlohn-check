// @vitest-environment jsdom
import { SCHEMA_VERSION } from "@/lib/model";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ParsedPayslip } from "@/import/parser";
import { inferSettingsFromPayslip } from "@/lib/settingsFromPayslip";
import { DATA_KEY, loadData, memoryKV } from "@/lib/storage";
import type { AppData, Settings } from "@/lib/model";
import { SettingsPage } from "@/pages/SettingsPage";
import { I18nProvider } from "@/i18n";
import { DataProvider } from "@/state/DataContext";
import type { HolidaySyncState } from "@/state/HolidaySync";
import { settings } from "./helpers";

vi.mock("@/state/HolidaySync", () => ({
  useHolidaySync: (): HolidaySyncState => ({ status: "off", note: null, diffs: [], lastFetched: null, refetch: () => {} }),
}));

const mockImport = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock("@/import/source", async (orig) => {
  const actual = await orig<typeof import("@/import/source")>();
  return { ...actual, importPayslipFile: (...args: unknown[]) => mockImport.fn(...args) };
});

function makeParsed(over: Partial<ParsedPayslip> = {}): ParsedPayslip {
  return {
    profile: { id: "generic", name: "Generic", checked: true, note: "", score: 1 },
    profileScores: [],
    payType: "hourly",
    payTypeReason: "hourly",
    quality: { level: "sicher", reasons: [] },
    ignored: [],
    table: "columns",
    lines: {},
    rows: [],
    other: [],
    summary: {},
    info: [],
    ytd: [],
    unmatched: [],
    checks: [],
    ...over,
  };
}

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

describe("inferSettingsFromPayslip", () => {
  it("extracts baseRate, EG, Branchenzuschlag, surchargeBase (base+bz), and surcharge %s from a temp payslip", () => {
    const parsed = makeParsed({
      info: [{ label: "Entgeltgruppe", value: "EG 2a" }],
      lines: {
        grundlohn: { hours: 152, rate: 15.67, amount: 2381.84, confidence: "sicher", source: "Grundlohn 152,00 15,67" },
        branchenzuschlag: { hours: 152, rate: 8.31, amount: 1263.12, confidence: "sicher", source: "Branchenzuschlag 152,00 8,31" },
        nacht: { hours: 40, rate: 5.995, baseRate: 23.98, amount: 239.8, confidence: "sicher", source: "Nachtzuschlag 40,00 23,98 25%" },
        sonntag: { hours: 16, rate: 11.99, baseRate: 23.98, amount: 191.84, confidence: "sicher", source: "Sonntagszuschlag 16,00 23,98 50%" },
        feiertag: { hours: 8, rate: 23.98, baseRate: 23.98, amount: 191.84, confidence: "sicher", source: "Feiertagszuschlag 8,00 23,98 100%" },
      },
    });

    const res = inferSettingsFromPayslip(parsed, settings());
    expect(res.patch).toEqual({
      baseRate: 15.67,
      eg: "2a",
      bzAuto: false,
      bzMode: "eur",
      bzEur: 8.31,
      surchargeBase: "base+bz",
      nightPct: 25,
      sundayPct: 50,
      holidayPct: 100,
    });
    expect(res.notes).toHaveLength(0);
    expect(res.manualCheck).toContain("Workplace state (Bundesland)");
  });

  it("detects surchargeBase = base when surcharges use grundlohn only", () => {
    const parsed = makeParsed({
      lines: {
        grundlohn: { rate: 16.0, confidence: "sicher", source: "Grundlohn" },
        branchenzuschlag: { rate: 4.0, confidence: "sicher", source: "BZ" },
        nacht: { rate: 4.0, baseRate: 16.0, confidence: "sicher", source: "Nacht" },
      },
    });

    const res = inferSettingsFromPayslip(parsed, settings());
    expect(res.patch.surchargeBase).toBe("base");
    expect(res.patch.nightPct).toBe(25);
    expect(res.patch.eg).toBe("custom");
  });

  it("handles a direct payslip without Branchenzuschlag without silently zeroing BZ", () => {
    const parsed = makeParsed({
      lines: {
        grundlohn: { rate: 23.81, confidence: "sicher", source: "Tarifentgelt 23,81" },
        nacht: { rate: 5.95, baseRate: 23.81, confidence: "sicher", source: "Nacht 25%" },
      },
    });

    const res = inferSettingsFromPayslip(parsed, settings({ bzPct: 20 }));
    expect(res.patch.baseRate).toBe(23.81);
    expect(res.patch.eg).toBe("custom");
    expect(res.patch.bzEur).toBeUndefined();
    expect(res.patch.bzPct).toBeUndefined();
    expect(res.patch.nightPct).toBe(25);
    expect(res.notes[0]).toMatch(/No Branchenzuschlag row found/i);
  });

  it("returns empty patch for an empty/unrecognised payslip", () => {
    const res = inferSettingsFromPayslip(makeParsed(), settings());
    expect(res.patch).toEqual({});
    expect(res.changes).toHaveLength(0);
  });
});

describe("SettingsPage: Basic vs Advanced and Setup from payslip", () => {
  afterEach(() => {
    cleanup();
    mockImport.fn.mockReset();
  });

  it("keeps Advanced settings collapsed by default and lets users apply detected payslip settings", async () => {
    const user = userEvent.setup();
    const kv = setupStorage({ eg: "1", baseRate: 15.33, nightPct: 20 });

    mockImport.fn.mockResolvedValue({
      fileName: "Musterabrechnung-03-2026.pdf",
      fileKind: "pdf",
      parsed: makeParsed({
        info: [{ label: "Entgeltgruppe", value: "EG 3" }],
        lines: {
          grundlohn: { rate: 17.11, confidence: "sicher", source: "Grundlohn 17,11" },
          branchenzuschlag: { rate: 3.42, confidence: "sicher", source: "BZ 3,42" },
          nacht: { rate: 5.13, baseRate: 20.53, confidence: "sicher", source: "Nacht 25%" },
        },
      }),
      text: [],
      lines: [],
      producer: "",
      method: "text",
      pages: [],
      ocrConfidence: null,
      ocrEngine: null,
    });

    render(
      <I18nProvider initialLocale="en"><DataProvider>
        <SettingsPage />
      </DataProvider></I18nProvider>,
    );

    const advanced = screen.getByTestId("advanced-settings") as HTMLDetailsElement;
    expect(advanced.open).toBe(false);

    // Click Try sample payslip -> shows preview -> Apply detected settings
    await user.click(screen.getByRole("button", { name: /Try sample payslip/i }));
    const preview = await screen.findByTestId("payslip-setup-preview");
    expect((within(preview).getByLabelText("Detected value for Base hourly rate") as HTMLInputElement).value).toBe("17,11 €/h");
    expect((within(preview).getByLabelText("Detected value for Entgeltgruppe") as HTMLInputElement).value).toBe("EG 3");
    expect((within(preview).getByLabelText("Detected value for Branchenzuschlag") as HTMLInputElement).value).toBe("3,42 €/h");

    await user.click(within(preview).getByRole("button", { name: /Apply detected settings/i }));

    expect((screen.getByLabelText("Base hourly rate (€)") as HTMLInputElement).value).toBe("17.11");
    expect((screen.getByLabelText("Entgeltgruppe (EG)") as HTMLSelectElement).value).toBe("3");
    expect((screen.getByLabelText("Night surcharge (%)") as HTMLInputElement).value).toBe("25");

    const reloaded = loadData(kv);
    expect(reloaded.ok).toBe(true);
    expect(reloaded.data.settings.baseRate).toBe(17.11);
    expect(reloaded.data.settings.bzMode).toBe("eur");
    expect(reloaded.data.settings.bzEur).toBe(3.42);
    expect(reloaded.data.settings.surchargeBase).toBe("base+bz");
  });
});
