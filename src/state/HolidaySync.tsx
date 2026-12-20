import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { todayISO } from "@/lib/format";
import { clearHolidayOverrides, setHolidayOverride } from "@/lib/holidays";
import { cachedYear, diffHolidays, loadCache, loadYears, type HolidayDiff } from "@/lib/holidays-remote";
import { browserKV } from "@/lib/storage";
import { useData } from "./DataContext";

export interface HolidaySyncState {
  status: "off" | "loading" | "ok" | "fallback";
  /** short non-blocking note for the user */
  note: string | null;
  diffs: { year: number; items: HolidayDiff[] }[];
  /** ISO date (YYYY-MM-DD) when the workplace state + current year was last fetched */
  lastFetched: string | null;
  /** re-fetch the years in use, bypassing the 30-day cache age check */
  refetch: () => void;
}
const noop = () => {};
const OFF: HolidaySyncState = { status: "off", note: null, diffs: [], lastFetched: null, refetch: noop };
const Ctx = createContext<HolidaySyncState>(OFF);
export const useHolidaySync = () => useContext(Ctx);

export const BUILTIN_NOTE = "Holidays from the built-in list";

/**
 * Off by default. When switched on in Settings it asks OpenHolidays for the holidays of the workplace
 * state (cache first), compares them with the built-in rules, and only uses them when Settings say so.
 * The whole tree is re-created once when the active list actually changes, so every calculation is redone.
 */
export function HolidaySyncProvider({ children }: { children: ReactNode }) {
  const { data } = useData();
  const st = data.settings;
  const kv = useMemo(() => browserKV(), []);
  const [state, setState] = useState<HolidaySyncState>(OFF);
  const [rev, setRev] = useState(0);
  const [fetchTrigger, setFetchTrigger] = useState(0);
  const forceRef = useRef(false);
  const lastSig = useRef("");

  const refetch = useCallback(() => {
    forceRef.current = true;
    setFetchTrigger((n) => n + 1);
  }, []);

  const yearsKey = useMemo(() => {
    const ys = new Set<number>([+todayISO().slice(0, 4)]);
    for (const s of data.shifts) ys.add(+s.date.slice(0, 4));
    return [...ys].sort().join(",");
  }, [data.shifts]);

  useEffect(() => {
    let cancelled = false;
    const apply = (sig: string) => {
      if (sig !== lastSig.current) {
        lastSig.current = sig;
        setRev((r) => r + 1);
      }
    };
    if (!st.holidayFetch) {
      forceRef.current = false;
      clearHolidayOverrides();
      setState(OFF);
      apply("off");
      return;
    }
    const today = todayISO();
    const currentYear = +today.slice(0, 4);
    const cachedSavedOn = cachedYear(loadCache(kv), st.region, currentYear)?.savedOn ?? null;
    const force = forceRef.current;
    forceRef.current = false;

    setState((s) => ({ ...s, status: "loading", lastFetched: cachedSavedOn, refetch }));
    const years = yearsKey.split(",").map(Number);
    void loadYears(st.region, years, kv, today, fetch, undefined, () => cancelled, force).then((results) => {
      if (cancelled) return;
      clearHolidayOverrides();
      const diffs: HolidaySyncState["diffs"] = [];
      let sig = `${st.region}|${st.holidaySource}`;
      for (const r of results) {
        if (!r.remote) continue;
        const items = diffHolidays(st.region, r.year, r.remote);
        if (items.length) diffs.push({ year: r.year, items });
        if (st.holidaySource === "openholidays") {
          setHolidayOverride(st.region, r.year, r.remote);
          sig += `|${r.year}:${r.remote.map((h) => h.date).join(",")}`;
        }
      }
      const missing = results.some((r) => !r.remote);
      const lastFetched =
        cachedYear(loadCache(kv), st.region, currentYear)?.savedOn ??
        results.find((r) => r.year === currentYear)?.savedOn ??
        null;
      setState({
        status: missing ? "fallback" : "ok",
        note: missing ? BUILTIN_NOTE : results.some((r) => r.error) ? "Offline: using the saved copy of the fetched holidays" : null,
        diffs,
        lastFetched,
        refetch,
      });
      apply(sig);
    });
    return () => {
      cancelled = true;
    };
  }, [st.holidayFetch, st.holidaySource, st.region, yearsKey, kv, fetchTrigger, refetch]);

  return (
    <Ctx.Provider value={state}>
      <Fragment key={rev}>{children}</Fragment>
    </Ctx.Provider>
  );
}
