// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n";
import { emptyData, type Shift } from "@/lib/model";
import { DATA_KEY } from "@/lib/storage";
import { workedMinutes } from "@/lib/calc";
import { computeShiftRows } from "@/lib/csvExport";
import { hours } from "@/lib/format";

import { ShiftsPage } from "@/pages/ShiftsPage";
import { DataProvider } from "@/state/DataContext";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const base: Shift = {
  id: "s1",
  date: "2026-09-10",
  start: "06:00",
  end: "14:00",
  breaks: [{ start: "10:00", minutes: 30 }],
  kind: "F",
};

function seed(shifts: Shift[]) {
  localStorage.setItem(DATA_KEY, JSON.stringify({ ...emptyData(), shifts }));
}

function savedShifts(): Shift[] {
  return (JSON.parse(localStorage.getItem(DATA_KEY) ?? "{}") as { shifts: Shift[] }).shifts;
}

function renderShifts(locale: "en" | "de" = "en") {
  return render(
    <I18nProvider initialLocale={locale}>
      <DataProvider>
        <ShiftsPage month="2026-09" onMonth={() => {}} />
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


function group(n: number, lang: "en" | "de" = "en") {
  return within(screen.getByRole("group", { name: (lang === "en" ? "Break " : "Pause ") + n }));
}

function worked(shift: Shift): number {
  return [...workedMinutes(shift, emptyData().settings)].length;
}

function expectWorked(minutes: number) {
  const editor = document.querySelector<HTMLElement>(".shift-edit")!;
  expect(editor.querySelector("strong")?.textContent).toContain(hours(minutes));
}

describe("Multiple breaks on a shift (SL-28)", () => {
  it("adds a second break with zero minutes and focuses its start", () => {
    seed([base]);
    renderShifts();
    selectDay(10);
    fireEvent.click(screen.getByRole("button", { name: "Add break" }));
    expect(savedShifts()[0]!.breaks).toEqual([
      { start: "10:00", minutes: 30 },
      { start: "06:00", minutes: 0 },
    ]);
    expect(document.activeElement).toBe(group(2).getByLabelText("Break from"));
    expectWorked(450);
    fireEvent.change(group(2).getByLabelText("Break from"), { target: { value: "12:30" } });
    fireEvent.change(group(2).getByLabelText("Break (min)"), { target: { value: "15" } });
    expect(savedShifts()[0]!.breaks[1]).toEqual({ start: "12:30", minutes: 15 });
    expectWorked(435);
    expect(computeShiftRows(savedShifts(), emptyData().settings)[0]!.breakMinutes).toBe(45);
  });

  it("keeps the other breaks when the first one changes, and after a reload", () => {
    const multi: Shift = {
      ...base,
      breaks: [
        { start: "10:00", minutes: 30 },
        { start: "12:30", minutes: 15 },
      ],
    };
    seed([multi]);
    const view = renderShifts();
    selectDay(10);
    fireEvent.change(group(1).getByLabelText("Break from"), { target: { value: "09:30" } });
    fireEvent.change(group(1).getByLabelText("Break (min)"), { target: { value: "300" } });
    expect(savedShifts()[0]!.breaks).toEqual([
      { start: "09:30", minutes: 240 },
      { start: "12:30", minutes: 15 },
    ]);
    view.unmount();
    renderShifts();
    selectDay(10);
    expect((group(1).getByLabelText("Break from") as HTMLInputElement).value).toBe("09:30");
    expect((group(2).getByLabelText("Break (min)") as HTMLInputElement).value).toBe("15");
  });

  it("removes one break, then all breaks", () => {
    seed([
      {
        ...base,
        breaks: [
          { start: "08:00", minutes: 10 },
          { start: "10:00", minutes: 30 },
          { start: "12:30", minutes: 15 },
        ],
      },
    ]);
    renderShifts();
    selectDay(10);
    fireEvent.click(screen.getByRole("button", { name: "Remove break 2" }));
    expect(savedShifts()[0]!.breaks).toEqual([
      { start: "08:00", minutes: 10 },
      { start: "12:30", minutes: 15 },
    ]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add break" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove break 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove break 1" }));
    expect(savedShifts()[0]!.breaks).toEqual([]);
    expect(screen.queryByLabelText("Break from")).toBeNull();
    expectWorked(480);
    fireEvent.click(screen.getByRole("button", { name: "Add break" }));
    expect(savedShifts()[0]!.breaks).toHaveLength(1);
  });

  it("allows at most four breaks", () => {
    seed([base]);
    renderShifts();
    selectDay(10);
    const add = screen.getByRole("button", { name: "Add break" }) as HTMLButtonElement;
    for (let i = 0; i < 3; i++) fireEvent.click(add);
    expect(savedShifts()[0]!.breaks).toHaveLength(4);
    expect(add.disabled).toBe(true);
    fireEvent.click(add);
    expect(savedShifts()[0]!.breaks).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: "Remove break 4" }));
    expect(add.disabled).toBe(false);
  });

  it("supports a break after midnight on a night shift, in German", () => {
    const night: Shift = {
      ...base,
      start: "22:00",
      end: "06:00",
      kind: "N",
      breaks: [{ start: "23:00", minutes: 15 }],
    };
    seed([night]);
    renderShifts("de");
    selectDay(10);
    fireEvent.click(screen.getByRole("button", { name: "Pause hinzufügen" }));
    fireEvent.change(group(2, "de").getByLabelText("Pause ab"), { target: { value: "02:00" } });
    fireEvent.change(group(2, "de").getByLabelText("Pause (Min.)"), { target: { value: "30" } });
    expect(savedShifts()[0]!.breaks).toEqual([
      { start: "23:00", minutes: 15 },
      { start: "02:00", minutes: 30 },
    ]);
    expect(worked(savedShifts()[0]!)).toBe(435);
    expectWorked(435);
    fireEvent.click(screen.getByRole("button", { name: "Pause 1 entfernen" }));
    expect(worked(savedShifts()[0]!)).toBe(450);
  });
});
