// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n";
import { emptyData, type Shift } from "@/lib/model";
import { DATA_KEY } from "@/lib/storage";
import { ShiftsPage } from "@/pages/ShiftsPage";
import { DataProvider } from "@/state/DataContext";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const base: Shift = {
  id: "s1",
  date: "2026-09-10",
  start: "06:00",
  end: "14:00",
  breaks: [{ start: "10:00", minutes: 30 }],
  kind: "F",
  note: "Training with Sam",
};

function seed(shifts: Shift[]) {
  localStorage.setItem(DATA_KEY, JSON.stringify({ ...emptyData(), shifts }));
}

function savedShifts(): Shift[] {
  return (JSON.parse(localStorage.getItem(DATA_KEY) ?? "{}") as { shifts: Shift[] }).shifts;
}

function Harness({ locale }: { locale: "en" | "de" }) {
  const [month, setMonth] = useState("2026-09");
  return (
    <I18nProvider initialLocale={locale}>
      <DataProvider>
        <ShiftsPage month={month} onMonth={setMonth} />
      </DataProvider>
    </I18nProvider>
  );
}

function renderShifts(locale: "en" | "de" = "en") {
  return render(<Harness locale={locale} />);
}

function selectDay(dayNumber: number) {
  const btn = [...document.querySelectorAll<HTMLButtonElement>(".calendar button")].find(
    (b) => b.querySelector(".cal-num")?.textContent === String(dayNumber)
  );
  if (!btn) throw new Error("no day " + dayNumber);
  fireEvent.click(btn);
}

const deleteButtons = (name = "Delete this shift") => screen.queryAllByRole("button", { name });
const undoButton = (name = "Undo") => screen.queryByRole("button", { name });
const workedKpi = () => document.querySelector(".kpis .kpi strong")?.textContent;

describe("Undo after deleting a shift (SL-27)", () => {
  it("shows no notice when nothing was deleted", () => {
    seed([base]);
    renderShifts();
    selectDay(10);
    expect(screen.queryByText("Shift deleted")).toBeNull();
    expect(undoButton()).toBeNull();
  });

  it("shows the notice with Undo after a delete and announces it politely", () => {
    seed([base]);
    renderShifts();
    selectDay(10);
    fireEvent.click(deleteButtons()[0]!);
    expect(deleteButtons()).toHaveLength(0);
    const section = screen.getByRole("region", { name: "Selected day" });
    expect(section.textContent).toContain("Shift deleted");
    expect(undoButton()).toBeTruthy();
    const live = [...document.querySelectorAll('[aria-live="polite"]')].map((n) => n.textContent);
    expect(live).toContain("Shift deleted");
  });

  it("restores the shift with the same id, date, times, breaks, kind and note, and updates the month KPIs", () => {
    seed([base]);
    renderShifts();
    selectDay(10);
    const before = workedKpi();
    fireEvent.click(deleteButtons()[0]!);
    expect(savedShifts()).toHaveLength(0);
    expect(workedKpi()).not.toBe(before);
    fireEvent.click(undoButton()!);
    expect(savedShifts()).toEqual([base]);
    expect(workedKpi()).toBe(before);
    expect(deleteButtons()).toHaveLength(1);
    expect((screen.getByLabelText("Note") as HTMLInputElement).value).toBe("Training with Sam");
    expect(undoButton()).toBeNull();
    const live = [...document.querySelectorAll('[aria-live="polite"]')].map((n) => n.textContent);
    expect(live).toContain("Shift restored");
  });

  it("hides the notice after about 10 seconds", () => {
    vi.useFakeTimers();
    seed([base]);
    renderShifts();
    selectDay(10);
    fireEvent.click(deleteButtons()[0]!);
    act(() => {
      vi.advanceTimersByTime(9_000);
    });
    expect(undoButton()).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(1_500);
    });
    expect(undoButton()).toBeNull();
    expect(savedShifts()).toHaveLength(0);
  });

  it("hides the notice when the month changes", () => {
    seed([base]);
    renderShifts();
    selectDay(10);
    fireEvent.click(deleteButtons()[0]!);
    expect(undoButton()).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(undoButton()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    expect(undoButton()).toBeNull();
  });

  it("uses the German texts", () => {
    seed([base]);
    renderShifts("de");
    selectDay(10);
    fireEvent.click(deleteButtons("Diese Schicht löschen")[0]!);
    expect(screen.getAllByText("Schicht gelöscht").length).toBeGreaterThan(0);
    fireEvent.click(undoButton("Rückgängig")!);
    expect(savedShifts()).toEqual([base]);
  });
});
