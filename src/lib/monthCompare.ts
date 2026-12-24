import { calcMonth, cents } from "./calc";
import { shiftMonth } from "./format";
import type { Payslip, Settings, Shift } from "./model";

export interface MonthCompare {
  /** the month shown on PayPage */
  month: string;
  /** the calendar month before it, crossing the January/December boundary */
  previousMonth: string;
  /** worked hours (breaks excluded) of each month */
  hours: number;
  previousHours: number;
  /** hours minus previousHours */
  hoursDiff: number;
  /** gross total of each month, as shown on PayPage */
  gross: number;
  previousGross: number;
  /** gross minus previousGross */
  grossDiff: number;
}

/**
 * SL-21: compares worked hours and gross pay of the given month with the previous calendar month.
 * Both months use calcMonth with the same payslip inputs PayPage uses for that month
 * (Tarifurlaub and AZK payout hours), so each side matches that month's page.
 */
export function compareWithPreviousMonth(
  shifts: Shift[],
  payslips: Record<string, Payslip>,
  month: string,
  st: Settings,
): MonthCompare {
  const previousMonth = shiftMonth(month, -1);
  const calc = (m: string) => {
    const vacation = payslips[m]?.lines.tarifurlaub?.hours ?? 0;
    const payout = payslips[m]?.lines.freizeit?.hours ?? 0;
    return calcMonth(shifts, m, st, vacation, payout);
  };
  const cur = calc(month);
  const prev = calc(previousMonth);
  const hours = Math.round((cur.hours.worked / 60) * 100) / 100;
  const previousHours = Math.round((prev.hours.worked / 60) * 100) / 100;
  return {
    month,
    previousMonth,
    hours,
    previousHours,
    hoursDiff: Math.round((hours - previousHours) * 100) / 100,
    gross: cents(cur.total),
    previousGross: cents(prev.total),
    grossDiff: cents(cents(cur.total) - cents(prev.total)),
  };
}
