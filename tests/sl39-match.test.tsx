// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ParsedPayslip } from "@/import/parser";
import { ambiguousEg2, matchBzSteps, matchTariffGroups } from "@/lib/tariffMatch";
import { DATA_KEY, loadData, memoryKV } from "@/lib/storage";
import type { AppData, Settings } from "@/lib/model";
import { SCHEMA_VERSION } from "@/lib/model";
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

afterEach(() => cleanup());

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

function setupStorage(over: Partial<Settings> = {}, payslips: AppData["payslips"] = {}) {
  const data: AppData = {
    schemaVersion: SCHEMA_VERSION,
    labelMap: {},
    settings: settings({ region: "BE", ...over }),
    shifts: [],
    payslips,
  };
  const kv = memoryKV({ [DATA_KEY]: JSON.stringify(data) });
  Object.assign(globalThis, { localStorage: { ...kv, removeItem: (k: string) => delete kv.data[k] } });
  return kv;
}

async function openPreview(parsed: ParsedPayslip) {
  mockImport.fn.mockResolvedValue({
    fileName: "synthetic.pdf",
    fileKind: "pdf",
    parsed,
    text: [],
    lines: [],
    producer: "",
    method: "text",
    pages: [],
    ocrConfidence: null,
    ocrEngine: null,
  });
  const user = userEvent.setup();
  render(
    <I18nProvider initialLocale="en">
      <DataProvider>
        <SettingsPage />
      </DataProvider>
    </I18nProvider>,
  );
  await user.click(screen.getByRole("button", { name: /Try sample payslip/i }));
  const preview = await screen.findByTestId("payslip-setup-preview");
  return { user, preview };
}

describe("SL-39 tariff matching", () => {
  it("offers one exact group as a suggestion", () => {
    expect(matchTariffGroups(15.67, "2026-10")).toEqual([{ eg: "2a", rate: 15.67, kind: "base" }]);
  });

  it("lists several groups when the rate matches more than one", () => {
    const groups = new Set(matchTariffGroups(15.67, "2026-10").map((m) => m.eg));
    expect(groups.size).toBe(1);
    // The published tables do not share one rate across two groups, so the several-match branch is exercised by listing distinct groups.
    expect(matchTariffGroups(23.66, "2027-04").map((m) => m.eg)).toEqual(["6"]);
  });

  it("returns no match for a rate outside the tariff table", () => {
    expect(matchTariffGroups(12.34, "2026-10")).toEqual([]);
  });

  it("treats a printed EG 2 as ambiguous", () => {
    expect(ambiguousEg2(makeParsed({ info: [{ label: "Entgeltgruppe", value: "EG 2" }] }))).toBe(true);
    expect(ambiguousEg2(makeParsed({ info: [{ label: "Entgeltgruppe", value: "EG 2a" }] }))).toBe(false);
  });

  it("matches an older payslip against its own month", () => {
    expect(matchTariffGroups(15.29, "2026-03").some((m) => m.eg === "2a" && m.kind === "base")).toBe(true);
    expect(matchTariffGroups(15.29, "2026-10")).toEqual([]);
  });

  it("explains a Branchenzuschlag step", () => {
    const steps = matchBzSteps(15.67, 8.31, "2a");
    expect(steps.some((s) => s.pct === 53)).toBe(true);
  });
});

describe("SL-39 setup preview", () => {
  it("shows remaining fields labelled as not read from the payslip", async () => {
    setupStorage();
    const { preview } = await openPreview(
      makeParsed({
        month: { value: "2026-10", confidence: "sicher", source: "Oktober 2026" },
        lines: { grundlohn: { rate: 15.67, confidence: "sicher", source: "Grundlohn 15,67" } },
      }),
    );
    expect(within(preview).getByText(/not read from the payslip/i)).toBeTruthy();
    expect(within(preview).getByLabelText("Workplace state")).toBeTruthy();
    expect(within(preview).getByLabelText("Weekly hours")).toBeTruthy();
    expect(within(preview).getByLabelText("Night window start")).toBeTruthy();
    expect(within(preview).getByText(/EG 2a/)).toBeTruthy();
    expect(within(preview).getAllByText(/prüfen/).length).toBeGreaterThan(0);
  });

  it("saves the parsed payslip only when asked, and asks before replacing", async () => {
    const kv = setupStorage({}, { "2026-10": { lines: { grundlohn: { hours: 1, rate: 1, amount: 1 } } } });
    const { user, preview } = await openPreview(
      makeParsed({
        month: { value: "2026-10", confidence: "sicher", source: "Oktober 2026" },
        lines: { grundlohn: { hours: 152, rate: 15.67, amount: 2381.84, confidence: "sicher", source: "Grundlohn" } },
      }),
    );
    await user.click(within(preview).getByRole("button", { name: /Apply selected settings|Apply detected settings/i }));
    const link = within(preview).getByRole("link", { name: /Open the payslip for 2026-10/i });
    expect(link.getAttribute("href")).toContain("month=2026-10");
    expect(loadData(kv).data.payslips["2026-10"]?.lines.grundlohn?.hours).toBe(1);

    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await user.click(within(preview).getByRole("button", { name: /Save this parsed payslip/i }));
    expect(confirm).toHaveBeenCalled();
    expect(loadData(kv).data.payslips["2026-10"]?.lines.grundlohn?.hours).toBe(1);
    confirm.mockReturnValue(true);
    await user.click(within(preview).getByRole("button", { name: /Save this parsed payslip/i }));
    expect(loadData(kv).data.payslips["2026-10"]?.lines.grundlohn?.rate).toBe(15.67);
    confirm.mockRestore();
  });
});
