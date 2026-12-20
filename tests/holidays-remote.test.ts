import { afterEach, describe, expect, it, vi } from "vitest";
import { builtinHolidays, clearHolidayOverrides, holidayName, holidays, setHolidayOverride, type Region } from "@/lib/holidays";
import {
  diffHolidays,
  fetchRemoteHolidays,
  FetchFailed,
  HOLIDAY_CACHE_KEY,
  holidayUrl,
  loadCache,
  loadYears,
  OPEN_HOLIDAYS_ORIGIN,
  parseRemote,
} from "@/lib/holidays-remote";
import { calcMonth } from "@/lib/calc";
import { defaultSettings, SettingsSchema } from "@/lib/model";
import { settings, shift } from "./helpers";

afterEach(() => clearHolidayOverrides());

const entry = (date: string, name: string, nationwide: boolean, subs: string[] = [], type = "Public") => ({
  startDate: date,
  endDate: date,
  type,
  name: [{ language: "DE", text: name }],
  nationwide,
  ...(subs.length ? { subdivisions: subs.map((code) => ({ code })) } : {}),
});
/** What OpenHolidays would answer, built from the app's own rules so both sources agree. */
const answerFor = (region: Region, year: number) =>
  builtinHolidays(year, region).map((h) => entry(h.date, h.name, false, [`DE-${region}`]));
const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
const memKV = () => {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe("OpenHolidays client", () => {
  it("sends only country, state code and the year range, to the one host", () => {
    const u = new URL(holidayUrl("BE", 2026));
    expect(u.origin).toBe(OPEN_HOLIDAYS_ORIGIN);
    expect(Object.fromEntries(u.searchParams)).toEqual({ countryIsoCode: "DE", subdivisionCode: "DE-BE", languageIsoCode: "DE", validFrom: "2026-01-01", validTo: "2026-12-31" });
  });

  it("success: keeps nationwide and this state's days, drops other states and local ones, keeps dates and names only", async () => {
    const body = [
      entry("2026-01-01", "Neujahr", true),
      entry("2026-03-08", "Internationaler Frauentag", false, ["DE-BE", "DE-MV"]),
      entry("2026-06-04", "Fronleichnam", false, ["DE-BY", "DE-HE"]),
      entry("2026-08-08", "Friedensfest", false, ["DE-BY-AU"]),
      entry("2026-02-14", "Valentinstag", true, [], "Observance"),
    ];
    const f = vi.fn(() => ok(body));
    const list = await fetchRemoteHolidays("BE", 2026, f as unknown as typeof fetch);
    expect(list).toEqual([
      { date: "2026-01-01", name: "Neujahr" },
      { date: "2026-03-08", name: "Internationaler Frauentag" },
    ]);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("HTTP error -> FetchFailed", async () => {
    const f = () => Promise.resolve(new Response("nope", { status: 503 }));
    await expect(fetchRemoteHolidays("BE", 2026, f as unknown as typeof fetch)).rejects.toThrow(FetchFailed);
  });

  it("network error -> FetchFailed", async () => {
    const f = () => Promise.reject(new TypeError("offline"));
    await expect(fetchRemoteHolidays("BE", 2026, f as unknown as typeof fetch)).rejects.toThrow("offline");
  });

  it("timeout aborts the request", async () => {
    const f = (_u: string, init: RequestInit) => new Promise<Response>((_, rej) => init.signal!.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError"))));
    await expect(fetchRemoteHolidays("BE", 2026, f as unknown as typeof fetch, 20)).rejects.toThrow("timeout");
  });

  it("invalid shape is rejected", async () => {
    for (const bad of [{ holidays: [] }, [{ startDate: "x" }], [], [entry("2025-01-01", "Neujahr", true)]]) {
      await expect(fetchRemoteHolidays("BE", 2026, (() => ok(bad)) as unknown as typeof fetch)).rejects.toThrow();
    }
    expect(() => parseRemote("<html>", "BE", 2026)).toThrow();
  });
});

describe("cache and loading", () => {
  const today = "2026-12-16";
  it("fetches, saves with the day, then serves from the cache without the network", async () => {
    const kv = memKV();
    const f = vi.fn(() => ok(answerFor("BE", 2026)));
    const first = await loadYears("BE", [2026], kv, today, f as unknown as typeof fetch);
    expect(first[0]).toMatchObject({ origin: "network" });
    expect(JSON.parse(kv.m.get(HOLIDAY_CACHE_KEY)!)).toMatchObject({ version: 1, entries: { "BE-2026": { savedOn: today } } });
    const second = await loadYears("BE", [2026], kv, "2026-12-20", f as unknown as typeof fetch);
    expect(second[0]).toMatchObject({ origin: "cache" });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("an old cached year is refreshed; if offline the old copy is still used", async () => {
    const kv = memKV();
    await loadYears("BE", [2026], kv, "2026-01-02", (() => ok(answerFor("BE", 2026))) as unknown as typeof fetch);
    const r = await loadYears("BE", [2026], kv, "2026-12-16", (() => Promise.reject(new TypeError("offline"))) as unknown as typeof fetch);
    expect(r[0]).toMatchObject({ origin: "cache", error: "offline" });
    expect(r[0]!.remote).toHaveLength(10);
  });

  it("failure without a cache returns no list, so the built-in rules apply", async () => {
    const r = await loadYears("BE", [2026], memKV(), today, (() => Promise.resolve(new Response("x", { status: 500 }))) as unknown as typeof fetch);
    expect(r[0]).toMatchObject({ remote: null, origin: "none", error: "HTTP 500" });
  });

  it("a damaged cache is ignored, never thrown", () => {
    const kv = memKV();
    kv.setItem(HOLIDAY_CACHE_KEY, "{not json");
    expect(loadCache(kv).entries).toEqual({});
  });

  it("force=true bypasses the 30-day cache age check and updates savedOn", async () => {
    const kv = memKV();
    const f = vi.fn(() => ok(answerFor("BE", 2026)));
    await loadYears("BE", [2026], kv, "2026-12-16", f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledTimes(1);
    const forced = await loadYears("BE", [2026], kv, "2026-12-20", f as unknown as typeof fetch, undefined, undefined, true);
    expect(f).toHaveBeenCalledTimes(2);
    expect(forced[0]).toMatchObject({ origin: "network", savedOn: "2026-12-20" });
    expect(JSON.parse(kv.m.get(HOLIDAY_CACHE_KEY)!)).toMatchObject({ version: 1, entries: { "BE-2026": { savedOn: "2026-12-20" } } });
  });

  it("force=true keeps the cached copy and savedOn when the network fails", async () => {
    const kv = memKV();
    await loadYears("BE", [2026], kv, "2026-12-16", (() => ok(answerFor("BE", 2026))) as unknown as typeof fetch);
    const failed = await loadYears(
      "BE",
      [2026],
      kv,
      "2026-12-20",
      (() => Promise.reject(new TypeError("offline"))) as unknown as typeof fetch,
      undefined,
      undefined,
      true,
    );
    expect(failed[0]).toMatchObject({ origin: "cache", savedOn: "2026-12-16", error: "offline" });
    expect(failed[0]!.remote).toHaveLength(10);
    expect(JSON.parse(kv.m.get(HOLIDAY_CACHE_KEY)!)).toMatchObject({ version: 1, entries: { "BE-2026": { savedOn: "2026-12-16" } } });
  });
});

describe("differences and the active source", () => {
  const remote = [...builtinHolidays(2026, "BE").filter((h) => h.date !== "2026-03-08"), { date: "2026-11-09", name: "Sondertag" }];

  it("lists each differing date with the list it is only in", () => {
    expect(diffHolidays("BE", 2026, remote)).toEqual([
      { date: "2026-03-08", name: "Internationaler Frauentag", only: "built-in" },
      { date: "2026-11-09", name: "Sondertag", only: "OpenHolidays" },
    ]);
    expect(diffHolidays("BE", 2026, builtinHolidays(2026, "BE"))).toEqual([]);
  });

  it("the fetched list changes nothing until it is switched on; then it decides, local holidays stay from the rules", () => {
    expect(holidayName("2026-11-09", "BE")).toBeNull();
    setHolidayOverride("BE", 2026, remote);
    expect(holidayName("2026-11-09", "BE")).toBe("Sondertag");
    expect(holidayName("2026-03-08", "BE")).toBeNull();
    expect(holidays(2027, "BE")).toEqual(builtinHolidays(2027, "BE")); // other years untouched
    setHolidayOverride("BY", 2026, builtinHolidays(2026, "BY"));
    expect(holidays(2026, "BY", ["augsburg-friedensfest"]).some((h) => h.name.includes("Friedensfest"))).toBe(true);
    clearHolidayOverrides();
    expect(holidayName("2026-03-08", "BE")).toBe("Internationaler Frauentag");
  });

  it("same payslip result for a year where both sources agree", () => {
    const st = settings({ region: "BE" });
    const shifts = [shift("2026-04-03", "06:00", "14:00"), shift("2026-03-08", "06:00", "14:00"), shift("2026-05-14", "22:00", "06:00")];
    const before = ["2026-03", "2026-04", "2026-05", "2026-06"].map((m) => calcMonth(shifts, m, st));
    setHolidayOverride("BE", 2026, builtinHolidays(2026, "BE"));
    const after = ["2026-03", "2026-04", "2026-05", "2026-06"].map((m) => calcMonth(shifts, m, st));
    expect(after).toEqual(before);
  });

  it("and a differing list changes the holiday hours", () => {
    const st = settings({ region: "BE" });
    const shifts = [shift("2026-03-08", "06:00", "14:00")];
    const base = calcMonth(shifts, "2026-03", st);
    setHolidayOverride("BE", 2026, remote);
    expect(calcMonth(shifts, "2026-03", st)).not.toEqual(base);
  });
});

describe("settings", () => {
  it("the fetch is off and the built-in list is the source by default; saved settings without the new fields still load", () => {
    const d = defaultSettings();
    expect(d.holidayFetch).toBe(false);
    expect(d.holidaySource).toBe("builtin");
    const { holidayFetch: _a, holidaySource: _b, ...old } = d;
    const p = SettingsSchema.parse(old);
    expect(p).toMatchObject({ holidayFetch: false, holidaySource: "builtin" });
  });
});
