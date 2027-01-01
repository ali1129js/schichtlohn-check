import { calcMonth, contractMonthHours } from "./calc";
import type { AppData, AzkAccount, AzkCorrection } from "./model";

const round2 = (n: number) => Math.round(n * 100) / 100;

export function addMonths(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const idx = y! * 12 + (m! - 1) + delta;
  const yy = Math.floor(idx / 12);
  const mm = (idx % 12) + 1;
  return `${String(yy).padStart(4, "0")}-${String(mm).padStart(2, "0")}`;
}

export function monthOfDate(date: string): string {
  return date.slice(0, 7);
}

export const emptyAzk = (): AzkAccount => ({
  openingBalance: null,
  startMonth: null,
  confirmedMonths: [],
  corrections: [],
});

export function azkEnabled(azk: AzkAccount | undefined): azk is AzkAccount & { openingBalance: number; startMonth: string } {
  return !!azk && azk.openingBalance !== null && azk.startMonth !== null;
}

export type MissingKind = "shifts" | "payslip" | "both";

export interface AzkRow {
  month: string;
  worked: number;
  contractHours: number;
  payout: number;
  correctionHours: number;
  /** calculated balance at the end of the month; null when the running calculation has stopped */
  calculated: number | null;
  payslipBalance: number | null;
  difference: number | null;
  mismatch: boolean;
  missing: boolean;
  missingKind: MissingKind | null;
  confirmed: boolean;
  /** true when this month or an earlier month stopped the running calculation */
  blocked: boolean;
  overLimit: boolean;
}

export interface AzkLedger {
  enabled: boolean;
  openingBalance: number | null;
  startMonth: string | null;
  rows: AzkRow[];
  stoppedAt: string | null;
  limit: number;
}

function hasShifts(data: AppData, month: string): boolean {
  return data.shifts.some((s) => s.date.startsWith(month));
}

function latestMonth(data: AppData, viewed: string, start: string): string {
  let latest = viewed > start ? viewed : start;
  for (const s of data.shifts) {
    const m = monthOfDate(s.date);
    if (m > latest) latest = m;
  }
  for (const m of Object.keys(data.payslips)) {
    if (m > latest) latest = m;
  }
  for (const c of data.azk?.corrections ?? []) {
    const m = monthOfDate(c.date);
    if (m > latest) latest = m;
  }
  return latest;
}

/**
 * Running Arbeitszeitkonto.
 * The opening balance is the balance at the start of the starting month.
 * Each month: previous balance + worked hours − contractual hours − Freizeitauszahlung hours + corrections dated in that month.
 */
export function buildAzkLedger(data: AppData, viewedMonth: string, limit: number): AzkLedger {
  const azk = data.azk ?? emptyAzk();
  if (!azkEnabled(azk)) {
    return { enabled: false, openingBalance: azk.openingBalance, startMonth: azk.startMonth, rows: [], stoppedAt: null, limit };
  }
  const start = azk.startMonth;
  const end = latestMonth(data, viewedMonth, start);
  const confirmed = new Set(azk.confirmedMonths);
  const rows: AzkRow[] = [];
  let balance = azk.openingBalance;
  let stoppedAt: string | null = null;
  const contractHours = contractMonthHours(data.settings.weeklyHours);

  for (let month = start; month <= end; month = addMonths(month, 1)) {
    const shiftsPresent = hasShifts(data, month);
    const payslip = data.payslips[month];
    const payslipPresent = payslip !== undefined;
    const corrections = azk.corrections.filter((c) => monthOfDate(c.date) === month);
    const correctionHours = round2(corrections.reduce((sum, c) => sum + c.hours, 0));
    let missingKind: MissingKind | null = null;
    if (!shiftsPresent && !payslipPresent) missingKind = "both";
    else if (!shiftsPresent) missingKind = "shifts";
    else if (!payslipPresent) missingKind = "payslip";
    const missing = missingKind !== null;
    const isConfirmed = confirmed.has(month);
    const resolved = !missing || isConfirmed || corrections.length > 0;

    const payout = payslip?.lines.freizeit?.hours ?? 0;
    const vacation = payslip?.lines.tarifurlaub?.hours ?? 0;
    const worked = calcMonth(data.shifts, month, data.settings, vacation, payout).hours.worked / 60;
    const payslipBalance = payslip?.azkSaldo ?? null;

    if (stoppedAt === null && missing && !resolved) stoppedAt = month;
    const blocked = stoppedAt !== null;

    let calculated: number | null = null;
    let difference: number | null = null;
    let mismatch = false;
    if (!blocked) {
      balance = round2(balance + worked - contractHours - payout + correctionHours);
      calculated = balance;
      if (payslipBalance !== null) {
        difference = round2(calculated - payslipBalance);
        mismatch = Math.abs(difference) > 0.25;
      }
    }

    const overLimit =
      (calculated !== null && calculated > limit) || (payslipBalance !== null && payslipBalance > limit);

    rows.push({
      month,
      worked: round2(worked),
      contractHours,
      payout: round2(payout),
      correctionHours,
      calculated,
      payslipBalance,
      difference,
      mismatch,
      missing,
      missingKind,
      confirmed: isConfirmed,
      blocked,
      overLimit,
    });
  }

  return {
    enabled: true,
    openingBalance: azk.openingBalance,
    startMonth: start,
    rows,
    stoppedAt,
    limit,
  };
}

export function newCorrectionId(): string {
  return `azk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export type { AzkCorrection };
