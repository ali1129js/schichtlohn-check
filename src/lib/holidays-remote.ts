import { z } from "zod";
import { builtinHolidays, type Holiday, type Region } from "./holidays";
import type { ISODate } from "./time";

/** The only host the app talks to, and only when "Fetch holidays" is switched on in Settings. */
export const OPEN_HOLIDAYS_ORIGIN = "https://openholidaysapi.org";
export const FETCH_TIMEOUT_MS = 5000;
/** A cached year is used as-is for this long before the app asks again (it is still used offline). */
export const CACHE_MAX_AGE_DAYS = 30;
export const HOLIDAY_CACHE_KEY = "schichtlohn.holidays.v1";

/** What is sent: a country, a state code and a year range. Nothing from shifts or payslips. */
export const subdivisionCode = (r: Region) => `DE-${r}`;

export function holidayUrl(region: Region, year: number): string {
  const q = new URLSearchParams({
    countryIsoCode: "DE",
    subdivisionCode: subdivisionCode(region),
    languageIsoCode: "DE",
    validFrom: `${year}-01-01`,
    validTo: `${year}-12-31`,
  });
  return `${OPEN_HOLIDAYS_ORIGIN}/PublicHolidays?${q.toString()}`;
}

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const RemoteEntry = z.object({
  startDate: isoDay,
  endDate: isoDay,
  type: z.string(),
  name: z.array(z.object({ language: z.string(), text: z.string() })).min(1),
  nationwide: z.boolean(),
  subdivisions: z.array(z.object({ code: z.string() })).optional(),
});
const RemoteList = z.array(RemoteEntry);

/**
 * Validate an OpenHolidays answer and keep only dates and names. Statutory holidays that apply to the
 * whole country or to exactly this state are kept; local ones (e.g. DE-BY-AU) stay with the optional
 * local holidays from the rule file.
 */
export function parseRemote(json: unknown, region: Region, year: number): Holiday[] {
  const list = RemoteList.parse(json);
  const out = new Map<ISODate, string>();
  for (const e of list) {
    if (e.type !== "Public") continue;
    if (!e.nationwide && !e.subdivisions?.some((s) => s.code === subdivisionCode(region))) continue;
    if (e.startDate !== e.endDate) continue; // public holidays are single days; anything else is not understood
    if (+e.startDate.slice(0, 4) !== year) continue;
    const name = (e.name.find((n) => n.language === "DE") ?? e.name[0]!).text;
    out.set(e.startDate as ISODate, name);
  }
  if (out.size === 0) throw new Error("no holidays in the answer");
  return [...out].map(([date, name]) => ({ date, name })).sort((a, b) => a.date.localeCompare(b.date));
}

export class FetchFailed extends Error {}

/** Fetch one year for one state. Throws FetchFailed on network error, timeout, HTTP error or invalid shape. */
export async function fetchRemoteHolidays(
  region: Region,
  year: number,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = FETCH_TIMEOUT_MS
): Promise<Holiday[]> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(holidayUrl(region, year), { signal: ctl.signal, credentials: "omit", referrerPolicy: "no-referrer", headers: { accept: "application/json" } });
    if (!res.ok) throw new FetchFailed(`HTTP ${res.status}`);
    return parseRemote(await res.json(), region, year);
  } catch (e) {
    if (e instanceof FetchFailed) throw e;
    throw new FetchFailed(ctl.signal.aborted ? "timeout" : e instanceof Error ? e.message : "failed");
  } finally {
    clearTimeout(timer);
  }
}

// ---- cache (versioned key, with the day it was saved)

const CacheSchema = z.object({
  version: z.literal(1),
  entries: z.record(z.string(), z.object({ savedOn: isoDay, holidays: z.array(z.object({ date: isoDay, name: z.string() })).min(1) })),
});
export type HolidayCache = z.infer<typeof CacheSchema>;
type KV = Pick<Storage, "getItem" | "setItem">;

const cacheKey = (region: Region, year: number) => `${region}-${year}`;
export const emptyCache = (): HolidayCache => ({ version: 1, entries: {} });

export function loadCache(kv: KV): HolidayCache {
  try {
    const raw = kv.getItem(HOLIDAY_CACHE_KEY);
    if (raw === null) return emptyCache();
    const p = CacheSchema.safeParse(JSON.parse(raw));
    return p.success ? (p.data as HolidayCache) : emptyCache(); // a cache is disposable; the app data is never touched here
  } catch {
    return emptyCache();
  }
}

export function cachedYear(c: HolidayCache, region: Region, year: number): { savedOn: string; holidays: Holiday[] } | null {
  const e = c.entries[cacheKey(region, year)];
  return e ? { savedOn: e.savedOn, holidays: e.holidays as Holiday[] } : null;
}

export function putCachedYear(kv: KV, c: HolidayCache, region: Region, year: number, list: Holiday[], today: string): HolidayCache {
  const next: HolidayCache = { version: 1, entries: { ...c.entries, [cacheKey(region, year)]: { savedOn: today, holidays: list } } };
  try {
    kv.setItem(HOLIDAY_CACHE_KEY, JSON.stringify(next));
  } catch {
    /* storage full or blocked: keep working with the in-memory copy */
  }
  return next;
}

export function isStale(savedOn: string, today: string): boolean {
  const days = (Date.parse(today) - Date.parse(savedOn)) / 86_400_000;
  return !(days >= 0 && days < CACHE_MAX_AGE_DAYS);
}

// ---- difference between the built-in rules and the fetched list

export interface HolidayDiff {
  date: ISODate;
  name: string;
  /** the list that has this day and the other one does not */
  only: "built-in" | "OpenHolidays";
}

export function diffHolidays(region: Region, year: number, remote: readonly Holiday[]): HolidayDiff[] {
  const builtin = builtinHolidays(year, region); // statewide rules only
  const rd = new Set(remote.map((h) => h.date));
  const bd = new Set(builtin.map((h) => h.date));
  return [
    ...builtin.filter((h) => !rd.has(h.date)).map((h) => ({ ...h, only: "built-in" as const })),
    ...remote.filter((h) => !bd.has(h.date)).map((h) => ({ ...h, only: "OpenHolidays" as const })),
  ].sort((a, b) => a.date.localeCompare(b.date));
}

// ---- load several years: cache first, network only for missing or old years

export interface YearResult {
  year: number;
  remote: Holiday[] | null;
  origin: "network" | "cache" | "none";
  /** ISO date (YYYY-MM-DD) when this year was saved in the cache, if cached or just fetched */
  savedOn?: string;
  /** why the network was not used, when it was asked */
  error?: string;
}

export async function loadYears(
  region: Region,
  years: readonly number[],
  kv: KV,
  today: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = FETCH_TIMEOUT_MS,
  isCancelled: () => boolean = () => false,
  force = false
): Promise<YearResult[]> {
  let cache = loadCache(kv);
  const out: YearResult[] = [];
  for (const year of years) {
    if (isCancelled()) break;
    const hit = cachedYear(cache, region, year);
    if (!force && hit && !isStale(hit.savedOn, today)) {
      out.push({ year, remote: hit.holidays, origin: "cache", savedOn: hit.savedOn });
      continue;
    }
    try {
      const list = await fetchRemoteHolidays(region, year, fetchImpl, timeoutMs);
      cache = putCachedYear(kv, cache, region, year, list, today);
      out.push({ year, remote: list, origin: "network", savedOn: today });
    } catch (e) {
      const error = e instanceof Error ? e.message : "failed";
      // an old cached copy is better than nothing while offline
      out.push(hit ? { year, remote: hit.holidays, origin: "cache", savedOn: hit.savedOn, error } : { year, remote: null, origin: "none", error });
    }
  }
  return out;
}
