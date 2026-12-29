// @vitest-environment jsdom
import { SCHEMA_VERSION } from "@/lib/model";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsPage } from "@/pages/SettingsPage";
import { DATA_KEY, memoryKV } from "@/lib/storage";
import type { AppData, Settings } from "@/lib/model";
import { I18nProvider } from "@/i18n";
import { DataProvider } from "@/state/DataContext";
import type { HolidaySyncState } from "@/state/HolidaySync";
import { settings } from "./helpers";

// SL-08: the HolidaySync context is mocked, so the test only sees what SettingsPage renders for a
// given sync state. fetch is stubbed and must never be called.
const refetchSpy = vi.hoisted(() => vi.fn());
const sync = vi.hoisted(() => ({
  current: { status: "off", note: null, diffs: [], lastFetched: null, refetch: refetchSpy } as HolidaySyncState,
}));
vi.mock("@/state/HolidaySync", () => ({ useHolidaySync: () => sync.current }));

const fetchSpy = vi.fn(() => Promise.reject(new Error("no network in this test")));

function renderSettings(over: Partial<Settings> = {}) {
  const data: AppData = {
    schemaVersion: SCHEMA_VERSION,
    labelMap: {},
    settings: settings({ region: "BE", ...over }),
    shifts: [],
    payslips: {},
  };
  const kv = memoryKV({ [DATA_KEY]: JSON.stringify(data) });
  Object.assign(globalThis, { localStorage: { ...kv, removeItem: (k: string) => delete kv.data[k] } });
  return render(
    <I18nProvider initialLocale="en"><DataProvider>
      <SettingsPage />
    </DataProvider></I18nProvider>,
  );
}

const toggle = () => document.getElementById("holiday-fetch") as HTMLInputElement;
const sourceSelect = () => document.getElementById("holiday-source") as HTMLSelectElement | null;

describe("Settings: holiday fetch (SL-08)", () => {
  beforeEach(() => {
    refetchSpy.mockClear();
    sync.current = { status: "off", note: null, diffs: [], lastFetched: null, refetch: refetchSpy };
    fetchSpy.mockClear();
    vi.stubGlobal("fetch", fetchSpy);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("is off by default and hides the source select and the sync notes", () => {
    renderSettings();
    expect(toggle().checked).toBe(false);
    expect(sourceSelect()).toBeNull();
    expect(screen.queryByText("Holidays from the built-in list")).toBeNull();
    expect(screen.queryByTestId("holiday-diff")).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("shows the source select and the sent-data hint once switched on", async () => {
    const user = userEvent.setup();
    renderSettings();
    expect(screen.getByText(/only the country, the state code and the year are sent/)).not.toBeNull();
    await user.click(toggle());
    expect(toggle().checked).toBe(true);
    const select = sourceSelect();
    expect(select).not.toBeNull();
    expect(select?.value).toBe("builtin");
    expect(within(select as HTMLElement).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "built-in list (default)",
      "OpenHolidays (fetched)",
    ]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("lists each difference with the list it is only in", () => {
    sync.current = {
      status: "ok",
      note: null,
      lastFetched: "2026-12-16",
      refetch: refetchSpy,
      diffs: [
        {
          year: 2026,
          items: [
            { date: "2026-03-08", name: "Internationaler Frauentag", only: "built-in" },
            { date: "2026-05-01", name: "Tag der Arbeit", only: "OpenHolidays" },
          ],
        },
      ],
    };
    renderSettings({ holidayFetch: true });
    const diff = screen.getByTestId("holiday-diff");
    expect(within(diff).getByText("Differences in 2026")).not.toBeNull();
    expect(within(diff).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "08.03.2026 Internationaler Frauentag: only in the built-in list",
      "01.05.2026 Tag der Arbeit: only in the OpenHolidays list",
    ]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("says the fetched list matches when there are no differences", () => {
    sync.current = { status: "ok", note: null, diffs: [], lastFetched: "2026-12-16", refetch: refetchSpy };
    renderSettings({ holidayFetch: true });
    expect(screen.getByText("The fetched list matches the built-in list.")).not.toBeNull();
  });

  it("shows Last fetched: dd.mm.yyyy and lets the user click Fetch again", async () => {
    const user = userEvent.setup();
    sync.current = { status: "ok", note: null, diffs: [], lastFetched: "2026-12-05", refetch: refetchSpy };
    renderSettings({ holidayFetch: true });
    expect(screen.getByText("Last fetched: 05.12.2026")).not.toBeNull();
    const btn = screen.getByRole("button", { name: "Fetch again" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    await user.click(btn);
    expect(refetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("disables Fetch again while loading", () => {
    sync.current = { status: "loading", note: null, diffs: [], lastFetched: "2026-12-05", refetch: refetchSpy };
    renderSettings({ holidayFetch: true });
    const btn = screen.getByRole("button", { name: "Fetch again" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(screen.getByText("Last fetched: 05.12.2026")).not.toBeNull();
  });

  it("shows the fallback note when the fetched list is not available", () => {
    sync.current = { status: "fallback", note: "Holidays from the built-in list", diffs: [], lastFetched: null, refetch: refetchSpy };
    renderSettings({ holidayFetch: true });
    expect(screen.getByRole("status").textContent).toBe("Holidays from the built-in list");
    expect(screen.queryByText("The fetched list matches the built-in list.")).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
