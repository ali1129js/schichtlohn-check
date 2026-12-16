import { createContext, Fragment, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { todayISO } from "@/lib/format";
import { clearHolidayOverrides, setHolidayOverride } from "@/lib/holidays";
import { diffHolidays, loadYears, type HolidayDiff } from "@/lib/holidays-remote";
import { browserKV } from "@/lib/storage";
import { useData } from "./DataContext";

export interface HolidaySyncState {
  status: "off" | "loading" | "ok" | "fallback";
  /** short non-blocking note for the user */
  note: string | null;
  diffs: { year: number; items: HolidayDiff[] }[];
}
const OFF: HolidaySyncState = { status: "off", note: null, diffs: [] };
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
  const lastSig = useRef("");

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
      clearHolidayOverrides();
      setState(OFF);
      apply("off");
      return;
    }
    setState((s) => ({ ...s, status: "loading" }));
    const years = yearsKey.split(",").map(Number);
    void loadYears(st.region, years, kv, todayISO(), fetch, undefined, () => cancelled).then((results) => {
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
      setState({
        status: missing ? "fallback" : "ok",
        note: missing ? BUILTIN_NOTE : results.some((r) => r.error) ? "Offline: using the saved copy of the fetched holidays" : null,
        diffs,
      });
      apply(sig);
    });
    return () => {
      cancelled = true;
    };
  }, [st.holidayFetch, st.holidaySource, st.region, yearsKey, kv]);

  return (
    <Ctx.Provider value={state}>
      <Fragment key={rev}>{children}</Fragment>
    </Ctx.Provider>
  );
}
