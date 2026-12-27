import { shiftInterval } from "./calc";
import type { Shift } from "./model";
import { MIN } from "./time";

export interface ShiftOverlap {
  other: Shift;
  minutes: number;
}

/** SL-29: other saved shifts whose full time range overlaps this shift. Breaks do not split a shift. */
export function shiftOverlaps(shift: Shift, shifts: readonly Shift[]): ShiftOverlap[] {
  const own = shiftInterval(shift);
  const found: (ShiftOverlap & { start: number; order: number })[] = [];
  shifts.forEach((other, order) => {
    if (other.id === shift.id) return;
    const interval = shiftInterval(other);
    const overlap = Math.min(own.endUtc, interval.endUtc) - Math.max(own.startUtc, interval.startUtc);
    if (overlap > 0) {
      found.push({ other, minutes: Math.round(overlap / MIN), start: interval.startUtc, order });
    }
  });
  found.sort((a, b) => a.start - b.start || a.order - b.order);
  return found.map(({ other, minutes }) => ({ other, minutes }));
}
