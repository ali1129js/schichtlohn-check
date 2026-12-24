// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "@/App";
import { I18nProvider } from "@/i18n";
import { todayISO } from "@/lib/format";
import { DataProvider } from "@/state/DataContext";
import { ThemeProvider } from "@/state/ThemeContext";

const current = todayISO().slice(0, 7);
const y = Number(current.slice(0, 4));
const m = Number(current.slice(5, 7));
const past = m > 2 ? y + "-01" : y - 1 + "-01";

function renderApp(locale: "en" | "de" = "en") {
  return render(
    <I18nProvider initialLocale={locale}>
      <ThemeProvider>
        <DataProvider>
          <App />
        </DataProvider>
      </ThemeProvider>
    </I18nProvider>
  );
}

const todayButton = (name = "Today") => screen.getByRole("button", { name });

describe("MonthNav Today button (SL-23)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.scrollTo = () => {};
  });

  afterEach(() => {
    cleanup();
    window.history.replaceState(null, "", "/");
  });

  for (const [tab, hash] of [
    ["Shifts", "shifts"],
    ["Pay", "pay"],
    ["Payslip", "payslip"],
  ] as const) {
    it("jumps back to the current month on the " + tab + " page and updates the URL month", () => {
      window.history.replaceState(null, "", "/?month=" + past + "#" + hash);
      renderApp();
      const nav = screen.getByRole("group", { name: /month/i });
      const btn = within(nav).getByRole("button", { name: "Today" });
      expect((btn as HTMLButtonElement).disabled).toBe(false);
      const before = within(nav).getByRole("heading").textContent;

      fireEvent.click(btn);

      expect(new URLSearchParams(window.location.search).get("month")).toBe(current);
      expect(within(nav).getByRole("heading").textContent).not.toBe(before);
      expect((btn as HTMLButtonElement).disabled).toBe(true);
    });
  }

  it("is disabled when the current month is already shown, also after stepping away and back", () => {
    window.history.replaceState(null, "", "/#shifts");
    renderApp();
    expect((todayButton() as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /next/i }));
    expect((todayButton() as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(todayButton());
    expect((todayButton() as HTMLButtonElement).disabled).toBe(true);
    expect(new URLSearchParams(window.location.search).get("month")).toBe(current);
  });

  it("uses the German label Heute", () => {
    window.history.replaceState(null, "", "/?month=" + past + "#pay");
    renderApp("de");
    expect((todayButton("Heute") as HTMLButtonElement).disabled).toBe(false);
  });
});
