// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "@/App";
import de from "@/i18n/de.json";
import en from "@/i18n/en.json";
import { I18nProvider, LOCALE_KEY } from "@/i18n";
import { DATA_KEY, memoryKV } from "@/lib/storage";
import { DataProvider } from "@/state/DataContext";
import { HolidaySyncProvider } from "@/state/HolidaySync";
import { ThemeProvider } from "@/state/ThemeContext";
import { settings } from "./helpers";

function setupEnv(initialLocaleInStorage?: string) {
  const init: Record<string, string> = {
    [DATA_KEY]: JSON.stringify({
      schemaVersion: 3,
      labelMap: {},
      settings: settings({ region: "BE" }),
      shifts: [],
      payslips: {},
    }),
  };
  if (initialLocaleInStorage !== undefined) init[LOCALE_KEY] = initialLocaleInStorage;
  const kv = memoryKV(init);
  Object.assign(globalThis, { localStorage: { ...kv, removeItem: (k: string) => delete kv.data[k] } });
  Object.defineProperty(window, "scrollTo", { value: () => {}, writable: true });
  return kv;
}

describe("i18n (DE / EN)", () => {
  beforeEach(() => {
    location.hash = "#shifts";
  });
  afterEach(() => {
    cleanup();
  });

  it("keeps de.json and en.json with identical key sets and no empty strings", () => {
    const deKeys = Object.keys(de).sort();
    const enKeys = Object.keys(en).sort();
    expect(deKeys).toEqual(enKeys);
    for (const k of deKeys) {
      expect((de as Record<string, string>)[k]!.trim().length, `de.${k}`).toBeGreaterThan(0);
      expect((en as Record<string, string>)[k]!.trim().length, `en.${k}`).toBeGreaterThan(0);
    }
  });

  it("defaults to German, toggles to English, persists to localStorage, and updates html lang", async () => {
    const user = userEvent.setup();
    const kv = setupEnv();

    render(
      <I18nProvider>
        <ThemeProvider>
          <DataProvider>
            <HolidaySyncProvider>
              <App />
            </HolidaySyncProvider>
          </DataProvider>
        </ThemeProvider>
      </I18nProvider>,
    );

    // Default is German
    expect(document.documentElement.lang).toBe("de");
    expect(screen.getByRole("link", { name: "Schichten" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Einstellungen" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Quellen & Tarife" })).toBeTruthy();

    const deBtn = screen.getByRole("button", { name: "DE" });
    const enBtn = screen.getByRole("button", { name: "EN" });
    expect(deBtn.getAttribute("aria-pressed")).toBe("true");
    expect(enBtn.getAttribute("aria-pressed")).toBe("false");

    // Toggle to English
    await user.click(enBtn);
    expect(document.documentElement.lang).toBe("en");
    expect(kv.getItem(LOCALE_KEY)).toBe("en");
    expect(enBtn.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("link", { name: "Shifts" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Settings" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Data & sources" })).toBeTruthy();

    // Toggle back to German
    await user.click(deBtn);
    expect(document.documentElement.lang).toBe("de");
    expect(kv.getItem(LOCALE_KEY)).toBe("de");
    expect(screen.getByRole("link", { name: "Schichten" })).toBeTruthy();
  });

  it("falls back to German if stored locale is invalid", () => {
    setupEnv("fr");
    render(
      <I18nProvider>
        <ThemeProvider>
          <DataProvider>
            <HolidaySyncProvider>
              <App />
            </HolidaySyncProvider>
          </DataProvider>
        </ThemeProvider>
      </I18nProvider>,
    );
    expect(document.documentElement.lang).toBe("de");
    expect(screen.getByRole("link", { name: "Schichten" })).toBeTruthy();
  });
});
