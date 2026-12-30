import { etvRate, S3B } from "@/rules/defaults";
import { applyBzCap, bzPercentOnDate, nextBzStepOn, type NextBzStep } from "./assignment";
import { experienceOnDate } from "./experience";
import { easterSunday, holidayName, type LocalHolidayId, type Region } from "./holidays";
import type { Settings, Shift } from "./model";
import { addDays, berlinToUtc, MIN, parseHHMM, utcToBerlin, weekday, type ISODate } from "./time";

/** Round to cents, half up, robust against binary floating point (2.175 -> 2.18). */
export function cents(x: number): number {
  return Math.round(x * 100 + (x >= 0 ? 1e-7 : -1e-7)) / 100;
}

export interface ShiftInterval {
  startUtc: number;
  endUtc: number;
  /** break intervals as UTC instants, clipped to the shift */
  breaks: [number, number][];
}

/** Resolve a shift to UTC instants. End <= start means the next day; DST is respected. */
export function shiftInterval(s: Pick<Shift, "date" | "start" | "end" | "breaks">): ShiftInterval {
  const sm = parseHHMM(s.start);
  const em = parseHHMM(s.end);
  const startUtc = berlinToUtc(s.date, sm);
  const endDate = em <= sm ? addDays(s.date, 1) : s.date;
  // An end time inside the repeated autumn hour (02:00-02:59 on the last Sunday of October)
  // is ambiguous; we take its first occurrence (CEST). Shifts ending at 06:00 are unaffected.
  const endUtc = berlinToUtc(endDate, em);
  const breaks: [number, number][] = [];
  for (const b of s.breaks) {
    if (b.minutes <= 0) continue;
    const bm = parseHHMM(b.start);
    const bDate = bm < sm ? addDays(s.date, 1) : s.date;
    let bs = berlinToUtc(bDate, bm);
    if (bs < startUtc) bs = berlinToUtc(bDate, bm, true);
    const be = bs + b.minutes * MIN;
    const cs = Math.max(bs, startUtc),
      ce = Math.min(be, endUtc);
    if (ce > cs) breaks.push([cs, ce]);
  }
  return { startUtc, endUtc, breaks };
}

/** Classification of one worked minute. */
export interface MinuteInfo {
  date: ISODate;
  minute: number;
  /** tariff categories */
  night: boolean;
  sunday: boolean;
  holiday: boolean;
  /** § 3b EStG tax-free cap in percent of the Grundlohn for this minute */
  s3bPct: number;
}

function inWindow(minute: number, start: number, end: number): boolean {
  if (start === end) return false;
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

export interface ClassifyOptions {
  region: Region;
  nightStart: string;
  nightEnd: string;
  eveAsHoliday: boolean;
  localHolidays?: readonly LocalHolidayId[];
}

/** Per-day § 3b rate (Sunday/holiday part only, not night). */
export function s3bDayPct(date: ISODate, minute: number, region: Region, localHolidays: readonly LocalHolidayId[] = []): number {
  const md = date.slice(5);
  if (md === "12-25" || md === "12-26" || md === "05-01") return S3B.specialPct;
  if (md === "12-24" && minute >= 14 * 60) return S3B.specialPct;
  if (holidayName(date, region, localHolidays)) return S3B.holidayPct;
  // R 3b (3) Satz 4 LStR: Oster- and Pfingstsonntag count as holidays for § 3b in every state,
  // even where the state law does not list them (only Brandenburg does).
  const easter = easterSunday(+date.slice(0, 4));
  if (date === easter || date === addDays(easter, 49)) return S3B.holidayPct;
  if (md === "12-31" && minute >= 14 * 60) return S3B.holidayPct;
  if (weekday(date) === 0) return S3B.sundayPct;
  return 0;
}

/** Iterate the worked minutes of a shift (breaks excluded) with their classification. */
export function* workedMinutes(s: Shift, o: ClassifyOptions): Generator<MinuteInfo> {
  const iv = shiftInterval(s);
  const ns = parseHHMM(o.nightStart),
    ne = parseHHMM(o.nightEnd);
  const s3bNs = parseHHMM(S3B.nightStart),
    s3bNe = parseHHMM(S3B.nightEnd),
    s3bEarly = parseHHMM(S3B.nightEarlyEnd);
  const startDate = utcToBerlin(iv.startUtc).date;
  for (let t = iv.startUtc; t < iv.endUtc; t += MIN) {
    if (iv.breaks.some(([a, b]) => t >= a && t < b)) continue;
    const { date, minute } = utcToBerlin(t);
    const md = date.slice(5);
    const isHoliday = holidayName(date, o.region, o.localHolidays ?? []) !== null;
    const eve = o.eveAsHoliday && (md === "12-24" || md === "12-31") && minute >= 14 * 60;
    // § 3b: work "begun before midnight" = this minute lies on a later date than the shift start
    const startedBefore = date > startDate;
    let night3b = 0;
    if (inWindow(minute, s3bNs, s3bNe)) night3b = startedBefore && minute < s3bEarly ? S3B.nightEarlyPct : S3B.nightPct;
    let day3b = s3bDayPct(date, minute, o.region, o.localHolidays ?? []);
    if (startedBefore && minute < s3bEarly) day3b = Math.max(day3b, s3bDayPct(addDays(date, -1), 24 * 60 - 1, o.region, o.localHolidays ?? []));
    yield {
      date,
      minute,
      night: inWindow(minute, ns, ne),
      sunday: weekday(date) === 0,
      holiday: isHoliday || eve,
      s3bPct: night3b + day3b,
    };
  }
}

export interface MonthHours {
  /** minutes worked in the month (breaks excluded) */
  worked: number;
  /** minutes without any night/Sunday/holiday surcharge */
  normal: number;
  /** minutes per surcharge category that is PAID (after the combine rule) */
  night: number;
  sunday: number;
  holiday: number;
  /** minutes falling in each category regardless of the combine rule (for information) */
  rawNight: number;
  rawSunday: number;
  rawHoliday: number;
  /** tax-free (§ 3b EStG) and SV-free (§ 1 SvEV) EUR per category, computed minute by minute */
  taxFree: Record<SurchargeCat, number>;
  svFree: Record<SurchargeCat, number>;
}

export type SurchargeCat = "night" | "sunday" | "holiday";

/** Which surcharges are paid for a minute under the combine rule. */
export function paidCats(m: Pick<MinuteInfo, "night" | "sunday" | "holiday">, st: Settings): SurchargeCat[] {
  const cats: { c: SurchargeCat; p: number }[] = [];
  if (m.holiday) cats.push({ c: "holiday", p: st.holidayPct });
  if (m.sunday) cats.push({ c: "sunday", p: st.sundayPct });
  if (m.night) cats.push({ c: "night", p: st.nightPct });
  if (cats.length === 0) return [];
  if (st.combine === "sum") return cats.map((x) => x.c);
  // highest only; on a tie the earlier entry (holiday > Sunday > night) wins
  let best = cats[0]!;
  for (const x of cats) if (x.p > best.p) best = x;
  return [best.c];
}

export function monthKey(date: ISODate): string {
  return date.slice(0, 7);
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function monthDates(month: string): ISODate[] {
  const n = daysInMonth(month);
  const out: ISODate[] = [];
  for (let d = 1; d <= n; d++) {
    out.push(`${month}-${String(d).padStart(2, "0")}`);
  }
  return out;
}

/** Base hourly rate valid on local date isoDate. Custom rates and manual fixed rates are never overwritten. */
export function baseRateForDate(st: Settings, isoDate: ISODate): number {
  const base = st.followTariffByDate && st.eg !== "custom" ? (etvRate(st.eg, isoDate) ?? st.baseRate) : st.baseRate;
  return experienceOnDate(st, isoDate, base).resulting;
}

/** Hourly rates valid on local date isoDate (including dated ETV base rate, dated BZ step, and optional § 2 (5) cap). */
export function ratesForDate(st: Settings, isoDate: ISODate): Rates {
  const base = baseRateForDate(st, isoDate);
  if (st.bzByAssignmentDate && st.eg !== "custom" && st.assignmentStart) {
    const { months, pct } = bzPercentOnDate(st.eg, st.assignmentStart, st.assignmentInterruptions, isoDate);
    return rates({ ...st, baseRate: base, bzMode: "pct", bzPct: pct, bzMonths: months });
  }
  if (base === st.baseRate) return rates(st);
  return rates({ ...st, baseRate: base });
}

interface DayBucket {
  baseRate: number;
  rt: Rates;
  workedMin: number;
  firstDate: ISODate;
  lastDate: ISODate;
}

interface SurchargeBucket {
  rate: number;
  exact: number;
  minutes: number;
  taxFree: number;
  svFree: number;
}

interface DetailedMonthHours {
  hours: MonthHours;
  baseBuckets: DayBucket[];
  surchargeBuckets: Record<SurchargeCat, SurchargeBucket[]>;
}

function collectMonthHours(shifts: Shift[], month: string, st: Settings): DetailedMonthHours {
  const r: MonthHours = {
    worked: 0,
    normal: 0,
    night: 0,
    sunday: 0,
    holiday: 0,
    rawNight: 0,
    rawSunday: 0,
    rawHoliday: 0,
    taxFree: { night: 0, sunday: 0, holiday: 0 },
    svFree: { night: 0, sunday: 0, holiday: 0 },
  };
  const dayBucketsByKey = new Map<string, DayBucket>();
  const surByKey: Record<SurchargeCat, Map<string, SurchargeBucket>> = {
    night: new Map(),
    sunday: new Map(),
    holiday: new Map(),
  };
  const rateCache = new Map<ISODate, { base: number; rt: Rates }>();
  const getDay = (d: ISODate) => {
    let hit = rateCache.get(d);
    if (!hit) {
      const base = baseRateForDate(st, d);
      hit = { base, rt: ratesForDate(st, d) };
      rateCache.set(d, hit);
    }
    return hit;
  };

  const prev = monthKey(addDays(`${month}-01`, -1));
  for (const s of shifts) {
    const mk = monthKey(s.date);
    if (mk !== month && mk !== prev) continue;
    for (const m of workedMinutes(s, st)) {
      if (monthKey(m.date) !== month) continue;
      const { base, rt } = getDay(m.date);
      r.worked++;
      const bKey = `${base}|${rt.bz}|${rt.bzPct}`;
      let bb = dayBucketsByKey.get(bKey);
      if (!bb) {
        bb = { baseRate: base, rt, workedMin: 0, firstDate: m.date, lastDate: m.date };
        dayBucketsByKey.set(bKey, bb);
      }
      bb.workedMin++;
      if (m.date < bb.firstDate) bb.firstDate = m.date;
      if (m.date > bb.lastDate) bb.lastDate = m.date;

      if (m.night) r.rawNight++;
      if (m.sunday) r.rawSunday++;
      if (m.holiday) r.rawHoliday++;
      const cats = paidCats(m, st);
      if (cats.length === 0) r.normal++;

      const paid = cats.map((c) => rt.surcharge[c] / 60);
      const totalPaid = paid.reduce((a, b) => a + b, 0);
      const capT = (m.s3bPct / 100) * rt.capTax / 60;
      const capS = (m.s3bPct / 100) * rt.capSv / 60;

      cats.forEach((c, i) => {
        r[c]++;
        const tf = m.s3bPct > 0 && totalPaid > 0 ? (Math.min(totalPaid, capT) * paid[i]!) / totalPaid : 0;
        const sf = m.s3bPct > 0 && totalPaid > 0 ? (Math.min(totalPaid, capS) * paid[i]!) / totalPaid : 0;
        r.taxFree[c] += tf;
        r.svFree[c] += sf;

        const key = `${rt.surcharge[c]}|${rt.surchargeExact[c]}`;
        let sb = surByKey[c].get(key);
        if (!sb) {
          sb = { rate: rt.surcharge[c], exact: rt.surchargeExact[c], minutes: 0, taxFree: 0, svFree: 0 };
          surByKey[c].set(key, sb);
        }
        sb.minutes++;
        sb.taxFree += tf;
        sb.svFree += sf;
      });
    }
  }

  const baseBuckets = [...dayBucketsByKey.values()].sort((a, b) => a.firstDate.localeCompare(b.firstDate));
  return {
    hours: r,
    baseBuckets,
    surchargeBuckets: {
      night: [...surByKey.night.values()],
      sunday: [...surByKey.sunday.values()],
      holiday: [...surByKey.holiday.values()],
    },
  };
}

/** Aggregate all minutes of `shifts` whose local date lies in `month` (YYYY-MM). */
export function monthHours(shifts: Shift[], month: string, st: Settings): MonthHours {
  return collectMonthHours(shifts, month, st).hours;
}

export interface Rates {
  bz: number;
  uncappedBz: number;
  bzCapped: boolean;
  withBz: number;
  /** EUR per hour per surcharge category, rounded to cents like a payslip line */
  surcharge: Record<SurchargeCat, number>;
  /** the same without rounding (used when only the amount is rounded) */
  surchargeExact: Record<SurchargeCat, number>;
  /** effective BZ percentage (also when the BZ is entered in EUR per hour) */
  bzPct: number;
  overtime: number;
  /** § 3b Grundlohn per hour (base + Branchenzuschlag) and its caps */
  grundlohn: number;
  capTax: number;
  capSv: number;
}

export function rates(st: Settings): Rates {
  const uncappedBz = st.bzMode === "eur" ? cents(st.bzEur) : cents((st.baseRate * st.bzPct) / 100);
  let bz = uncappedBz;
  let bzCapped = false;
  if (st.bzCapEnabled && st.comparableHourlyPay > 0) {
    const capRes = applyBzCap(st.baseRate, uncappedBz, st.comparableHourlyPay, st.bzMonths);
    bz = capRes.bz;
    bzCapped = capRes.capped;
  }
  const withBz = cents(st.baseRate + bz);
  const surBase = st.surchargeBase === "base+bz" ? withBz : st.baseRate;
  const otBase = st.overtimeBase === "base+bz" ? withBz : st.baseRate;
  return {
    bz,
    uncappedBz,
    bzCapped,
    withBz,
    bzPct: st.bzMode === "eur" ? (st.baseRate > 0 ? Math.round((bz / st.baseRate) * 10000) / 100 : 0) : st.bzPct,
    surchargeExact: {
      night: (surBase * st.nightPct) / 100,
      sunday: (surBase * st.sundayPct) / 100,
      holiday: (surBase * st.holidayPct) / 100,
    },
    surcharge: {
      night: cents((surBase * st.nightPct) / 100),
      sunday: cents((surBase * st.sundayPct) / 100),
      holiday: cents((surBase * st.holidayPct) / 100),
    },
    overtime: cents((otBase * st.overtimePct) / 100),
    grundlohn: withBz,
    capTax: Math.min(withBz, S3B.maxBaseTax),
    capSv: Math.min(withBz, S3B.maxBaseSv),
  };
}

export interface Component {
  key: "grundlohn" | "branchenzuschlag" | "mehrarbeit" | SurchargeCat;
  label: string;
  hours: number;
  rate: number;
  amount: number;
  /** tax-free under § 3b (EUR) */
  taxFree: number;
  /** social-insurance-free (EUR), § 1 SvEV: Grundlohn counted up to 25 EUR/h */
  svFree: number;
}

export interface MonthResult {
  month: string;
  hours: MonthHours;
  contractHours: number;
  overtimeThreshold: number;
  overtimeHours: number;
  /** worked minus contractual hours (positive = plus hours towards the AZK) */
  azkDelta: number;
  baseHours: number;
  /** effective base rate for the month (end-of-month rate if a month spans multiple rates) */
  baseRate: number;
  bzRate: number;
  uncappedBzRate: number;
  bzCapped: boolean;
  nextBzStep: NextBzStep | null;
  grundlohnPerHour: number;
  components: Component[];
  total: number;
  taxFree: number;
  svFree: number;
}

export function contractMonthHours(weeklyHours: number): number {
  return Math.round(((weeklyHours * 13) / 3) * 100) / 100;
}

const h2 = (minutes: number) => Math.round((minutes / 60) * 100) / 100;
const h2r = (hours: number) => Math.round(hours * 100) / 100;

function fmtRateDe(n: number): string {
  return n.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

interface DaySegment {
  hours: number;
  baseRate: number;
  rt: Rates;
}

function splitHoursProportionally(totalHours: number, weights: number[]): number[] {
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  if (weights.length <= 1 || totalWeight <= 0) return weights.map((_, i) => (i === 0 ? h2r(totalHours) : 0));
  const out: number[] = [];
  let assigned = 0;
  for (let i = 0; i < weights.length; i++) {
    if (i === weights.length - 1) {
      out.push(h2r(Math.max(0, totalHours - assigned)));
    } else {
      const part = h2r((totalHours * weights[i]!) / totalWeight);
      out.push(part);
      assigned = h2r(assigned + part);
    }
  }
  return out;
}

/**
 * Gross pay for one month. `vacationHours` (Tarifurlaub hours from the payslip) count towards
 * the overtime threshold (MTV § 6.1) but are not paid by this calculation. With
 * bzHours = "paid", the Branchenzuschlag is also due on those hours and on the AZK payout
 * hours (`payoutHours`), as on a real zvoove payslip.
 */
export function calcMonth(shifts: Shift[], month: string, st: Settings, vacationHours = 0, payoutHours = 0): MonthResult {
  const detail = collectMonthHours(shifts, month, st);
  const hours = detail.hours;
  const worked = hours.worked / 60;
  const contractHours = contractMonthHours(st.weeklyHours);
  const overtimeThreshold = Math.round(contractHours * (1 + st.overtimeThresholdPct / 100) * 100) / 100;
  // only FULL hours beyond the threshold count (MTV § 6.1)
  const overtimeHours = Math.max(0, Math.floor(worked + vacationHours - overtimeThreshold + 1e-9));
  const baseHours = st.baseHoursMode === "contract" ? contractHours : h2(hours.worked);

  const dates = monthDates(month);
  const lastDate = dates[dates.length - 1]!;
  const endBaseRate = baseRateForDate(st, lastDate);
  const endRt = ratesForDate(st, lastDate);

  let segments: DaySegment[];
  if (st.baseHoursMode === "contract") {
    const groups: { baseRate: number; bz: number; bzPct: number; days: number; rt: Rates }[] = [];
    for (const d of dates) {
      const rDay = baseRateForDate(st, d);
      const rtDay = ratesForDate(st, d);
      const last = groups[groups.length - 1];
      if (last && last.baseRate === rDay && last.bz === rtDay.bz && last.bzPct === rtDay.bzPct) {
        last.days++;
      } else {
        groups.push({ baseRate: rDay, bz: rtDay.bz, bzPct: rtDay.bzPct, days: 1, rt: rtDay });
      }
    }
    const split = splitHoursProportionally(contractHours, groups.map((g) => g.days));
    segments = groups.map((g, i) => ({ hours: split[i]!, baseRate: g.baseRate, rt: g.rt }));
  } else if (detail.baseBuckets.length > 0) {
    const split = splitHoursProportionally(baseHours, detail.baseBuckets.map((b) => b.workedMin));
    segments = detail.baseBuckets.map((b, i) => ({ hours: split[i]!, baseRate: b.baseRate, rt: b.rt }));
  } else {
    segments = [{ hours: 0, baseRate: endBaseRate, rt: endRt }];
  }

  const line = (key: Component["key"], label: string, hrs: number, rate: number, taxFree = 0, svFree = 0, exact?: number): Component => {
    const amount = cents(hrs * (st.surchargeRounding === "amount" && exact !== undefined ? exact : rate));
    return { key, label, hours: hrs, rate, amount, taxFree: cents(Math.min(amount, taxFree)), svFree: cents(Math.min(amount, svFree)) };
  };

  const components: Component[] = [];

  // Grundlohn line(s): collapse segments that share the same baseRate
  const baseGrouped: { baseRate: number; hours: number }[] = [];
  for (const seg of segments) {
    const prev = baseGrouped[baseGrouped.length - 1];
    if (prev && prev.baseRate === seg.baseRate) {
      prev.hours = h2r(prev.hours + seg.hours);
    } else {
      baseGrouped.push({ baseRate: seg.baseRate, hours: seg.hours });
    }
  }
  if (baseGrouped.length === 1) {
    const g = baseGrouped[0]!;
    components.push(line("grundlohn", "Grundlohn (base)", g.hours, g.baseRate));
  } else {
    for (const g of baseGrouped) {
      components.push(line("grundlohn", `Grundlohn (base) (${fmtRateDe(g.baseRate)} €/h)`, g.hours, g.baseRate));
    }
  }

  // Branchenzuschlag line(s): collapse consecutive segments with identical (bz, bzPct)
  const bzGrouped: { bz: number; bzPct: number; hours: number; capped: boolean }[] = [];
  for (const seg of segments) {
    const prev = bzGrouped[bzGrouped.length - 1];
    if (prev && prev.bz === seg.rt.bz && prev.bzPct === seg.rt.bzPct) {
      prev.hours = h2r(prev.hours + seg.hours);
    } else {
      bzGrouped.push({ bz: seg.rt.bz, bzPct: seg.rt.bzPct, hours: seg.hours, capped: seg.rt.bzCapped });
    }
  }
  const extraBzHours = st.bzHours === "paid" ? vacationHours + payoutHours : 0;
  if (bzGrouped.length === 1) {
    const g = bzGrouped[0]!;
    const bzHours = h2r(baseHours + extraBzHours);
    components.push(line("branchenzuschlag", `Branchenzuschlag ${g.bzPct} %`, bzHours, g.bz));
  } else {
    const extraSplit = splitHoursProportionally(extraBzHours, bzGrouped.map((g) => g.hours));
    bzGrouped.forEach((g, i) => {
      const segBzHours = h2r(g.hours + extraSplit[i]!);
      components.push(
        line("branchenzuschlag", `Branchenzuschlag ${g.bzPct} % (${fmtRateDe(g.bz)} €/h)`, segBzHours, g.bz)
      );
    });
  }

  // Surcharge line(s): night, sunday, holiday
  const surMeta: { cat: SurchargeCat; label: string }[] = [
    { cat: "night", label: `Nachtzuschlag ${st.nightPct} %` },
    { cat: "sunday", label: `Sonntagszuschlag ${st.sundayPct} %` },
    { cat: "holiday", label: `Feiertagszuschlag ${st.holidayPct} %` },
  ];
  for (const { cat, label } of surMeta) {
    const buckets = detail.surchargeBuckets[cat];
    if (buckets.length === 0) {
      components.push(line(cat, label, 0, endRt.surcharge[cat], 0, 0, endRt.surchargeExact[cat]));
    } else if (buckets.length === 1) {
      const b = buckets[0]!;
      components.push(line(cat, label, h2(b.minutes), b.rate, b.taxFree, b.svFree, b.exact));
    } else {
      for (const b of buckets) {
        components.push(line(cat, `${label} (${fmtRateDe(b.rate)} €/h)`, h2(b.minutes), b.rate, b.taxFree, b.svFree, b.exact));
      }
    }
  }

  components.push(line("mehrarbeit", `Mehrarbeitszuschlag ${st.overtimePct} %`, overtimeHours, endRt.overtime));

  const nextBzStep =
    st.bzByAssignmentDate && st.eg !== "custom" && st.assignmentStart
      ? nextBzStepOn(st.eg, st.assignmentStart, st.assignmentInterruptions, lastDate)
      : null;

  const sum = (f: (c: Component) => number) => cents(components.reduce((a, c) => a + f(c), 0));
  return {
    month,
    hours,
    contractHours,
    overtimeThreshold,
    overtimeHours,
    azkDelta: Math.round((worked - contractHours) * 100) / 100,
    baseHours,
    baseRate: endBaseRate,
    bzRate: endRt.bz,
    uncappedBzRate: endRt.uncappedBz,
    bzCapped: endRt.bzCapped,
    nextBzStep,
    grundlohnPerHour: endRt.grundlohn,
    components,
    total: sum((c) => c.amount),
    taxFree: sum((c) => c.taxFree),
    svFree: sum((c) => c.svFree),
  };
}
