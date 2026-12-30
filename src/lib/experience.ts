import { ERFAHRUNGSZUSCHLAG_RULE, ETV_TABLES, type Entgeltgruppe } from "@/rules/defaults";
import { completedMonthsOn } from "./assignment";
import type { Settings } from "./model";
import type { ISODate } from "./time";

const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export type ExperienceKind = "none" | "pct15" | "pct30" | "allowance";

export interface ExperienceResult {
  kind: ExperienceKind;
  /** Amount added to the hourly base, in EUR. */
  supplement: number;
  /** Base rate after the supplement. */
  resulting: number;
  /** Rule actually applied on this date. */
  rule: "standard" | "transitional";
  /** True when the chosen transitional rule has ended and the standard rule applies. */
  switchedToStandard: boolean;
  employmentMonths: number;
  assignmentMonths: number;
}

const none = (
  base: number,
  rule: "standard" | "transitional",
  switched: boolean,
  employmentMonths = 0,
  assignmentMonths = 0,
): ExperienceResult => ({
  kind: "none",
  supplement: 0,
  resulting: base,
  rule,
  switchedToStandard: switched,
  employmentMonths,
  assignmentMonths,
});

function tableFor(isoDate: ISODate) {
  return ETV_TABLES.find((x) => x.validFrom <= isoDate && (x.validTo === null || isoDate <= x.validTo));
}

function egGroupAllowance(eg: Entgeltgruppe): number {
  const t = ERFAHRUNGSZUSCHLAG_RULE.transitional;
  if (eg === "5" || eg === "6" || eg === "7" || eg === "8" || eg === "9") return t.allowanceEg5to9;
  return t.allowanceEg1to4;
}

/**
 * Erfahrungszuschlag on one local date.
 * Standard § 3: both clocks must be met — 12 calendar months of employment, and 9 / 12 calendar months at the same customer.
 * Transitional former-iGZ allowance: 14 calendar months of employment and 9 calendar months at the same customer, until 30.06.2027.
 * From 01.07.2027 a transitional choice is calculated with the standard rule.
 */
export function experienceOnDate(st: Settings, isoDate: ISODate, base: number): ExperienceResult {
  const chosen = st.experienceRule ?? "standard";
  const transitionalEnded = isoDate >= ERFAHRUNGSZUSCHLAG_RULE.transitional.standardFrom;
  const rule: "standard" | "transitional" = chosen === "transitional" && !transitionalEnded ? "transitional" : "standard";
  const switched = chosen === "transitional" && transitionalEnded;

  if (!st.experienceEnabled || st.eg === "custom" || !st.employmentStart || !st.assignmentStart) {
    return none(base, rule, switched);
  }

  const employmentMonths = completedMonthsOn(st.employmentStart, [], isoDate);
  const assignmentMonths = completedMonthsOn(st.assignmentStart, st.assignmentInterruptions, isoDate);
  const eg = st.eg;
  const table = tableFor(isoDate);
  const published = table?.experience?.[eg];
  const tableRate = table?.rates[eg];
  const usesTable = tableRate !== undefined && Math.abs(tableRate - base) < 0.001;

  if (rule === "transitional") {
    const needEmp = ERFAHRUNGSZUSCHLAG_RULE.transitional.employmentMonths;
    const needAsg = ERFAHRUNGSZUSCHLAG_RULE.transitional.assignmentMonths;
    if (employmentMonths < needEmp || assignmentMonths < needAsg) {
      return none(base, rule, switched, employmentMonths, assignmentMonths);
    }
    const allowance = egGroupAllowance(eg);
    const resulting = usesTable && published ? published.allowance : cents(base + allowance);
    return {
      kind: "allowance",
      supplement: cents(resulting - base),
      resulting,
      rule,
      switchedToStandard: switched,
      employmentMonths,
      assignmentMonths,
    };
  }

  const std = ERFAHRUNGSZUSCHLAG_RULE.standard;
  if (employmentMonths < std.employmentMonths || assignmentMonths < std.assignmentMonths15) {
    return none(base, rule, switched, employmentMonths, assignmentMonths);
  }
  const high = assignmentMonths >= std.assignmentMonths30;
  const pct = high ? std.pct30 : std.pct15;
  const publishedResult = published ? (high ? published.pct30 : published.pct15) : undefined;
  const resulting = usesTable && publishedResult !== undefined ? publishedResult : cents(base * (1 + pct / 100));
  return {
    kind: high ? "pct30" : "pct15",
    supplement: cents(resulting - base),
    resulting,
    rule,
    switchedToStandard: switched,
    employmentMonths,
    assignmentMonths,
  };
}
