import { z } from "zod";
import { LOCAL_HOLIDAY_IDS, REGION_IDS } from "./holidays";
import {
  AZK_PAYOUT_BASE,
  BASE_HOURS_MODE,
  BZ_HOURS,
  COMBINE_RULE,
  ENTGELTGRUPPEN,
  etvRate,
  HOLIDAY_PCT,
  NIGHT_PCT,
  NIGHT_WINDOW,
  OVERTIME_BASE,
  OVERTIME_PCT,
  OVERTIME_THRESHOLD_PCT,
  SUNDAY_PCT,
  SURCHARGE_BASE,
  SURCHARGE_ROUNDING,
  WEEKLY_HOURS,
  bzPercentFor,
} from "@/rules/defaults";

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/, "time must be HH:MM");
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD");
const MONTH = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "month must be YYYY-MM");
const pct = z.number().min(0).max(500);
const money = z.number().min(0).max(1000);

export const InterruptionSchema = z
  .object({ from: DATE, to: DATE })
  .refine((x) => x.from <= x.to, { message: "interruption end must be on or after start" });
export type Interruption = z.infer<typeof InterruptionSchema>;

export const SettingsSchema = z.object({
  eg: z.union([z.enum(ENTGELTGRUPPEN), z.literal("custom")]),
  baseRate: money,
  /** follow ETV tariff rate valid on each worked day's local date (only when eg !== "custom") */
  followTariffByDate: z.boolean().default(false),
  bzMonths: z.number().int().min(0).max(240),
  bzAuto: z.boolean(),
  bzPct: pct,
  /** derive Branchenzuschlag step automatically per day from assignmentStart + interruptions */
  bzByAssignmentDate: z.boolean().default(false),
  assignmentStart: DATE.optional(),
  assignmentInterruptions: z.array(InterruptionSchema).max(20).default([]),
  /** optional Erfahrungszuschlag; off by default so existing totals stay unchanged */
  experienceEnabled: z.boolean().default(false),
  employmentStart: DATE.optional(),
  /** standard § 3 ETV, or the transitional former-iGZ allowance until 30.06.2027 */
  experienceRule: z.enum(["standard", "transitional"]).default("standard"),
  /** optional § 2 (5) TV BZ Chemie cap based on comparable customer hourly pay */
  bzCapEnabled: z.boolean().default(false),
  comparableHourlyPay: money.default(0),
  /** enter the Branchenzuschlag as % of the base rate or as EUR per hour */
  bzMode: z.enum(["pct", "eur"]).default("pct"),
  bzEur: money.default(0),
  /** BZ on base hours only, or on all paid hours (base + Urlaub + AZK payout hours) */
  bzHours: z.enum(["base", "paid"]).default(BZ_HOURS.value),
  azkPayoutBase: z.enum(["base", "base+bz"]).default(AZK_PAYOUT_BASE.value),
  surchargeRounding: z.enum(["rate", "amount"]).default(SURCHARGE_ROUNDING.value),
  weeklyHours: z.number().min(1).max(60),
  /** state of the WORKPLACE: decides public holidays */
  region: z.enum(REGION_IDS),
  /** optional local holidays that apply only in part of the workplace state; off by default */
  localHolidays: z.array(z.enum(LOCAL_HOLIDAY_IDS)).default([]),
  /** ask OpenHolidays for the workplace state's public holidays (off by default; the rule file is the fallback) */
  holidayFetch: z.boolean().default(false),
  /** which list decides when the fetched one differs from the rule file: never switched silently */
  holidaySource: z.enum(["builtin", "openholidays"]).default("builtin"),
  nightStart: HHMM,
  nightEnd: HHMM,
  nightPct: pct,
  sundayPct: pct,
  holidayPct: pct,
  /** 24.12. and 31.12. from 14:00 paid like a holiday (MTV § 3.6) */
  eveAsHoliday: z.boolean(),
  /** experimental in-browser document-AI engine for scans; off until the user agrees to the download */
  ocrVlm: z.boolean().default(false),
  overtimePct: pct,
  overtimeThresholdPct: pct,
  combine: z.enum(["highest", "sum"]),
  surchargeBase: z.enum(["base", "base+bz"]),
  overtimeBase: z.enum(["base", "base+bz"]),
  baseHoursMode: z.enum(["worked", "contract"]),
  /** payslip compare: differences up to this many EUR are ignored */
  tolerance: z.number().min(0).max(100),
});
export type Settings = z.infer<typeof SettingsSchema>;

export const BreakSchema = z.object({ start: HHMM, minutes: z.number().int().min(0).max(240) });
export type Break = z.infer<typeof BreakSchema>;

export const ShiftSchema = z
  .object({
    id: z.string().min(1),
    /** local date the shift starts on */
    date: DATE,
    start: HHMM,
    /** end <= start means the shift ends on the next day */
    end: HHMM,
    breaks: z.array(BreakSchema).max(4),
    kind: z.enum(["F", "S", "N", "custom"]),
    note: z.string().max(200).optional(),
  })
  .refine((s) => s.start !== s.end, { message: "start and end must differ" });
export type Shift = z.infer<typeof ShiftSchema>;

export const PAYSLIP_LINES = [
  "grundlohn",
  "branchenzuschlag",
  "mehrarbeit",
  "nacht",
  "sonntag",
  "feiertag",
  "tarifurlaub",
  "freizeit",
  "fahrgeld",
] as const;
export type PayslipLine = (typeof PAYSLIP_LINES)[number];

export const PAYSLIP_LINE_LABEL: Record<PayslipLine, string> = {
  grundlohn: "Grundlohn / Normalstunden",
  branchenzuschlag: "Branchenzuschlag",
  mehrarbeit: "Mehrarbeitszuschlag (overtime)",
  nacht: "Nachtzuschlag",
  sonntag: "Sonntagszuschlag",
  feiertag: "Feiertagszuschlag",
  tarifurlaub: "Tarifurlaub / Urlaubsentgelt",
  freizeit: "Freizeitauszahlung (AZK)",
  fahrgeld: "Fahrgeld",
};

const optNum = z.number().min(-100000).max(100000).optional();
export const PayslipLineSchema = z.object({ hours: optNum, rate: optNum, amount: optNum });
export type PayslipLineValue = z.infer<typeof PayslipLineSchema>;

export const PayslipSchema = z.object({
  lines: z.partialRecord(z.enum(PAYSLIP_LINES), PayslipLineSchema),
  gesamtbrutto: optNum,
  steuerfrei: optNum,
  azkSaldo: optNum,
  /** hourly wage or monthly salary (from the import); a salary is compared by totals only */
  payType: z.enum(["hourly", "salary"]).optional(),
  /** statutory deductions, net and payout as printed: shown and cross-checked, never calculated */
  abzuege: optNum,
  netto: optNum,
  auszahlung: optNum,
  /** informational values from the payslip that the app does not calculate */
  extra: z.record(z.string(), z.string()).optional(),
  /** payslip lines the app does not calculate (info only): Urlaubsgeld, Verpflegung, unknown lines ... */
  other: z
    .array(z.object({ label: z.string().max(200), category: z.string().max(40), hours: optNum, amount: optNum }))
    .max(100)
    .optional(),
});
export type Payslip = z.infer<typeof PayslipSchema>;

export const AzkCorrectionSchema = z.object({
  id: z.string().min(1).max(80),
  date: DATE,
  hours: z.number().min(-10000).max(10000),
  note: z.string().max(200),
});
export type AzkCorrection = z.infer<typeof AzkCorrectionSchema>;

/** Working time account tracking. Off until the user enters an opening balance and a starting month. */
export const AzkAccountSchema = z.object({
  openingBalance: z.number().min(-100000).max(100000).nullable().default(null),
  startMonth: MONTH.nullable().default(null),
  confirmedMonths: z.array(MONTH).max(600).default([]),
  corrections: z.array(AzkCorrectionSchema).max(500).default([]),
});
export type AzkAccount = z.infer<typeof AzkAccountSchema>;

export function emptyAzkAccount(): AzkAccount {
  return { openingBalance: null, startMonth: null, confirmedMonths: [], corrections: [] };
}

/** Version of the saved data layout. Bump it and add a migration in storage.ts when the shape changes. */
export const SCHEMA_VERSION = 7;

export const AppDataSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  settings: SettingsSchema,
  shifts: z.array(ShiftSchema).max(5000),
  payslips: z.record(MONTH, PayslipSchema),
  /** the user's own "this payslip line is ..." choices, by normalised label (see import/categories.ts) */
  labelMap: z.record(z.string().max(200), z.string().max(40)).default({}),
  /** optional so existing in-memory fixtures stay valid; missing means the feature is off */
  azk: AzkAccountSchema.optional(),
});
export type AppData = z.infer<typeof AppDataSchema>;

export function defaultSettings(today = new Date().toISOString().slice(0, 10)): Settings {
  const eg = "1" as const;
  return {
    eg,
    baseRate: etvRate(eg, today) ?? 15.33,
    followTariffByDate: true,
    bzMonths: 0,
    bzAuto: true,
    bzPct: bzPercentFor(eg, 0),
    bzByAssignmentDate: false,
    assignmentInterruptions: [],
    experienceEnabled: false,
    experienceRule: "standard",
    bzCapEnabled: false,
    comparableHourlyPay: 0,
    bzMode: "pct",
    bzEur: 0,
    bzHours: BZ_HOURS.value,
    azkPayoutBase: AZK_PAYOUT_BASE.value,
    surchargeRounding: SURCHARGE_ROUNDING.value,
    weeklyHours: WEEKLY_HOURS.value,
    region: "BE",
    localHolidays: [],
    holidayFetch: false,
    holidaySource: "builtin",
    nightStart: NIGHT_WINDOW.value.start,
    nightEnd: NIGHT_WINDOW.value.end,
    nightPct: NIGHT_PCT.value,
    sundayPct: SUNDAY_PCT.value,
    holidayPct: HOLIDAY_PCT.value,
    eveAsHoliday: true,
    ocrVlm: false,
    overtimePct: OVERTIME_PCT.value,
    overtimeThresholdPct: OVERTIME_THRESHOLD_PCT.value,
    combine: COMBINE_RULE.value,
    surchargeBase: SURCHARGE_BASE.value,
    overtimeBase: OVERTIME_BASE.value,
    baseHoursMode: BASE_HOURS_MODE.value,
    tolerance: 1,
  };
}

export function emptyData(): AppData {
  return { schemaVersion: SCHEMA_VERSION, settings: defaultSettings(), shifts: [], payslips: {}, labelMap: {}, azk: emptyAzkAccount() };
}

export function emptyPayslip(): Payslip {
  return { lines: {} };
}
