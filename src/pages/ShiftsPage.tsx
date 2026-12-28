import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { MonthNav } from "@/components/MonthNav";
import { useI18n, type Locale } from "@/i18n";
import { monthHours, workedMinutes } from "@/lib/calc";
import { shiftOverlaps } from "@/lib/shiftOverlaps";
import { formatShiftText } from "@/lib/shiftText";
import { hours, newId, todayISO } from "@/lib/format";
import { holidayName, regionLabel } from "@/lib/holidays";
import type { Break, Shift } from "@/lib/model";
import { daysInMonth, duplicateShiftToNextDay, isoDate, parseHHMM, weekday } from "@/lib/time";
import { SHIFT_PRESETS, type PresetKey } from "@/rules/defaults";
import { useData } from "@/state/DataContext";

/** SL-28: same limit as the breaks list in the shift schema. */
const MAX_BREAKS = 4;

/** SL-26: same limit as the optional note in the shift schema. */
const NOTE_MAX = 200;

/** SL-27: how long the undo notice stays after a shift is deleted. */
const UNDO_MS = 10_000;

const WD: Record<Locale, readonly string[]> = {
  de: ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"],
  en: ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"],
};
const shortDate = (d: string, locale: Locale) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString(locale === "de" ? "de-DE" : "en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
const longDate = (d: string, locale: Locale) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString(locale === "de" ? "de-DE" : "en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

/** SL-30: a move needs a real calendar day in the supported range, different from the current one. */
function canMoveTo(value: string, current: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  if (value < "2000-01-01" || value > "2099-12-31" || value === current) return false;
  const d = new Date(value + "T12:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function ShiftsPage({ month, onMonth }: { month: string; onMonth: (m: string) => void }) {
  const { data, upsertShift, removeShift } = useData();
  const { locale, t } = useI18n();
  const st = data.settings;
  const [y, m] = month.split("-").map(Number) as [number, number];
  const today = todayISO();
  const [selected, setSelected] = useState<string>(() => (today.startsWith(month) ? today : `${month}-01`));
  const sel = selected.startsWith(month) ? selected : `${month}-01`;

  const byDate = useMemo(() => {
    const map = new Map<string, Shift[]>();
    for (const s of data.shifts) map.set(s.date, [...(map.get(s.date) ?? []), s]);
    return map;
  }, [data.shifts]);
  const mh = useMemo(() => monthHours(data.shifts, month, st), [data.shifts, month, st]);

  const first = (weekday(`${month}-01`) + 6) % 7; // Monday-based
  const cells: (string | null)[] = [...Array(first).fill(null)];
  for (let d = 1; d <= daysInMonth(y, m); d++) cells.push(isoDate(y, m, d));
  while (cells.length % 7) cells.push(null);

  const addPreset = (k: PresetKey) => {
    const p = SHIFT_PRESETS[k];
    upsertShift({ id: newId(), date: sel, start: p.start, end: p.end, breaks: [{ start: p.breakStart, minutes: p.breakMinutes }], kind: k });
  };
  const dayShifts = byDate.get(sel) ?? [];

  // SL-30: the last moved shift; the counter repeats the focus step when the same shift moves again.
  const [moved, setMoved] = useState<{ id: string; date: string; seq: number } | null>(null);
  useEffect(() => {
    if (!moved) return;
    const summary = document.getElementById(moved.id + "-move-summary");
    if (!summary) return;
    const details = summary.closest("details");
    if (details) details.open = false;
    summary.focus();
  }, [moved]);
  const moveShift = (s: Shift, date: string) => {
    if (!canMoveTo(date, s.date)) return;
    upsertShift({ ...s, date });
    setSelected(date);
    const targetMonth = date.slice(0, 7);
    if (targetMonth !== month) onMonth(targetMonth);
    setMoved((prev) => ({ id: s.id, date, seq: (prev?.seq ?? 0) + 1 }));
  };

  // SL-27: the last deleted shift, kept so it can be restored with Undo.
  const [deleted, setDeleted] = useState<Shift | null>(null);
  const [undoStatus, setUndoStatus] = useState("");
  const undoTimer = useRef<number | undefined>(undefined);
  const clearUndoTimer = () => {
    if (undoTimer.current !== undefined) window.clearTimeout(undoTimer.current);
    undoTimer.current = undefined;
  };
  useEffect(() => {
    return () => clearUndoTimer();
  }, []);
  // The notice goes away when the month changes.
  useEffect(() => {
    clearUndoTimer();
    setDeleted(null);
  }, [month]);
  const deleteShift = (s: Shift) => {
    removeShift(s.id);
    setDeleted(s);
    setUndoStatus(t("shifts.deleted"));
    clearUndoTimer();
    undoTimer.current = window.setTimeout(() => {
      undoTimer.current = undefined;
      setDeleted(null);
    }, UNDO_MS);
  };
  const undoDelete = () => {
    if (!deleted) return;
    upsertShift(deleted);
    clearUndoTimer();
    setDeleted(null);
    setUndoStatus(t("shifts.restored"));
  };

  return (
    <>
      <MonthNav month={month} onChange={onMonth} />
      <p className="small" role="status" aria-live="polite" data-testid="shift-moved" style={{ margin: 0 }}>
        {moved ? t("shifts.movedTo", { date: shortDate(moved.date, locale) }) : ""}
      </p>
      <div className="kpis">
        <span className="kpi">
          <span className="small">{t("shifts.worked")}</span>
          <strong>{hours(mh.worked)} h</strong>
        </span>
        <span className="kpi kpi--blue">
          <span className="small">{t("shifts.night")}</span>
          <strong>{hours(mh.night)} h</strong>
        </span>
        <span className="kpi kpi--green">
          <span className="small">{t("shifts.sunHol")}</span>
          <strong>{hours(mh.sunday + mh.holiday)} h</strong>
        </span>
      </div>

      <section className="card" aria-label={t("shifts.calendar")}>
        <div className="calendar" role="group" aria-label={t("shifts.inMonth", { month })}>
          {WD[locale].map((d, i) => (
            <div key={d} className={`cal-head${i === 6 ? " cal-sun" : ""}`} aria-hidden="true">
              {d}
            </div>
          ))}
          {cells.map((d, i) => {
            if (!d) return <div key={`e${i}`} className="cal-empty" aria-hidden="true" />;
            const hol = holidayName(d, st.region, st.localHolidays);
            const shifts = byDate.get(d) ?? [];
            const isSun = weekday(d) === 0;
            return (
              <button
                key={d}
                type="button"
                className={`cal-day${d === sel ? " cal-day--sel" : ""}${isSun ? " cal-sun" : ""}${hol ? " cal-hol" : ""}${d === today ? " cal-today" : ""}`}
                aria-pressed={d === sel}
                aria-label={`${Number(d.slice(8))}${hol ? ` ${hol}` : ""}, ${longDate(d, locale)}${shifts.length ? `, ${t("shifts.shiftCount", { count: shifts.length })}` : ""}`}
                onClick={() => setSelected(d)}
              >
                <span className="cal-num">{Number(d.slice(8))}</span>
                {hol && (
                  <>
                    {" "}
                    <span className="cal-holname" title={hol}>
                      {hol}
                    </span>
                  </>
                )}
                <span className="cal-chips">
                  {shifts.map((s) => (
                    <span key={s.id} className={`chip chip--${s.kind}`}>
                      {s.kind === "custom" ? "*" : s.kind}
                    </span>
                  ))}
                </span>
              </button>
            );
          })}
        </div>
        <p className="small muted" style={{ marginTop: 8 }}>
          {t("shifts.holidaysNote", { region: regionLabel(st.region) })}
        </p>
      </section>

      <section className="card stack" aria-label={t("shifts.selectedDay")}>
        <div>
          <p className="eyebrow">{t("shifts.selectedDay")}</p>
          <h3>
            {longDate(sel, locale)}
            {holidayName(sel, st.region, st.localHolidays) && (
              <span className="badge badge--green" style={{ marginLeft: 8 }}>
                {holidayName(sel, st.region, st.localHolidays)}
              </span>
            )}
          </h3>
        </div>
        <div className="row">
          {(Object.keys(SHIFT_PRESETS) as PresetKey[]).map((k) => (
            <button key={k} type="button" className={`btn preset preset--${k}`} onClick={() => addPreset(k)}>
              + {SHIFT_PRESETS[k].label}{" "}
              <span className="small">
                {SHIFT_PRESETS[k].start}-{SHIFT_PRESETS[k].end}
              </span>
            </button>
          ))}
          <button
            type="button"
            className="btn"
            onClick={() => upsertShift({ id: newId(), date: sel, start: "08:00", end: "16:00", breaks: [{ start: "12:00", minutes: 30 }], kind: "custom" })}
          >
            + {t("shifts.custom")}
          </button>
        </div>
        <p className="small muted">{t("shifts.presetsNote")}</p>
        {deleted && (
          <div className="row undo-notice">
            <span>{t("shifts.deleted")}</span>
            <button type="button" className="btn" onClick={undoDelete}>
              {t("shifts.undo")}
            </button>
          </div>
        )}
        <span className="sr-only" role="status" aria-live="polite">
          {undoStatus}
        </span>
        {dayShifts.length === 0 && <p className="muted">{t("shifts.none")}</p>}
        {dayShifts.map((s) => (
          <ShiftEditor
            key={s.id + ":" + s.date}
            shift={s}
            onChange={upsertShift}
            onMove={(date) => moveShift(s, date)}
            onRemove={() => deleteShift(s)}
            onDuplicate={() => upsertShift(duplicateShiftToNextDay(s, newId()))}
            minutes={[...workedMinutes(s, st)].length}
          />
        ))}
      </section>
    </>
  );
}

function ShiftEditor({
  shift,
  onChange,
  onRemove,
  onDuplicate,
  onMove,
  minutes,
}: {
  shift: Shift;
  onChange: (s: Shift) => void;
  onRemove: () => void;
  onDuplicate: () => void;
  onMove: (date: string) => void;
  minutes: number;
}) {
  const { data } = useData();
  const { locale, t } = useI18n();
  const [copyStatus, setCopyStatus] = useState("");
  const [moveDate, setMoveDate] = useState(shift.date);
  // SL-24: polite status after duplicating this shift to the next day.
  const [duplicateStatus, setDuplicateStatus] = useState("");
  const duplicate = () => {
    onDuplicate();
    setDuplicateStatus(t("shifts.duplicatedTo", { date: shortDate(duplicateShiftToNextDay(shift, shift.id).date, locale) }));
  };
  const copyBreakdown = async () => {
    try {
      await navigator.clipboard.writeText(formatShiftText(shift, data.settings, locale));
      setCopyStatus(t("shifts.copied"));
      window.setTimeout(() => setCopyStatus(""), 2000);
    } catch {
      setCopyStatus(t("shifts.copyFailed"));
    }
  };
  const overnight = parseHHMM(shift.end) <= parseHHMM(shift.start);
  const overlaps = shiftOverlaps(shift, data.shifts);
  const set = (patch: Partial<Shift>) => {
    const next = { ...shift, ...patch };
    if (next.start === next.end) return; // invalid: keep previous
    onChange(next);
  };
  // SL-26: save the optional note through the same upsert path; an empty note removes it.
  const setNote = (value: string) => {
    const note = value.slice(0, NOTE_MAX);
    if (note === "") {
      const { note: _removed, ...rest } = shift;
      onChange(rest);
      return;
    }
    onChange({ ...shift, note });
  };
  const id = shift.id;
  // SL-28: every saved break is edited on its own, so changing one keeps the others.
  const addBreakRef = useRef<HTMLButtonElement>(null);
  const breakStartId = (i: number) => (i === 0 ? id + "-bs" : id + "-bs-" + i);
  const breakMinId = (i: number) => (i === 0 ? id + "-bm" : id + "-bm-" + i);
  const setBreak = (i: number, patch: Partial<Break>) =>
    set({ breaks: shift.breaks.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  const addBreak = () => {
    if (shift.breaks.length >= MAX_BREAKS) return;
    const i = shift.breaks.length;
    flushSync(() => set({ breaks: [...shift.breaks, { start: shift.start, minutes: 0 }] }));
    document.getElementById(breakStartId(i))?.focus();
  };
  const removeBreak = (i: number) => {
    flushSync(() => set({ breaks: shift.breaks.filter((_, j) => j !== i) }));
    addBreakRef.current?.focus();
  };
  return (
    <div className="shift-edit">
      <div className="row">
        <span className={`chip chip--${shift.kind}`}>{shift.kind === "custom" ? t("shifts.customLabel") : SHIFT_PRESETS[shift.kind].label}</span>
        <strong>{t("shifts.workedH", { hours: hours(minutes) })}</strong>
        {overnight && <span className="badge badge--blue">{t("shifts.endsNextDay")}</span>}
        <span className="spacer" />
        <button type="button" className="btn" onClick={() => void copyBreakdown()} aria-label={t("shifts.copyAria")}>
          {t("shifts.copy")}
        </button>
        <button type="button" className="btn" onClick={duplicate}>
          {t("shifts.duplicateNext")}
        </button>
        <button type="button" className="btn btn--danger" onClick={onRemove} aria-label={t("shifts.deleteAria")}>
          {t("shifts.delete")}
        </button>
        <span className="sr-only" role="status" aria-live="polite">
          {duplicateStatus}
        </span>
        <span className="sr-only" role="status" aria-live="polite">
          {copyStatus}
        </span>
      </div>
      <div className="field-grid">
        <label htmlFor={`${id}-s`}>
          {t("shifts.start")}
          <input id={`${id}-s`} type="time" value={shift.start} required onChange={(e) => e.target.value && set({ start: e.target.value })} />
        </label>
        <label htmlFor={`${id}-e`}>
          {t("shifts.end")}
          <input id={`${id}-e`} type="time" value={shift.end} required onChange={(e) => e.target.value && set({ end: e.target.value })} />
        </label>
      </div>
      {shift.breaks.map((b, i) => (
        <div className="field-grid shift-break" role="group" aria-label={t("shifts.breakGroup", { n: i + 1 })} key={i}>
          <label htmlFor={breakStartId(i)}>
            {t("shifts.breakFrom")}
            <input
              id={breakStartId(i)}
              type="time"
              value={b.start}
              onChange={(e) => setBreak(i, { start: e.target.value })}
            />
          </label>
          <label htmlFor={breakMinId(i)}>
            {t("shifts.breakMin")}
            <input
              id={breakMinId(i)}
              type="number"
              inputMode="numeric"
              min={0}
              max={240}
              step={5}
              value={b.minutes}
              onChange={(e) => {
                const v = Math.max(0, Math.min(240, Math.round(Number(e.target.value) || 0)));
                setBreak(i, { minutes: v });
              }}
            />
          </label>
          <button
            type="button"
            className="btn"
            style={{ alignSelf: "end" }}
            onClick={() => removeBreak(i)}
            aria-label={t("shifts.removeBreakAria", { n: i + 1 })}
          >
            {t("shifts.removeBreak")}
          </button>
        </div>
      ))}
      <div className="row">
        <button
          ref={addBreakRef}
          type="button"
          className="btn"
          disabled={shift.breaks.length >= MAX_BREAKS}
          onClick={addBreak}
        >
          {t("shifts.addBreak")}
        </button>
      </div>
      <details className="shift-move">
        <summary id={id + "-move-summary"}>{t("shifts.moveTitle")}</summary>
        <div className="row" style={{ marginTop: 8, alignItems: "end" }}>
          <label htmlFor={id + "-move-date"}>
            {t("shifts.newDate")}
            <input
              id={id + "-move-date"}
              type="date"
              min="2000-01-01"
              max="2099-12-31"
              value={moveDate}
              onChange={(e) => setMoveDate(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="btn"
            disabled={!canMoveTo(moveDate, shift.date)}
            onClick={() => {
              if (canMoveTo(moveDate, shift.date)) onMove(moveDate);
            }}
          >
            {t("shifts.move")}
          </button>
        </div>
      </details>
      {overlaps.length > 0 && (
        <ul className="shift-overlaps" data-testid="shift-overlaps" style={{ margin: 0, paddingLeft: 20 }}>
          {overlaps.map(({ other, minutes: overlapMinutes }) => (
            <li key={other.id}>
              {t("shifts.overlap", {
                date: shortDate(other.date, locale),
                start: other.start,
                end: other.end,
                n: overlapMinutes,
              })}
            </li>
          ))}
        </ul>
      )}
      <label className="shift-note" htmlFor={id + "-note"}>
        {t("shifts.note")}
        <input
          id={id + "-note"}
          type="text"
          maxLength={NOTE_MAX}
          autoComplete="off"
          value={shift.note ?? ""}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
    </div>
  );
}
