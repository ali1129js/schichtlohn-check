// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n";
import { calcMonth } from "@/lib/calc";
import { formatPaySummaryMarkdown } from "@/lib/paySummaryMarkdown";
import { PayPage } from "@/pages/PayPage";
import { DataProvider } from "@/state/DataContext";
import { settings, shift } from "./helpers";

describe("paySummaryMarkdown (SL-15)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("formats hours, surcharges, and gross total as Markdown in DE and EN", () => {
    const st = settings({ region: "BE" });
    const shifts = [shift("2026-03-08", "22:00", "06:00", [{ start: "02:00", minutes: 30 }])];
    const res = calcMonth(shifts, "2026-03", st, 0, 0);

    const de = formatPaySummaryMarkdown(res, "de");
    expect(de).toContain("# Lohnübersicht (2026-03)");
    expect(de).toContain("| Kategorie | Stunden |");
    expect(de).toContain("| Gearbeitet | 7,50 |");
    expect(de).toContain("| **Brutto gesamt** |");

    const en = formatPaySummaryMarkdown(res, "en");
    expect(en).toContain("# Pay summary (2026-03)");
    expect(en).toContain("| Category | Hours |");
    expect(en).toContain("| Worked | 7,50 |");
    expect(en).toContain("| **Gross total** |");
  });

  it("copies Markdown from PayPage in EN and announces Copied", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    render(
      <I18nProvider initialLocale="en">
        <DataProvider>
          <PayPage month="2026-03" onMonth={() => {}} />
        </DataProvider>
      </I18nProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Copy as Markdown" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0]?.[0]).toContain("# Pay summary (2026-03)");
    expect(screen.getByRole("status").textContent).toBe("Copied");
  });

  it("copies Markdown from PayPage in DE and announces Kopiert", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    render(
      <I18nProvider initialLocale="de">
        <DataProvider>
          <PayPage month="2026-03" onMonth={() => {}} />
        </DataProvider>
      </I18nProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Als Markdown kopieren" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0]?.[0]).toContain("# Lohnübersicht (2026-03)");
    expect(screen.getByRole("status").textContent).toBe("Kopiert");
  });
});
