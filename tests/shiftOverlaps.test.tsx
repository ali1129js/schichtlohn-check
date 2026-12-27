// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { I18nProvider } from "@/i18n";
import { emptyData, type Shift } from "@/lib/model";
import { shiftOverlaps } from "@/lib/shiftOverlaps";
import { DATA_KEY } from "@/lib/storage";
import { ShiftsPage } from "@/pages/ShiftsPage";
import { DataProvider } from "@/state/DataContext";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function shift(id: string, date: string, start: string, end: string): Shift {
  return { id, date, start, end, breaks: [], kind: "custom" };
}

const a = shift("a", "2026-09-10", "08:00", "16:00");

describe("shiftOverlaps (SL-29)", () => {
  it("finds same-day overlaps, ignores itself and keeps stored order for ties", () => {
    const b = shift("b", "2026-09-10", "14:00", "18:00");
    const c = shift("c", "2026-09-10", "09:00", "10:00");
    const d = shift("d", "2026-09-10", "09:00", "11:00");
    expect(shiftOverlaps(a, [a, b, c, d]).map((o) => [o.other.id, o.minutes])).toEqual([
      ["c", 60],
      ["d", 120],
      ["b", 120],
    ]);
  });

  it("does not count shifts that only touch", () => {
    const before = shift("b", "2026-09-10", "06:00", "08:00");
    const after = shift("c", "2026-09-10", "16:00", "18:00");
    expect(shiftOverlaps(a, [a, before, after])).toEqual([]);
  });

  it("counts the full range including breaks", () => {
    const withBreak = { ...a, breaks: [{ start: "12:00", minutes: 60 }] };
    const b = shift("b", "2026-09-10", "12:00", "13:00");
    expect(shiftOverlaps(withBreak, [withBreak, b])[0]?.minutes).toBe(60);
  });

  it("finds night shifts overlapping across month and year boundaries", () => {
    const night = shift("n", "2026-12-31", "22:00", "06:00");
    const morning = shift("m", "2027-01-01", "05:00", "13:00");
    expect(shiftOverlaps(night, [night, morning])[0]?.minutes).toBe(60);
    expect(shiftOverlaps(morning, [night, morning])[0]?.minutes).toBe(60);
  });

  it("uses actual elapsed time across daylight saving changes", () => {
    const spring = shift("s", "2026-03-29", "01:00", "04:00");
    const spring2 = shift("s2", "2026-03-29", "01:00", "04:00");
    const autumn = shift("a", "2026-10-25", "01:00", "04:00");
    const autumn2 = shift("a2", "2026-10-25", "01:00", "04:00");
    expect(shiftOverlaps(spring, [spring, spring2])[0]?.minutes).toBe(120);
    expect(shiftOverlaps(autumn, [autumn, autumn2])[0]?.minutes).toBe(240);
  });
});

function Harness({ locale, initial }: { locale: "en" | "de"; initial: string }) {
  const [month, setMonth] = useState(initial);
  return (
    <I18nProvider initialLocale={locale}>
      <DataProvider>
        <ShiftsPage month={month} onMonth={setMonth} />
      </DataProvider>
    </I18nProvider>
  );
}

function setup(shifts: Shift[], locale: "en" | "de" = "en", month = "2026-09") {
  localStorage.setItem(DATA_KEY, JSON.stringify({ ...emptyData(), shifts }));
  render(<Harness locale={locale} initial={month} />);
}
function selectDay(n: number) {
  const btn = [...document.querySelectorAll<HTMLButtonElement>(".calendar button")].find(
    (b) => b.querySelector(".cal-num")?.textContent === String(n)
  );
  if (!btn) throw new Error("no day");
  fireEvent.click(btn);
}
const warnings = () =>
  [...document.querySelectorAll('[data-testid="shift-overlaps"] li')].map((li) => li.textContent);
const saved = (): Shift[] =>
  (JSON.parse(localStorage.getItem(DATA_KEY) ?? "{}") as { shifts: Shift[] }).shifts;

describe("overlap warnings on the Shifts page (SL-29)", () => {
  it("warns on both shifts after adding a duplicate, then clears after fixing, deleting and restoring", () => {
    setup([]);
    selectDay(10);
    const custom = screen.getByRole("button", { name: /\+ Custom/ });
    fireEvent.click(custom);
    expect(warnings()).toEqual([]);
    fireEvent.click(custom);
    const text = "Overlaps the shift on 10 September 2026, 08:00-16:00 (480 min). This time is counted twice.";
    expect(warnings()).toEqual([text, text]);
    expect(saved()).toHaveLength(2);

    const second = saved()[1]!;
    fireEvent.change(document.getElementById(second.id + "-e")!, { target: { value: "20:00" } });
    fireEvent.change(document.getElementById(second.id + "-s")!, { target: { value: "16:00" } });
    expect(warnings()).toEqual([]);

    fireEvent.change(document.getElementById(second.id + "-s")!, { target: { value: "15:00" } });
    expect(warnings()).toHaveLength(2);

    fireEvent.click(screen.getAllByRole("button", { name: "Delete this shift" })[1]!);
    expect(warnings()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(warnings()).toHaveLength(2);
  });

  it("shows a night shift from the previous month in German", () => {
    const night = shift("n", "2026-08-31", "22:00", "06:00");
    const morning = shift("m", "2026-09-01", "05:00", "09:00");
    setup([night, morning], "de");
    selectDay(1);
    expect(warnings()).toEqual([
      "Überschneidet sich mit der Schicht am 31. August 2026, 22:00-06:00 (60 min). Diese Zeit wird doppelt gezählt.",
    ]);
    expect(saved()).toEqual([night, morning]);
  });
});
