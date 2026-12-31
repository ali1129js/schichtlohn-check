import type { ParsedPayslip } from "@/import/parser";
import { ENTGELTGRUPPEN, etvRate, BZ_CHEMIE_STEPS, bzGroup, type Entgeltgruppe } from "@/rules/defaults";
import { ETV_TABLES } from "@/rules/defaults";
import type { Settings } from "./model";

export interface TariffMatch {
  eg: Entgeltgruppe;
  rate: number;
  /** base rate, or a published rate including the Erfahrungszuschlag */
  kind: "base" | "experience";
}

function cents(n: number): number {
  return Math.round(n * 100);
}

/** Tariff groups whose rate for the payslip month equals the detected base rate. */
export function matchTariffGroups(baseRate: number, month: string | undefined): TariffMatch[] {
  const day = (month && /^\d{4}-\d{2}$/.test(month) ? month : new Date().toISOString().slice(0, 7)) + "-01";
  const table = ETV_TABLES.find((t) => t.validFrom <= day && (t.validTo === null || t.validTo >= day));
  if (!table) return [];
  const out: TariffMatch[] = [];
  for (const eg of ENTGELTGRUPPEN) {
    const rate = etvRate(eg, day);
    if (rate !== null && cents(rate) === cents(baseRate)) out.push({ eg, rate, kind: "base" });
    const exp = table.experience?.[eg];
    if (!exp) continue;
    for (const value of [exp.pct15, exp.pct30, exp.allowance]) {
      if (cents(value) === cents(baseRate) && !out.some((m) => m.eg === eg && m.kind === "experience")) {
        out.push({ eg, rate: value, kind: "experience" });
      }
    }
  }
  return out;
}

/** A printed Entgeltgruppe that only says "2" can be 2a or 2b. */
export function ambiguousEg2(parsed: ParsedPayslip): boolean {
  const info = parsed.info.find((i) => /entgeltgruppe|^eg$/i.test(i.label.trim()));
  if (!info) return false;
  return /(?:^|\b)(?:eg\s*)?2\b(?!\s*[ab])/i.test(info.value.trim()) && !/2[ab]/i.test(info.value);
}

export interface BzStepMatch {
  eg: Entgeltgruppe;
  fromMonths: number;
  pct: number;
}

/** Branchenzuschlag steps whose percentage of the base rate matches the detected BZ rate. */
export function matchBzSteps(baseRate: number, bzRate: number, eg: Settings["eg"]): BzStepMatch[] {
  if (baseRate <= 0 || bzRate <= 0) return [];
  const pct = (bzRate / baseRate) * 100;
  const groups = eg === "custom" ? ENTGELTGRUPPEN : [eg];
  const out: BzStepMatch[] = [];
  for (const group of groups) {
    for (const step of BZ_CHEMIE_STEPS) {
      const stepPct = step.pct[bzGroup(group)];
      if (Math.abs(stepPct - pct) < 0.6 && !out.some((m) => m.fromMonths === step.fromMonths && m.pct === stepPct)) {
        out.push({ eg: group, fromMonths: step.fromMonths, pct: stepPct });
      }
    }
  }
  return out;
}
