// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n";
import { monthCsvFilename, shiftsOfMonth, shiftsToCsv } from "@/lib/csvExport";
import { defaultSettings, emptyData, type Shift } from "@/lib/model";
import { DATA_KEY } from "@/lib/storage";
import { DataPage } from "@/pages/DataPage";
import { DataProvider } from "@/state/DataContext";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const shifts: Shift[] = [
  { id: "a", date: "2026-02-27", start: "06:00", end: "14:00", breaks: [], kind: "F" },
  { id: "b", date: "2026-03-10", start: "22:00", end: "06:00", breaks: [{ start: "02:00", minutes: 30 }], kind: "N", note: "night; late" },
  { id: "c", date: "2026-03-02", start: "06:00", end: "14:00", breaks: [], kind: "F" },
  { id: "d", date: "2026-04-01", start: "14:00", end: "22:00", breaks: [], kind: "S" },
  { id: "e", date: "2027-03-05", start: "06:00", end: "14:00", breaks: [], kind: "F" },
];

function seed(list: Shift[]) {
  localStorage.setItem(DATA_KEY, JSON.stringify({ ...emptyData(), shifts: list }));
}

function renderData(month: string, locale: "en" | "de" = "en") {
  return render(
    <I18nProvider initialLocale={locale}>
      <DataProvider>
        <DataPage month={month} />
      </DataProvider>
    </I18nProvider>,
  );
}

describe("shiftsOfMonth (SL-25)", () => {
  it("keeps only shifts whose date is in the given month and year", () => {
    expect(shiftsOfMonth(shifts, "2026-03").map((s) => s.id)).toEqual(["b", "c"]);
    expect(shiftsOfMonth(shifts, "2027-03").map((s) => s.id)).toEqual(["e"]);
    expect(shiftsOfMonth(shifts, "2026-05")).toEqual([]);
  });

  it("does not mutate the input and the month CSV matches the full export format", () => {
    const before = structuredClone(shifts);
    const csv = shiftsToCsv(shiftsOfMonth(shifts, "2026-03"), defaultSettings());
    expect(shifts).toEqual(before);
    const lines = csv.slice(1).trim().split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe("Date;Start;End;Kind;BreakMin;WorkedHours;NormalHours;NightHours;SundayHours;HolidayHours;BaseRate;GrossPay;Note");
    expect(lines[1]).toMatch(/^2026-03-02;/);
    expect(lines[2]).toMatch(/^2026-03-10;/);
    expect(lines[2]).toContain('"night; late"');
    expect(csv).not.toContain("2026-02-27");
  });

  it("builds the month file name", () => {
    expect(monthCsvFilename("2026-03")).toBe("schichtlohn-shifts-2026-03.csv");
  });
});

describe("Data page month CSV button (SL-25)", () => {
  it("downloads only the active month as schichtlohn-shifts-YYYY-MM.csv (English label)", async () => {
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:month-csv");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    let downloadName = "";
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloadName = this.download;
    });
    seed(shifts);
    renderData("2026-03", "en");
    const btn = screen.getByRole("button", { name: "CSV for March 2026 only" });
    expect((btn as HTMLButtonElement).disabled).toBe(false);
    const all = screen.getByRole("button", { name: "Export shifts as CSV" });
    expect(all.nextElementSibling).toBe(btn);

    fireEvent.click(btn);
    expect(createUrl).toHaveBeenCalledTimes(1);
    const blob = createUrl.mock.calls[0]![0] as Blob;
    expect(blob.type).toBe("text/csv;charset=utf-8");
    // Blob.text() drops the leading BOM, so compare without it.
    const expected = shiftsToCsv(shiftsOfMonth(shifts, "2026-03"), defaultSettings()).replace(/^\uFEFF/, "");
    expect(await blob.text()).toBe(expected);
    expect(expected).toContain("2026-03-10;");
    expect(downloadName).toBe("schichtlohn-shifts-2026-03.csv");
  });

  it("shows the German label and is disabled when the active month has no shifts", () => {
    seed(shifts);
    renderData("2026-05", "de");
    const btn = screen.getByRole("button", { name: "CSV nur Mai 2026" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
  });

  it("is disabled when there are no shifts at all", () => {
    renderData("2026-03", "en");
    expect((screen.getByRole("button", { name: "CSV for March 2026 only" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
