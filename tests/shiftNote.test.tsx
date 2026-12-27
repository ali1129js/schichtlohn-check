// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n";
import { emptyData, type Shift } from "@/lib/model";
import { DATA_KEY } from "@/lib/storage";
import { DataPage } from "@/pages/DataPage";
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

function noteInput(label = "Note"): HTMLInputElement {
  return screen.getByLabelText(label) as HTMLInputElement;
}

describe("Optional note on a shift (SL-26)", () => {
  it("shows an empty optional note input with maxlength 200 under the time fields", () => {
    seed([base]);
    renderShifts();
    selectDay(10);
    const input = noteInput();
    expect(input.value).toBe("");
    expect(input.maxLength).toBe(200);
    const grid = document.querySelector(".field-grid")!;
    expect(Boolean(grid.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });

  it("uses the German label Notiz", () => {
    seed([base]);
    renderShifts("de");
    selectDay(10);
    expect(noteInput("Notiz")).toBeTruthy();
  });

  it("saves the typed note on that shift and keeps it after a reload", () => {
    seed([base]);
    const view = renderShifts();
    selectDay(10);
    fireEvent.change(noteInput(), { target: { value: "Training with Sam" } });
    expect(savedShifts()).toEqual([{ ...base, note: "Training with Sam" }]);

    view.unmount();
    renderShifts();
    selectDay(10);
    expect(noteInput().value).toBe("Training with Sam");
  });

  it("removes the note when the input is cleared", () => {
    seed([{ ...base, note: "old note" }]);
    renderShifts();
    selectDay(10);
    expect(noteInput().value).toBe("old note");
    fireEvent.change(noteInput(), { target: { value: "" } });
    const [saved] = savedShifts();
    expect(saved).toEqual(base);
    expect("note" in saved!).toBe(false);
    expect(noteInput().value).toBe("");
  });

  it("keeps the note when the shift is duplicated to the next day", () => {
    seed([base]);
    renderShifts();
    selectDay(10);
    fireEvent.change(noteInput(), { target: { value: "handover" } });
    fireEvent.click(screen.getByRole("button", { name: "Duplicate to next day" }));
    const copy = savedShifts().find((s) => s.id !== "s1");
    expect(copy).toMatchObject({ date: "2026-09-11", note: "handover" });
  });

  it("writes the note into the CSV note column and keeps it in the JSON backup", async () => {
    seed([base]);
    renderShifts();
    selectDay(10);
    fireEvent.change(noteInput(), { target: { value: "night; late" } });
    cleanup();

    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:csv");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    render(
      <I18nProvider initialLocale="en">
        <DataProvider>
          <DataPage month="2026-09" />
        </DataProvider>
      </I18nProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: "Export shifts as CSV" }));
    const blob = createUrl.mock.calls[0]![0] as Blob;
    const csv = await blob.text();
    const [header, row] = csv.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
    expect(header!.toLowerCase()).toContain("note");
    expect(row).toContain('"night; late"');

    const backup = JSON.parse(localStorage.getItem(DATA_KEY) ?? "{}") as { shifts: Shift[] };
    expect(backup.shifts[0]!.note).toBe("night; late");
  });
});
