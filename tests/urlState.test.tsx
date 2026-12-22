// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "@/App";
import { I18nProvider } from "@/i18n";
import { parseMonthParam, readMonthFromUrl, writeMonthToUrl } from "@/lib/urlState";
import { DataProvider } from "@/state/DataContext";
import { ThemeProvider } from "@/state/ThemeContext";

function renderApp() {
  return render(
    <I18nProvider initialLocale="en">
      <ThemeProvider>
        <DataProvider>
          <App />
        </DataProvider>
      </ThemeProvider>
    </I18nProvider>
  );
}

describe("urlState (SL-16)", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/#shifts");
    window.localStorage.clear();
    window.scrollTo = () => {};
  });

  afterEach(() => {
    cleanup();
    window.history.replaceState(null, "", "/");
  });

  it("parses valid YYYY-MM and rejects invalid values", () => {
    expect(parseMonthParam("?month=2026-05")).toBe("2026-05");
    expect(parseMonthParam("?month=2026-12&other=1")).toBe("2026-12");
    expect(parseMonthParam("?month=2026-00")).toBeNull();
    expect(parseMonthParam("?month=2026-13")).toBeNull();
    expect(parseMonthParam("?month=2026-5")).toBeNull();
    expect(parseMonthParam("?month=not-a-month")).toBeNull();
    expect(parseMonthParam("")).toBeNull();
    expect(parseMonthParam(undefined)).toBeNull();
  });

  it("reads and writes valid months via history.replaceState", () => {
    expect(readMonthFromUrl("2026-03")).toBe("2026-03");
    writeMonthToUrl("2026-08");
    expect(window.location.search).toBe("?month=2026-08");
    expect(window.location.hash).toBe("#shifts");
    expect(readMonthFromUrl("2026-03")).toBe("2026-08");
    writeMonthToUrl("bad-value");
    expect(window.location.search).toBe("?month=2026-08");
  });

  it("initializes App from ?month=YYYY-MM and syncs URL on MonthNav clicks", () => {
    window.history.replaceState(null, "", "/?month=2026-05#shifts");
    renderApp();
    expect(screen.getByRole("heading", { level: 2 }).textContent).toMatch(/May 2026/i);

    fireEvent.click(screen.getByRole("button", { name: /next month/i }));
    expect(window.location.search).toBe("?month=2026-06");
    expect(screen.getByRole("heading", { level: 2 }).textContent).toMatch(/June 2026/i);

    fireEvent.click(screen.getByRole("button", { name: /previous month/i }));
    expect(window.location.search).toBe("?month=2026-05");
  });

  it("ignores invalid ?month= param in App and falls back cleanly", () => {
    window.history.replaceState(null, "", "/?month=2026-99#shifts");
    renderApp();
    expect(screen.getByRole("heading", { level: 2 }).textContent).not.toMatch(/99/);
  });
});
