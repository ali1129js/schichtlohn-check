// @vitest-environment jsdom
import { SCHEMA_VERSION } from "@/lib/model";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ParsedPayslip } from "@/import/parser";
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

const sample = makeParsed({
  info: [{ label: "Entgeltgruppe", value: "EG 3" }],
  lines: {
    grundlohn: { rate: 17.11, confidence: "sicher", source: "Grundlohn 17,11" },
    branchenzuschlag: { rate: 3.42, confidence: "pruefen", source: "BZ 3,42" },
    nacht: { rate: 5.13, baseRate: 20.53, confidence: "sicher", source: "Nacht 25%" },
  },
});

function setupStorage(over: Partial<Settings> = {}) {
  const data: AppData = {
    schemaVersion: SCHEMA_VERSION,
    labelMap: {},
    settings: settings({ region: "BE", eg: "1", baseRate: 15.33, nightPct: 25, ...over }),
    shifts: [],
    payslips: {},
  };
  const kv = memoryKV({ [DATA_KEY]: JSON.stringify(data) });
  const store = { ...kv, removeItem: (k: string) => delete kv.data[k] };
  Object.assign(globalThis, { localStorage: store });
  return kv;
}

async function openPreview(locale: "en" | "de" = "en") {
  const user = userEvent.setup();
  mockImport.fn.mockResolvedValue({
    fileName: "private-payslip-name.pdf",
    fileKind: "pdf",
    parsed: sample,
    text: [],
    lines: [],
    producer: "",
    method: "text",
    pages: [],
    ocrConfidence: null,
    ocrEngine: null,
  });
  render(
    <I18nProvider initialLocale={locale}>
      <DataProvider>
        <SettingsPage />
      </DataProvider>
    </I18nProvider>,
  );
  await user.click(screen.getByRole("button", { name: locale === "en" ? /Try sample payslip/i : /Muster/i }));
  const preview = await screen.findByTestId("payslip-setup-preview");
  return { user, preview };
}

afterEach(() => {
  cleanup();
  mockImport.fn.mockReset();
});

describe("SL-38 review, correct and undo settings detected from a payslip", () => {
  it("shows current value, detected value, source and confidence, and marks unchanged fields", async () => {
    setupStorage();
    const { preview } = await openPreview();
    expect(within(preview).getByText("Current value")).toBeTruthy();
    expect(within(preview).getByText("15,33 €/h")).toBeTruthy();
    expect((within(preview).getByLabelText("Detected value for Base hourly rate") as HTMLInputElement).value).toBe("17,11 €/h");
    expect(within(preview).getByText("Grundlohn 17,11")).toBeTruthy();
    expect(within(preview).getAllByText("sicher").length).toBeGreaterThan(0);
    expect(within(preview).getAllByText("unchanged").length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain("private-payslip-name");
  });

  it("leaves uncertain fields unchecked and applies only the selected subset", async () => {
    const kv = setupStorage();
    const { user, preview } = await openPreview();
    const bz = within(preview).getByLabelText("Use Branchenzuschlag") as HTMLInputElement;
    expect(bz.checked).toBe(false);
    await user.click(within(preview).getByLabelText("Use Entgeltgruppe"));
    await user.click(within(preview).getByRole("button", { name: /Apply detected settings/i }));
    const saved = loadData(kv);
    expect(saved.ok && saved.data.settings.baseRate).toBe(17.11);
    expect(saved.ok && saved.data.settings.eg).toBe("1");
    expect(saved.ok && saved.data.settings.bzEur).not.toBe(3.42);
  });

  it("applies an edited detected value", async () => {
    const kv = setupStorage();
    const { user, preview } = await openPreview();
    const input = within(preview).getByLabelText("Detected value for Base hourly rate");
    await user.clear(input);
    await user.type(input, "16,50");
    await user.click(within(preview).getByRole("button", { name: /Apply detected settings/i }));
    const saved = loadData(kv);
    expect(saved.ok && saved.data.settings.baseRate).toBe(16.5);
  });

  it("keeps the preview open and explains an invalid edited value", async () => {
    const kv = setupStorage();
    const { user, preview } = await openPreview();
    const input = within(preview).getByLabelText("Detected value for Base hourly rate");
    await user.clear(input);
    await user.type(input, "abc");
    await user.click(within(preview).getByRole("button", { name: /Apply detected settings/i }));
    expect(within(preview).getByRole("alert").textContent).toContain("not valid");
    expect(screen.getByTestId("payslip-setup-preview")).toBeTruthy();
    const saved = loadData(kv);
    expect(saved.ok && saved.data.settings.baseRate).toBe(15.33);
  });

  it("reports a failed save and keeps the preview open", async () => {
    setupStorage();
    const { user, preview } = await openPreview();
    const original = localStorage.setItem.bind(localStorage);
    vi.spyOn(localStorage, "setItem").mockImplementation((k: string, v: string) => {
      if (k === DATA_KEY) throw new Error("quota");
      original(k, v);
    });
    await user.click(within(preview).getByRole("button", { name: /Apply detected settings/i }));
    expect(within(preview).getByRole("alert").textContent).toContain("could not be saved");
    expect(screen.getByTestId("payslip-setup-preview")).toBeTruthy();
    vi.restoreAllMocks();
  });

  it("undoes the applied settings until another setting changes", async () => {
    const kv = setupStorage();
    const { user, preview } = await openPreview();
    await user.click(within(preview).getByRole("button", { name: /Apply detected settings/i }));
    expect((screen.getByLabelText("Base hourly rate (€)") as HTMLInputElement).value).toBe("17.11");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect((screen.getByLabelText("Base hourly rate (€)") as HTMLInputElement).value).toBe("15.33");
    const saved = loadData(kv);
    expect(saved.ok && saved.data.settings.baseRate).toBe(15.33);

    await user.click(screen.getByRole("button", { name: /Try sample payslip/i }));
    const again = await screen.findByTestId("payslip-setup-preview");
    await user.click(within(again).getByRole("button", { name: /Apply detected settings/i }));
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
    const rate = screen.getByLabelText("Base hourly rate (€)");
    await user.clear(rate);
    await user.type(rate, "18");
    await user.tab();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("shows German labels", async () => {
    setupStorage();
    const { preview } = await openPreview("de");
    expect(within(preview).getByText("Aktueller Wert")).toBeTruthy();
    expect(within(preview).getByLabelText("Erkannter Wert für Grundlohn pro Stunde")).toBeTruthy();
  });
});
