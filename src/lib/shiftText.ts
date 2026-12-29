import { SHIFT_PRESETS } from "@/rules/defaults";
import { cents, paidCats, ratesForDate, workedMinutes } from "./calc";
import { eur, hours } from "./format";
import type { Settings, Shift } from "./model";

export type ShiftTextLocale = "de" | "en";

const LABELS: Record<
  ShiftTextLocale,
  {
    custom: string;
    worked: string;
    base: string;
    night: string;
    sunday: string;
    holiday: string;
    total: string;
  }
> = {
  de: {
    custom: "Eigene Schicht",
    worked: "Gearbeitet",
    base: "Grundlohn",
    night: "Nachtzuschlag",
    sunday: "Sonntagszuschlag",
    holiday: "Feiertagszuschlag",
    total: "Brutto gesamt",
  },
  en: {
    custom: "Custom shift",
    worked: "Worked",
    base: "Base pay",
    night: "Night premium",
    sunday: "Sunday premium",
    holiday: "Holiday premium",
    total: "Gross total",
  },
};

export interface ShiftPayBreakdown {
  workedMin: number;
  nightMin: number;
  sundayMin: number;
  holidayMin: number;
  basePay: number;
  nightPay: number;
  sundayPay: number;
  holidayPay: number;
  total: number;
}

export function computeShiftPay(shift: Shift, settings: Settings): ShiftPayBreakdown {
  let workedMin = 0;
  let nightMin = 0;
  let sundayMin = 0;
  let holidayMin = 0;
  let baseSum = 0;
  let nightSum = 0;
  let sundaySum = 0;
  let holidaySum = 0;

  for (const m of workedMinutes(shift, settings)) {
    const rt = ratesForDate(settings, m.date);
    workedMin++;
    baseSum += rt.withBz / 60;
    for (const c of paidCats(m, settings)) {
      const sur = settings.surchargeRounding === "amount" ? rt.surchargeExact[c] : rt.surcharge[c];
      if (c === "night") {
        nightMin++;
        nightSum += sur / 60;
      } else if (c === "sunday") {
        sundayMin++;
        sundaySum += sur / 60;
      } else {
        holidayMin++;
        holidaySum += sur / 60;
      }
    }
  }

  const basePay = cents(baseSum);
  const nightPay = cents(nightSum);
  const sundayPay = cents(sundaySum);
  const holidayPay = cents(holidaySum);
  const total = cents(basePay + nightPay + sundayPay + holidayPay);

  return { workedMin, nightMin, sundayMin, holidayMin, basePay, nightPay, sundayPay, holidayPay, total };
}

export function formatShiftText(
  shift: Shift,
  settings: Settings,
  locale: ShiftTextLocale = "de"
): string {
  const l = LABELS[locale];
  const bd = computeShiftPay(shift, settings);
  const kindLabel = shift.kind === "custom" ? l.custom : SHIFT_PRESETS[shift.kind].label;

  const lines: string[] = [
    `${shift.date} · ${shift.start}–${shift.end} (${kindLabel})`,
    `${l.worked}: ${hours(bd.workedMin)} h`,
    `${l.base}: ${eur(bd.basePay)}`,
  ];

  if (bd.nightMin > 0) {
    lines.push(`${l.night}: ${hours(bd.nightMin)} h · ${eur(bd.nightPay)}`);
  }
  if (bd.sundayMin > 0) {
    lines.push(`${l.sunday}: ${hours(bd.sundayMin)} h · ${eur(bd.sundayPay)}`);
  }
  if (bd.holidayMin > 0) {
    lines.push(`${l.holiday}: ${hours(bd.holidayMin)} h · ${eur(bd.holidayPay)}`);
  }

  lines.push(`${l.total}: ${eur(bd.total)}`);
  return lines.join("\n");
}
