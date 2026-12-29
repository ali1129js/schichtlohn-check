import { baseRateForDate, paidCats, workedMinutes } from "./calc";
import { computeShiftPay } from "./shiftText";
import type { Settings, Shift } from "./model";

const DELIM = ";";
const FORMULA_PREFIX = /^[=+\-@\t\r]/;

/** Escape a single cell for semicolon-delimited German Excel CSV (RFC 4180 + formula neutralization). */
export function escapeCsvCell(value: string | number): string {
  let s = String(value);
  if (FORMULA_PREFIX.test(s)) {
    s = "'" + s;
  }
  if (s.includes(DELIM) || s.includes('"') || s.includes("\n") || s.includes("\r")) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

export interface ComputedShiftRow {
  date: string;
  start: string;
  end: string;
  kind: Shift["kind"];
  breakMinutes: number;
  workedHours: string;
  normalHours: string;
  nightHours: string;
  sundayHours: string;
  holidayHours: string;
  baseRate: string;
  grossPay: string;
  note: string;
}

function fmtHours(minutes: number): string {
  return (minutes / 60).toFixed(2);
}

/** Compute per-shift worked and surcharge hours for CSV export. */
export function computeShiftRows(shifts: readonly Shift[], settings: Settings): ComputedShiftRow[] {
  const sorted = [...shifts].sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
  return sorted.map((s) => {
    let worked = 0;
    let normal = 0;
    let night = 0;
    let sunday = 0;
    let holiday = 0;
    const seenRates = new Set<string>();
    for (const m of workedMinutes(s, settings)) {
      seenRates.add(baseRateForDate(settings, m.date).toFixed(2));
      worked++;
      const cats = paidCats(m, settings);
      if (cats.length === 0) normal++;
      for (const c of cats) {
        if (c === "night") night++;
        else if (c === "sunday") sunday++;
        else holiday++;
      }
    }
    const breakMinutes = s.breaks.reduce((acc, b) => acc + b.minutes, 0);
    return {
      date: s.date,
      start: s.start,
      end: s.end,
      kind: s.kind,
      breakMinutes,
      workedHours: fmtHours(worked),
      normalHours: fmtHours(normal),
      nightHours: fmtHours(night),
      sundayHours: fmtHours(sunday),
      holidayHours: fmtHours(holiday),
      baseRate: seenRates.size > 0 ? [...seenRates].join("/") : baseRateForDate(settings, s.date).toFixed(2),
      grossPay: computeShiftPay(s, settings).total.toFixed(2),
      note: s.note ?? "",
    };
  });
}

const HEADERS = [
  "Date",
  "Start",
  "End",
  "Kind",
  "BreakMin",
  "WorkedHours",
  "NormalHours",
  "NightHours",
  "SundayHours",
  "HolidayHours",
  "BaseRate",
  "GrossPay",
  "Note",
] as const;

/** Serialize computed shift rows as semicolon-delimited UTF-8 CSV (with BOM for German Excel). */
export function shiftsToCsv(shifts: readonly Shift[], settings: Settings): string {
  const rows = computeShiftRows(shifts, settings);
  const lines = [
    HEADERS.join(DELIM),
    ...rows.map((r) =>
      [
        r.date,
        r.start,
        r.end,
        r.kind,
        r.breakMinutes,
        r.workedHours,
        r.normalHours,
        r.nightHours,
        r.sundayHours,
        r.holidayHours,
        r.baseRate,
        r.grossPay,
        r.note,
      ]
        .map(escapeCsvCell)
        .join(DELIM),
    ),
  ];
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

/** Shifts whose date falls in the given month (YYYY-MM). Order is kept; callers sort as needed. */
export function shiftsOfMonth(shifts: readonly Shift[], month: string): Shift[] {
  return shifts.filter((s) => s.date.slice(0, 7) === month);
}

/** File name for the CSV export of one month, e.g. schichtlohn-shifts-2026-03.csv. */
export function monthCsvFilename(month: string): string {
  return /^\d{4}-\d{2}$/.test(month) ? `schichtlohn-shifts-${month}.csv` : "schichtlohn-shifts-month.csv";
}
