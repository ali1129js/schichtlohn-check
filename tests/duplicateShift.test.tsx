// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { I18nProvider } from "@/i18n";
import { emptyData, type Shift } from "@/lib/model";
import { DATA_KEY } from "@/lib/storage";
import { duplicateShiftToNextDay } from "@/lib/time";
import { ShiftsPage } from "@/pages/ShiftsPage";
import { DataProvider } from "@/state/DataContext";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const base: Shift = {
  id: "s1",
  date: "2026-09-30",
  start: "22:00",
  end: "06:00",
  breaks: [{ start: "02:00", minutes: 30 }],
  kind: "N",
  note: "night",
};

describe("duplicateShiftToNextDay (SL-24)", () => {
  it("copies the shift to the next day across a month end with a new id", () => {
    const copy = duplicateShiftToNextDay(base, "s2");
    expect(copy).toEqual({ ...base, id: "s2", date: "2026-10-01" });
  });

  it("crosses a year end and keeps the original unchanged", () => {
    const before = structuredClone(base);
    const copy = duplicateShiftToNextDay({ ...base, date: "2026-12-31" }, "s3");
    expect(copy.date).toBe("2027-01-01");
    expect(base).toEqual(before);
    expect(copy.breaks).not.toBe(base.breaks);
    expect(copy.breaks[0]).not.toBe(base.breaks[0]);
  });
});

function seed(shifts: Shift[]) {
  localStorage.setItem(DATA_KEY, JSON.stringify({ ...emptyData(), shifts }));
}

function savedShifts(): Shift[] {
  return (JSON.parse(localStorage.getItem(DATA_KEY) ?? "{}") as { shifts: Shift[] }).shifts;
}

function renderPage(month: string, locale: "en" | "de" = "en") {
  return render(
    <I18nProvider initialLocale={locale}>
      <DataProvider>
        <ShiftsPage month={month} onMonth={() => {}} />
      </DataProvider>
    </I18nProvider>
  );
}

function selectDay(dayNumber: number) {
  const cal = document.querySelector<HTMLElement>(".calendar")!;
  const btn = within(cal)
    .getAllByRole("button")
    .find((b) => b.querySelector(".cal-num")?.textContent === String(dayNumber));
  if (!btn) throw new Error("no day " + dayNumber);
  fireEvent.click(btn);
}

describe("Duplicate to next day button (SL-24)", () => {
  it("adds a copy on the next day, keeps the original, and announces the date", () => {
    seed([base]);
    renderPage("2026-09");
    selectDay(30);
    const btn = screen.getByRole("button", { name: "Duplicate to next day" });
    const row = btn.closest(".row")!;
    expect(within(row as HTMLElement).getByRole("button", { name: "Delete this shift" })).toBeTruthy();

    fireEvent.click(btn);

    const shifts = savedShifts();
    expect(shifts).toHaveLength(2);
    const original = shifts.find((s) => s.id === "s1");
    const copy = shifts.find((s) => s.id !== "s1");
    expect(original).toEqual(base);
    expect(copy).toMatchObject({
      date: "2026-10-01",
      start: "22:00",
      end: "06:00",
      breaks: [{ start: "02:00", minutes: 30 }],
      kind: "N",
      note: "night",
    });
    const statuses = screen.getAllByRole("status").map((s) => s.textContent);
    expect(statuses).toContain("Copied to 1 October 2026");
    // The selected day still shows only the original shift.
    expect(screen.getAllByRole("button", { name: "Duplicate to next day" })).toHaveLength(1);
  });

  it("uses the German label and status", () => {
    seed([{ ...base, date: "2026-09-10" }]);
    renderPage("2026-09", "de");
    selectDay(10);
    fireEvent.click(screen.getByRole("button", { name: "Auf Folgetag kopieren" }));
    expect(savedShifts().map((s) => s.date).sort()).toEqual(["2026-09-10", "2026-09-11"]);
    const statuses = screen.getAllByRole("status").map((s) => s.textContent);
    expect(statuses.some((t) => t?.startsWith("Kopiert auf 11. September 2026"))).toBe(true);
  });
});
