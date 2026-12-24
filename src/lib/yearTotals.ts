import { calcMonth, cents } from "./calc";
import type { Payslip, Settings, Shift } from "./model";

/** Months "YYYY-01" .. the given month of the same year, in order. */
export function monthsToDate(month: string): string[] {
  const [year, mm] = month.split("-");
  const last = Math.min(12, Math.max(1, Number(mm) || 1));
  return Array.from({ length: last }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
}

export interface MonthTotalsRow {
  month: string;
  /** worked hours (breaks excluded) */
  hours: number;
  /** gross total of the month, as shown on PayPage */
  gross: number;
  /** Nacht-, Sonntags- and Feiertagszuschlag of the month */
  allowances: number;
}

export interface YearTotals {
  year: string;
  /** first and last month included */
  from: string;
  to: string;
  /** months with at least one worked shift */
  monthsWorked: number;
  hours: number;
  gross: number;
  allowances: number;
  rows: MonthTotalsRow[];
}

const SURCHARGE_KEYS = new Set(["night", "sunday", "holiday"]);

/**
 * Year-to-date totals from January to `month` (inclusive). Each month is calculated with
 * calcMonth using the same payslip inputs PayPage uses for that month (Tarifurlaub and
 * AZK payout hours), so the totals match the monthly pages.
 *
 * Every month from January to `month` is included, exactly as calcMonth shows it on that
 * month's page (with baseHoursMode "contract" an empty month still shows contractual base pay).
 */
export function yearToDateTotals(
  shifts: Shift[],
  payslips: Record<string, Payslip>,
  month: string,
  st: Settings,
): YearTotals {
  const months = monthsToDate(month);
  const rows: MonthTotalsRow[] = [];
  let worked = 0;
  for (const m of months) {
    const vacation = payslips[m]?.lines.tarifurlaub?.hours ?? 0;
    const payout = payslips[m]?.lines.freizeit?.hours ?? 0;
    const r = calcMonth(shifts, m, st, vacation, payout);
    const allowances = r.components
      .filter((c) => SURCHARGE_KEYS.has(c.key))
      .reduce((a, c) => a + c.amount, 0);
    rows.push({ month: m, hours: r.hours.worked / 60, gross: r.total, allowances });
    if (r.hours.worked > 0) worked += 1;
  }
  const sum = (f: (row: MonthTotalsRow) => number) => rows.reduce((a, row) => a + f(row), 0);
  return {
    year: month.slice(0, 4),
    from: months[0] ?? month,
    to: month,
    monthsWorked: worked,
    hours: Math.round(sum((r) => r.hours) * 100) / 100,
    gross: cents(sum((r) => r.gross)),
    allowances: cents(sum((r) => r.allowances)),
    rows,
  };
}
