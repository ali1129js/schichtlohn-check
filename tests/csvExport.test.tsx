// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n";
import { computeShiftRows, escapeCsvCell, shiftsToCsv } from "@/lib/csvExport";
import { defaultSettings, type Shift } from "@/lib/model";
import { DataPage } from "@/pages/DataPage";
import { DataProvider } from "@/state/DataContext";

const sampleShifts: Shift[] = [
  {
    id: "s-1",
    date: "2026-03-10",
    start: "22:00",
    end: "06:00",
    breaks: [{ start: "02:00", minutes: 30 }],
    kind: "N",
    note: '=SUM(A1:A2); "night"',
  },
  {
    id: "s-2",
    date: "2026-03-09",
    start: "06:00",
    end: "14:00",
    breaks: [{ start: "10:00", minutes: 30 }],
    kind: "F",
    note: "+normal",
  },
];

describe("csvExport", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("escapes semicolons, quotes, newlines and neutralizes spreadsheet formulas", () => {
    expect(escapeCsvCell("plain")).toBe("plain");
    expect(escapeCsvCell("a;b")).toBe('"a;b"');
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvCell("=CMD()")).toBe("'=CMD()");
    expect(escapeCsvCell("+1+2")).toBe("'+1+2");
    expect(escapeCsvCell("-10")).toBe("'-10");
    expect(escapeCsvCell("@SUM")).toBe("'@SUM");
    expect(escapeCsvCell('=1;2"')).toBe("\"'=1;2\"\"\"");
  });

  it("computes sorted shift rows and serializes semicolon-delimited CSV with BOM", () => {
    const settings = defaultSettings();
    const rows = computeShiftRows(sampleShifts, settings);
    expect(rows.map((r) => r.date)).toEqual(["2026-03-09", "2026-03-10"]);
    expect(rows[0]!.workedHours).toBe("7.50");
    expect(rows[1]!.workedHours).toBe("7.50");
    expect(Number(rows[1]!.nightHours)).toBeGreaterThan(0);

    const csv = shiftsToCsv(sampleShifts, settings);
    expect(csv.startsWith("\uFEFFDate;Start;End;Kind;")).toBe(true);
    const lines = csv.slice(1).trim().split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain("'+normal");
    expect(lines[2]).toContain("\"'=SUM(A1:A2); \"\"night\"\"\"");
  });

  it("triggers a CSV Blob download from DataPage", () => {
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:shifts-csv");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    render(
      <I18nProvider>
        <DataProvider>
          <DataPage month="2026-03" />
        </DataProvider>
      </I18nProvider>,
    );

    const btn = screen.getByRole("button", { name: "Schichten als CSV exportieren" });
    fireEvent.click(btn);

    expect(createUrl).toHaveBeenCalledTimes(1);
    const blob = createUrl.mock.calls[0]![0] as Blob;
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe("text/csv;charset=utf-8");
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });
});
