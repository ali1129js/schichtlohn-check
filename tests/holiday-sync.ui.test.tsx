// @vitest-environment jsdom
import { SCHEMA_VERSION } from "@/lib/model";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsPage } from "@/pages/SettingsPage";
import { I18nProvider } from "@/i18n";
import { DataProvider } from "@/state/DataContext";
import { HolidaySyncProvider } from "@/state/HolidaySync";
import { builtinHolidays } from "@/lib/holidays";
import { HOLIDAY_CACHE_KEY } from "@/lib/holidays-remote";
import { todayISO } from "@/lib/format";
import { DATA_KEY, memoryKV } from "@/lib/storage";
import type { AppData } from "@/lib/model";
import { settings } from "./helpers";

function openHolidaysPayload(year: number) {
  return builtinHolidays(year, "BE").map((h) => ({
    startDate: h.date,
    endDate: h.date,
    type: "Public",
    name: [{ language: "DE", text: h.name }],
    nationwide: true,
  }));
}

function formatDE(iso: string) {
  return iso.replace(/(\d{4})-(\d{2})-(\d{2})/, "$3.$2.$1");
}

function renderWithProvider(savedOn: string, fetchImpl: typeof fetch) {
  const year = +todayISO().slice(0, 4);
  const data: AppData = {
    schemaVersion: SCHEMA_VERSION,
    labelMap: {},
    settings: settings({ region: "BE", holidayFetch: true, holidaySource: "builtin" }),
    shifts: [],
    payslips: {},
  };
  const cache = {
    version: 1,
    entries: {
      [`BE-${year}`]: {
        savedOn,
        holidays: builtinHolidays(year, "BE"),
      },
    },
  };
  const kv = memoryKV({
    [DATA_KEY]: JSON.stringify(data),
    [HOLIDAY_CACHE_KEY]: JSON.stringify(cache),
  });
  Object.assign(globalThis, { localStorage: { ...kv, removeItem: (k: string) => delete kv.data[k] } });
  vi.stubGlobal("fetch", fetchImpl);
  return {
    kv,
    year,
    ...render(
      <I18nProvider initialLocale="en">
        <DataProvider>
          <HolidaySyncProvider>
            <SettingsPage />
          </HolidaySyncProvider>
        </DataProvider>
      </I18nProvider>,
    ),
  };
}

describe("HolidaySyncProvider + Settings (SL-09)", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("reads Last fetched from cache without network, and Fetch again bypasses the 30-day cache", async () => {
    const user = userEvent.setup();
    const today = todayISO();
    const year = +today.slice(0, 4);
    const savedOn = new Date(Date.parse(todayISO()) - 5 * 86_400_000).toISOString().slice(0, 10);
    let resolveFetch!: (res: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    renderWithProvider(savedOn, fetchMock as unknown as typeof fetch);

    await waitFor(() => {
      expect(screen.getByText(`Last fetched: ${formatDE(savedOn)}`)).not.toBeNull();
    });
    expect(fetchMock).not.toHaveBeenCalled();

    const btn = screen.getByRole("button", { name: "Fetch again" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    await user.click(btn);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(btn.disabled).toBe(true);

    resolveFetch(
      new Response(JSON.stringify(openHolidaysPayload(year)), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    await waitFor(() => {
      expect(btn.disabled).toBe(false);
      expect(screen.getByText(`Last fetched: ${formatDE(today)}`)).not.toBeNull();
    });
  });

  it("keeps the cached copy and shows the non-blocking offline note if Fetch again fails", async () => {
    const user = userEvent.setup();
    const year = +todayISO().slice(0, 4);
    const savedOn = new Date(Date.parse(todayISO()) - 5 * 86_400_000).toISOString().slice(0, 10);
    const fetchMock = vi.fn(() => Promise.reject(new TypeError("offline")));

    const { kv } = renderWithProvider(savedOn, fetchMock as unknown as typeof fetch);

    await waitFor(() => {
      expect(screen.getByText(`Last fetched: ${formatDE(savedOn)}`)).not.toBeNull();
    });
    expect(fetchMock).not.toHaveBeenCalled();

    const btn = screen.getByRole("button", { name: "Fetch again" }) as HTMLButtonElement;
    await user.click(btn);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(screen.getByText("Offline: using the saved copy of the fetched holidays")).not.toBeNull();
    });
    expect(screen.getByText(`Last fetched: ${formatDE(savedOn)}`)).not.toBeNull();
    expect(JSON.parse(kv.data[HOLIDAY_CACHE_KEY]!)).toMatchObject({
      entries: { [`BE-${year}`]: { savedOn } },
    });
  });
});
