import { BZ_CHEMIE_CAP, BZ_CHEMIE_INTERRUPTION, BZ_CHEMIE_STEPS, bzGroup, bzPercentFor, type Entgeltgruppe } from "@/rules/defaults";
import { addDays, type ISODate } from "./time";

export interface Interruption {
  from: ISODate;
  to: ISODate;
}

const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

function daysInYearMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function diffDaysInclusive(from: ISODate, to: ISODate): number {
  if (to < from) return 0;
  const [y1, m1, d1] = from.split("-").map(Number) as [number, number, number];
  const [y2, m2, d2] = to.split("-").map(Number) as [number, number, number];
  const ms = Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1);
  return Math.round(ms / 86_400_000) + 1;
}

/**
 * Adds calendar months following BGB § 188 (2)-(3):
 * - If the start day exists in the target month (e.g. 15.01 + 3m -> 15.04), that date completes the period.
 * - If the start day exceeds the target month's last day (e.g. 31.01 + 1m -> Feb has 28 days),
 *   the period ends at the end of that month, so the completed-month date is the 1st of the next month (01.03).
 */
export function addCalendarMonths(start: ISODate, months: number): ISODate {
  if (months <= 0) return start;
  const [y, m, d] = start.split("-").map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + months;
  const ty = Math.floor(total / 12);
  const tm = (total % 12) + 1;
  const last = daysInYearMonth(ty, tm);
  if (d <= last) {
    return `${ty}-${String(tm).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  const endOfTarget = `${ty}-${String(tm).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
  return addDays(endOfTarget, 1);
}

/** True when an interruption [from, to] (inclusive) exceeds the pause threshold (default 3 calendar months). */
export function isLongInterruption(inter: Interruption): boolean {
  const limitEnd = addDays(addCalendarMonths(inter.from, BZ_CHEMIE_INTERRUPTION.pauseUpToMonths), -1);
  return inter.to > limitEnd;
}

interface EffectiveTimeline {
  /** Assignment start date after any long-interruption restart, shifted forward by excluded short interruption days. */
  shiftedStart: ISODate;
  /** True if targetDate itself lies inside an interruption. */
  inInterruption: boolean;
}

function resolveTimeline(startDate: ISODate, interruptions: readonly Interruption[], targetDate: ISODate): EffectiveTimeline {
  const sorted = [...interruptions]
    .filter((i) => i.from <= i.to && i.to >= startDate)
    .sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));

  let effectiveStart = startDate;
  let pausedDays = 0;
  let inInterruption = false;

  for (const inter of sorted) {
    if (inter.from > targetDate) break;
    const clampedFrom = inter.from < effectiveStart ? effectiveStart : inter.from;
    if (clampedFrom > inter.to) continue;

    if (targetDate >= clampedFrom && targetDate <= inter.to) {
      inInterruption = true;
    }

    if (isLongInterruption({ from: clampedFrom, to: inter.to })) {
      // Interruption longer than 3 months restarts assignment count after it ends
      if (inter.to < targetDate) {
        effectiveStart = addDays(inter.to, 1);
        pausedDays = 0;
      } else {
        // Currently inside a long interruption: count is 0
        return { shiftedStart: addDays(targetDate, 1), inInterruption: true };
      }
    } else {
      // Short interruption (<= 3 months): exclude its days up to targetDate
      const clampedTo = inter.to < targetDate ? inter.to : targetDate;
      pausedDays += diffDaysInclusive(clampedFrom, clampedTo);
    }
  }

  return { shiftedStart: addDays(effectiveStart, pausedDays), inInterruption };
}

/** Completed assignment months on local date targetDate, applying TV BZ Chemie § 2 (2) interruption rules. */
export function completedMonthsOn(
  startDate: ISODate,
  interruptions: readonly Interruption[],
  targetDate: ISODate,
): number {
  if (targetDate < startDate) return 0;
  const { shiftedStart } = resolveTimeline(startDate, interruptions, targetDate);
  if (targetDate < shiftedStart) return 0;
  let k = 0;
  while (k < 240 && addCalendarMonths(shiftedStart, k + 1) <= targetDate) {
    k++;
  }
  return k;
}

export interface NextBzStep {
  fromMonths: number;
  pct: number;
  date: ISODate;
}

/** Next upcoming Branchenzuschlag step after targetDate, or null if already on the highest step. */
export function nextBzStepOn(
  eg: Entgeltgruppe,
  startDate: ISODate,
  interruptions: readonly Interruption[],
  targetDate: ISODate,
): NextBzStep | null {
  const currentMonths = completedMonthsOn(startDate, interruptions, targetDate);
  const next = BZ_CHEMIE_STEPS.find((s) => s.fromMonths > currentMonths);
  if (!next) return null;

  // Walk from targetDate forward using the timeline; also account for any future short interruptions before the step date.
  const { shiftedStart } = resolveTimeline(startDate, interruptions, targetDate);
  let candidate = addCalendarMonths(shiftedStart, next.fromMonths);

  // If any planned interruption starts between targetDate and candidate, re-evaluate using interruptions up to candidate
  for (let guard = 0; guard < 10; guard++) {
    const m = completedMonthsOn(startDate, interruptions, candidate);
    if (m >= next.fromMonths) break;
    const tl = resolveTimeline(startDate, interruptions, candidate);
    const updated = addCalendarMonths(tl.shiftedStart, next.fromMonths);
    if (updated === candidate) break;
    candidate = updated;
  }

  return {
    fromMonths: next.fromMonths,
    pct: next.pct[bzGroup(eg)],
    date: candidate,
  };
}

export interface BzCapResult {
  uncappedBz: number;
  bz: number;
  capped: boolean;
  /** Maximum total hourly pay (base + BZ) allowed under § 2 (5) TV BZ Chemie. */
  capTotalHourly: number;
  /** Discount percentage applied to comparable pay (10 % before 15 months, 0 % from 15 months). */
  discountPct: number;
}

/**
 * Limits the Branchenzuschlag according to § 2 (5) TV BZ Chemie:
 * - Before 15 completed months: base + BZ <= comparableHourlyPay * (1 - 10 %)
 * - From 15 completed months: base + BZ <= comparableHourlyPay (100 %)
 * The base ETV rate is never reduced, so bz >= 0.
 */
export function applyBzCap(
  baseRate: number,
  uncappedBz: number,
  comparableHourlyPay: number,
  completedMonths: number,
): BzCapResult {
  const discountPct =
    completedMonths >= BZ_CHEMIE_CAP.fromMonths
      ? BZ_CHEMIE_CAP.fromDiscountPct
      : BZ_CHEMIE_CAP.beforeDiscountPct;
  const capTotalHourly = cents(comparableHourlyPay * (1 - discountPct / 100));
  const maxBz = Math.max(0, cents(capTotalHourly - baseRate));
  const bz = Math.min(uncappedBz, maxBz);
  return {
    uncappedBz,
    bz,
    capped: bz < uncappedBz - 1e-9,
    capTotalHourly,
    discountPct,
  };
}

/** Effective BZ percentage on targetDate from assignment start and interruptions. */
export function bzPercentOnDate(
  eg: Entgeltgruppe,
  startDate: ISODate,
  interruptions: readonly Interruption[],
  targetDate: ISODate,
): { months: number; pct: number } {
  const months = completedMonthsOn(startDate, interruptions, targetDate);
  return { months, pct: bzPercentFor(eg, months) };
}
