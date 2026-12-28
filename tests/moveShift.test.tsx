// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "@/App";
import { I18nProvider } from "@/i18n";
import { emptyData, type Shift } from "@/lib/model";
import { DATA_KEY } from "@/lib/storage";
import { DataProvider } from "@/state/DataContext";
import { ThemeProvider } from "@/state/ThemeContext";

beforeEach(() => {
  localStorage.clear();
  window.scrollTo = () => {};
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const base: Shift = {
  id: "s1",
  date: "2026-09-10",
  start: "08:00",
  end: "16:00",
  breaks: [
    { start: "10:00", minutes: 15 },
    { start: "12:00", minutes: 30 },
  ],
  kind: "custom",
  note: "keep this note",
};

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

function setup(shifts: Shift[], locale: "en" | "de" = "en") {
  localStorage.setItem(DATA_KEY, JSON.stringify({ ...emptyData(), shifts }));
  window.history.replaceState(null, "", "/?month=" + shifts[0]!.date.slice(0, 7) + "#shifts");
  const view = renderApp(locale);
  selectDay(Number(shifts[0]!.date.slice(8)));
  return view;
}

function dayButton(n: number) {
  const btn = [...document.querySelectorAll<HTMLButtonElement>(".calendar button")].find(
    (b) => b.querySelector(".cal-num")?.textContent === String(n)
  );
  if (!btn) throw new Error("no day " + n);
  return btn;
}
function selectDay(n: number) {
  fireEvent.click(dayButton(n));
}
const saved = (): Shift[] =>
  (JSON.parse(localStorage.getItem(DATA_KEY) ?? "{}") as { shifts: Shift[] }).shifts;

function editor(id = "s1") {
  const el = document.getElementById(id + "-move-summary")!.closest("details")!;
  const box = el.closest<HTMLElement>(".shift-edit")!;
  return {
    box,
    details: el,
    summary: document.getElementById(id + "-move-summary")!,
    input: document.getElementById(id + "-move-date") as HTMLInputElement,
    button: within(el).getByRole("button", { hidden: true }) as HTMLButtonElement,
  };
}
function move(date: string, id = "s1") {
  const e = editor(id);
  e.details.open = true;
  fireEvent.change(e.input, { target: { value: date } });
  fireEvent.click(e.button);
}
const worked = () => document.querySelector(".kpis .kpi strong")?.textContent;
const warnings = () =>
  [...document.querySelectorAll('[data-testid="shift-overlaps"] li')].map((li) => li.textContent);

describe("move a shift to another date (SL-30)", () => {
  it("moves within a month, keeps every other field and focuses the collapsed section", () => {
    setup([base]);
    const e = editor();
    expect(e.details.open).toBe(false);
    expect(e.summary.textContent).toBe("Move to another date");
    expect(e.input.value).toBe("2026-09-10");
    expect(e.input.min).toBe("2000-01-01");
    expect(e.input.max).toBe("2099-12-31");
    expect(within(e.box).getByLabelText("New date")).toBe(e.input);
    const addBreak = within(e.box).getByRole("button", { name: "Add break" });
    expect(addBreak.compareDocumentPosition(e.details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    move("2026-09-20");

    expect(saved()).toEqual([{ ...base, date: "2026-09-20" }]);
    expect(dayButton(20).getAttribute("aria-pressed")).toBe("true");
    expect(dayButton(10).querySelectorAll(".chip")).toHaveLength(0);
    expect(window.location.search).toBe("?month=2026-09");
    const after = editor();
    expect(after.details.open).toBe(false);
    expect(document.activeElement).toBe(after.summary);
    expect(after.input.value).toBe("2026-09-20");
    expect(after.button.disabled).toBe(true);
    const status = screen.getByTestId("shift-moved");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toBe("Shift moved to 20 September 2026.");
    expect(worked()).toBe("7,25 h");

    move("2026-09-21");
    expect(saved()).toEqual([{ ...base, date: "2026-09-21" }]);
    expect(document.activeElement).toBe(editor().summary);
  });

  it("moves across a month and a year boundary and updates the URL and monthly hours", () => {
    const night: Shift = {
      ...base,
      date: "2026-11-30",
      start: "22:00",
      end: "06:00",
      breaks: [{ start: "02:00", minutes: 30 }],
      kind: "N",
    };
    setup([night]);
    move("2026-12-31");
    expect(window.location.search).toBe("?month=2026-12");
    expect(dayButton(31).getAttribute("aria-pressed")).toBe("true");
    expect(saved()).toEqual([{ ...night, date: "2026-12-31" }]);

    move("2027-01-01");
    expect(window.location.search).toBe("?month=2027-01");
    expect(screen.getByRole("heading", { level: 2 }).textContent).toMatch(/January 2027/i);
    expect(dayButton(1).getAttribute("aria-pressed")).toBe("true");
    expect(saved()).toEqual([{ ...night, date: "2027-01-01" }]);
    expect(worked()).toBe("7,50 h");
    expect(document.activeElement).toBe(editor().summary);
    expect(editor().details.open).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /previous month/i }));
    expect(worked()).toBe("0,00 h");
    fireEvent.click(screen.getByRole("button", { name: /previous month/i }));
    expect(worked()).toBe("0,00 h");
  });

  it("disables Move for empty, invalid, out-of-range and unchanged dates", () => {
    setup([base]);
    const e = editor();
    e.details.open = true;
    expect(e.button.disabled).toBe(true);
    for (const value of [
      "",
      "2026-09-10",
      "2026-02-30",
      "2027-02-29",
      "2026-13-01",
      "1999-12-31",
      "2100-01-01",
      "not a date",
    ]) {
      // Use a text input so the component itself receives values a date input would discard.
      e.input.type = "text";
      fireEvent.change(e.input, { target: { value } });
      expect(e.button.disabled, value).toBe(true);
      fireEvent.click(e.button);
      expect(saved()).toEqual([base]);
    }
    for (const value of ["2000-01-01", "2028-02-29", "2099-12-31"]) {
      fireEvent.change(e.input, { target: { value } });
      expect(e.button.disabled, value).toBe(false);
    }
    expect(screen.getByTestId("shift-moved").textContent).toBe("");
  });

  it("keeps destination shifts and recalculates overlap warnings in both months", () => {
    const sourceOther: Shift = { ...base, id: "s2", start: "14:00", end: "18:00", breaks: [], note: "source" };
    const destination: Shift = {
      ...base,
      id: "s3",
      date: "2026-10-05",
      start: "12:00",
      end: "20:00",
      breaks: [],
      note: "destination",
    };
    setup([base, sourceOther, destination]);
    expect(warnings()).toHaveLength(2);

    move("2026-10-05");

    expect(saved()).toHaveLength(3);
    expect(saved()).toContainEqual(sourceOther);
    expect(saved()).toContainEqual(destination);
    expect(saved()).toContainEqual({ ...base, date: "2026-10-05" });
    expect(warnings()).toEqual([
      "Overlaps the shift on 5 October 2026, 12:00-20:00 (240 min). This time is counted twice.",
      "Overlaps the shift on 5 October 2026, 08:00-16:00 (240 min). This time is counted twice.",
    ]);
    expect(document.activeElement).toBe(editor().summary);

    fireEvent.click(screen.getByRole("button", { name: /previous month/i }));
    selectDay(10);
    expect(warnings()).toEqual([]);
  });

  it("persists the moved shift after a reload and shows German text", () => {
    const view = setup([base], "de");
    const e = editor();
    expect(e.summary.textContent).toBe("Auf anderes Datum verschieben");
    expect(within(e.box).getByLabelText("Neues Datum")).toBe(e.input);
    expect(e.button.textContent).toBe("Verschieben");
    move("2026-10-02");
    expect(screen.getByTestId("shift-moved").textContent).toBe("Schicht auf 2. Oktober 2026 verschoben.");
    view.unmount();

    renderApp("de");
    selectDay(2);
    expect(editor().input.value).toBe("2026-10-02");
    expect((document.getElementById("s1-note") as HTMLInputElement).value).toBe("keep this note");
    expect(saved()).toEqual([{ ...base, date: "2026-10-02" }]);
    selectDay(10);
    expect(document.querySelectorAll(".shift-edit")).toHaveLength(0);
  });
});
