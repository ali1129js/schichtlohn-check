// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n";
import { computeShiftPay, formatShiftText } from "@/lib/shiftText";
import type { Shift } from "@/lib/model";
import { ShiftsPage } from "@/pages/ShiftsPage";
import { defaultSettings } from "@/lib/model";
import { DataProvider } from "@/state/DataContext";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("formatShiftText", () => {
  it("formats a weekday day shift without surcharges in DE and EN", () => {
    const shift: Shift = {
      id: "s1",
      date: "2026-09-02",
      start: "06:00",
      end: "14:00",
      breaks: [{ start: "10:00", minutes: 30 }],
      kind: "F",
    };
    const de = formatShiftText(shift, defaultSettings(), "de");
    expect(de).toContain("2026-09-02 · 06:00–14:00");
    expect(de).toContain("Gearbeitet: 7,50 h");
    expect(de).toContain("Grundlohn:");
    expect(de).toContain("Brutto gesamt:");
    expect(de).not.toContain("Nachtzuschlag");

    const en = formatShiftText(shift, defaultSettings(), "en");
    expect(en).toContain("Worked: 7,50 h");
    expect(en).toContain("Base pay:");
    expect(en).toContain("Gross total:");
  });

  it("includes night, Sunday, and holiday premiums when applicable", () => {
    const nightSunday: Shift = {
      id: "s2",
      date: "2026-09-06", // Sunday
      start: "22:00",
      end: "06:00",
      breaks: [{ start: "02:00", minutes: 30 }],
      kind: "N",
    };
    const bd = computeShiftPay(nightSunday, defaultSettings());
    expect(bd.workedMin).toBe(450);
    expect(bd.nightMin).toBeGreaterThan(0);
    expect(bd.sundayMin).toBeGreaterThan(0);

    const text = formatShiftText(nightSunday, defaultSettings(), "de");
    expect(text).toContain("Nachtzuschlag:");
    expect(text).toContain("Sonntagszuschlag:");

    const holidayShift: Shift = {
      id: "s3",
      date: "2026-10-03", // Tag der Deutschen Einheit
      start: "06:00",
      end: "14:00",
      breaks: [{ start: "10:00", minutes: 30 }],
      kind: "F",
    };
    const holText = formatShiftText(holidayShift, defaultSettings(), "en");
    expect(holText).toContain("Holiday premium:");
  });
});

describe("ShiftsPage copy breakdown button", () => {
  it("copies the shift breakdown and announces polite status", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    render(
      <I18nProvider>
        <DataProvider>
          <ShiftsPage month="2026-09" onMonth={() => {}} />
        </DataProvider>
      </I18nProvider>
    );

    // Add a preset shift on the selected day
    const presetButtons = screen.getAllByRole("button", { name: /\+ / });
    fireEvent.click(presetButtons[0]!);

    const copyBtn = await screen.findByRole("button", { name: /Schichtlohn als Text kopieren|Copy shift pay breakdown/i });
    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    expect(writeText.mock.calls[0]![0]).toContain("2026-09-");
    expect(screen.getAllByRole("status").map((el) => el.textContent).join(" ")).toMatch(/Schichtlohn kopiert|Shift pay copied/i);
  });
});
