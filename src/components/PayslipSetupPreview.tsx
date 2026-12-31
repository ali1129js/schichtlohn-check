import { useState } from "react";
import type { ParsedPayslip } from "@/import/parser";
import { ambiguousEg2, matchBzSteps, matchTariffGroups } from "@/lib/tariffMatch";
import { REGIONS } from "@/lib/holidays";
import { CONFIDENCE_LABEL } from "@/import/parser";
import { ENTGELTGRUPPEN } from "@/rules/defaults";
import { SettingsSchema, type Settings } from "@/lib/model";
import type { DetectedSettingChange, InferredSettings } from "@/lib/settingsFromPayslip";
import { useI18n, type MessageKey } from "@/i18n";

type Key = DetectedSettingChange["key"];

export interface ReviewRow {
  key: Key;
  detected: string;
  selected: boolean;
  source: string;
  confidence: DetectedSettingChange["confidence"];
  note?: string;
}

const LABEL_KEY: Record<Key, MessageKey> = {
  eg: "setupReview.field.eg",
  baseRate: "setupReview.field.baseRate",
  bz: "setupReview.field.bz",
  nightPct: "setupReview.field.nightPct",
  sundayPct: "setupReview.field.sundayPct",
  holidayPct: "setupReview.field.holidayPct",
  overtimePct: "setupReview.field.overtimePct",
  surchargeBase: "setupReview.field.surchargeBase",
};

function parseNumber(text: string): number | null {
  // "25 % (5,13 €/h)": the percentage comes first, the rate in brackets is only information
  const head = text.split("(")[0] ?? text;
  const t = head.trim().replace(/\s|€|%|\/h/g, "").replace(",", ".");
  if (!/^[+-]?\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function parseEg(text: string): Settings["eg"] | null {
  const t = text.trim().toLowerCase().replace(/^(eg|entgeltgruppe)\s*/, "");
  if (/^(custom|individuell|eigener satz|custom rate)$/.test(t)) return "custom";
  return (ENTGELTGRUPPEN as readonly string[]).includes(t) ? (t as Settings["eg"]) : null;
}

function parseSurchargeBase(text: string): Settings["surchargeBase"] | null {
  const t = text.trim().toLowerCase();
  if (t.includes("+") || t.includes("branchenzuschlag") && t.includes("base +")) return "base+bz";
  if (t === "base+bz") return "base+bz";
  if (t === "base" || t.includes("only") || t.includes("nur")) return "base";
  return null;
}

/** Turn an edited detected value into a settings patch, or null when it is not valid. */
export function patchForEdit(key: Key, text: string, _change: DetectedSettingChange): Partial<Settings> | null {
  if (key === "eg") {
    const eg = parseEg(text);
    return eg ? { eg } : null;
  }
  if (key === "surchargeBase") {
    const base = parseSurchargeBase(text);
    return base ? { surchargeBase: base } : null;
  }
  const n = parseNumber(text);
  if (n === null || n < 0) return null;
  if (key === "bz") return { bzAuto: false, bzMode: "eur", bzEur: n };
  if (key === "baseRate") return n > 0 && n <= 1000 ? { baseRate: n } : null;
  if (n > 200) return null;
  return { [key]: n } as Partial<Settings>;
}

export function currentText(key: Key, st: Settings, t: (k: MessageKey) => string): string {
  switch (key) {
    case "eg":
      return st.eg === "custom" ? t("setupReview.custom") : "EG " + st.eg;
    case "baseRate":
      return st.baseRate.toLocaleString("de-DE", { minimumFractionDigits: 2 }) + " €/h";
    case "bz":
      return st.bzMode === "eur"
        ? st.bzEur.toLocaleString("de-DE", { minimumFractionDigits: 2 }) + " €/h"
        : st.bzPct.toLocaleString("de-DE") + " %";
    case "surchargeBase":
      return st.surchargeBase === "base+bz" ? t("setupReview.basePlusBz") : t("setupReview.baseOnly");
    default:
      return st[key].toLocaleString("de-DE") + " %";
  }
}

function detectedEqualsCurrent(key: Key, text: string, st: Settings, change: DetectedSettingChange): boolean {
  const patch = patchForEdit(key, text, change);
  if (!patch) return false;
  return Object.entries(patch).every(([k, v]) => (st as unknown as Record<string, unknown>)[k] === v);
}

export function initialRows(inferred: InferredSettings, st: Settings): ReviewRow[] {
  return inferred.changes.map((c) => {
    const detected = c.valueText;
    const unchanged = detectedEqualsCurrent(c.key, detected, st, c);
    return {
      key: c.key,
      detected,
      selected: c.confidence === "sicher" && !unchanged,
      source: c.source,
      confidence: c.confidence,
      ...(c.note ? { note: c.note } : {}),
    };
  });
}

export function PayslipSetupPreview({
  inferred,
  settings,
  onApply,
  onDismiss,
  parsed,
  onSavePayslip,
  payslipExists,
}: {
  inferred: InferredSettings;
  settings: Settings;
  onApply: (patch: Partial<Settings>) => string | null;
  onDismiss: () => void;
  parsed?: ParsedPayslip;
  onSavePayslip?: (month: string) => void;
  payslipExists?: (month: string) => boolean;
}) {
  const { t } = useI18n();
  const [rows, setRows] = useState<ReviewRow[]>(() => initialRows(inferred, settings));
  const [error, setError] = useState<string | null>(null);
  const [chosenEg, setChosenEg] = useState<string>("");
  const [region, setRegion] = useState(settings.region);
  const [weeklyHours, setWeeklyHours] = useState(String(settings.weeklyHours));
  const [nightStart, setNightStart] = useState(settings.nightStart);
  const [nightEnd, setNightEnd] = useState(settings.nightEnd);
  const [assignmentStart, setAssignmentStart] = useState("");
  const [appliedMonth, setAppliedMonth] = useState<string | null>(null);
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const byKey = new Map(inferred.changes.map((c) => [c.key, c]));

  const apply = () => {
    const chosen = rows.filter((r) => r.selected);
    if (!chosen.length) {
      setError(t("setupReview.noneSelected"));
      return;
    }
    let patch: Partial<Settings> = {};
    for (const row of chosen) {
      const change = byKey.get(row.key)!;
      const part = patchForEdit(row.key, row.detected, change);
      if (!part) {
        setError(t("setupReview.invalid", { name: t(LABEL_KEY[row.key]) }));
        return;
      }
      patch = { ...patch, ...part };
    }
    if (chosenEg) patch = { ...patch, eg: chosenEg as Settings["eg"] };
    const hours = Number(weeklyHours.replace(",", "."));
    if (Number.isFinite(hours)) patch = { ...patch, weeklyHours: hours };
    patch = { ...patch, region, nightStart, nightEnd };
    if (assignmentStart) patch = { ...patch, assignmentStart, bzByAssignmentDate: true };
    const problem = onApply(patch);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    if (parsed?.month?.value) setAppliedMonth(parsed.month.value);
  };

  return (
    <div className="stack" data-testid="payslip-setup-preview">
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">{t("setupReview.use")}</th>
              <th scope="col">{t("settings.setupColSetting")}</th>
              <th scope="col">{t("setupReview.current")}</th>
              <th scope="col">{t("settings.setupColDetected")}</th>
              <th scope="col">{t("setupReview.confidence")}</th>
              <th scope="col">{t("settings.setupColSource")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const change = byKey.get(row.key)!;
              const unchanged = detectedEqualsCurrent(row.key, row.detected, settings, change);
              const label = t(LABEL_KEY[row.key]);
              return (
                <tr key={row.key}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={t("setupReview.useField", { name: label })}
                      checked={row.selected}
                      onChange={(e) =>
                        setRows((rs) => rs.map((r) => (r.key === row.key ? { ...r, selected: e.target.checked } : r)))
                      }
                    />
                  </td>
                  <td>
                    {label}
                    {unchanged && <div className="small muted">{t("setupReview.unchanged")}</div>}
                  </td>
                  <td>{currentText(row.key, settings, t)}</td>
                  <td>
                    <input
                      className="num-input"
                      aria-label={t("setupReview.detectedField", { name: label })}
                      value={row.detected}
                      onChange={(e) =>
                        setRows((rs) =>
                          rs.map((r) => (r.key === row.key ? { ...r, detected: e.target.value, selected: true } : r)),
                        )
                      }
                    />
                    {row.note && <div className="small muted">{row.note}</div>}
                  </td>
                  <td>{CONFIDENCE_LABEL[row.confidence]}</td>
                  <td className="small muted">{row.source}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {inferred.notes.map((n) => (
        <p key={n} className="small muted">
          {n}
        </p>
      ))}
      <p className="small muted">{t("settings.setupManual", { items: inferred.manualCheck.join(", ") })}</p>

      {parsed && <TariffHints parsed={parsed} settings={settings} chosenEg={chosenEg} onChoose={setChosenEg} assignmentStart={assignmentStart} onAssignmentStart={setAssignmentStart} />}
      <fieldset className="stack">
        <legend>{t("setupMatch.remaining")}</legend>
        <p className="small muted">{t("setupMatch.notRead")}</p>
        <label>
          {t("setupMatch.region")}
          <select value={region} onChange={(e) => setRegion(e.target.value as Settings["region"])}>
            {REGIONS.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("setupMatch.weeklyHours")}
          <input value={weeklyHours} onChange={(e) => setWeeklyHours(e.target.value)} />
        </label>
        <label>
          {t("setupMatch.nightStart")}
          <input type="time" value={nightStart} onChange={(e) => setNightStart(e.target.value)} />
        </label>
        <label>
          {t("setupMatch.nightEnd")}
          <input type="time" value={nightEnd} onChange={(e) => setNightEnd(e.target.value)} />
        </label>
      </fieldset>
      {appliedMonth && (
        <p>
          <a href={"?month=" + appliedMonth + "#payslip"}>{t("setupMatch.openPayslip", { name: appliedMonth })}</a>{" "}
          {onSavePayslip && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                if (payslipExists?.(appliedMonth) && !window.confirm(t("setupMatch.replaceConfirm"))) return;
                onSavePayslip(appliedMonth);
                setSaveNote(t("setupMatch.saved"));
              }}
            >
              {t("setupMatch.savePayslip")}
            </button>
          )}
          {saveNote && <span role="status"> {saveNote}</span>}
        </p>
      )}
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <div className="row">
        {rows.length > 0 && (
          <button type="button" className="btn btn--primary" onClick={apply}>
            {t("settings.setupApply")}
          </button>
        )}
        <button type="button" className="btn" onClick={onDismiss}>
          {t("settings.setupDismiss")}
        </button>
      </div>
    </div>
  );
}

export function validateSettings(next: Settings): Settings | null {
  const ok = SettingsSchema.safeParse(next);
  return ok.success ? ok.data : null;
}


function TariffHints({
  parsed,
  settings,
  chosenEg,
  onChoose,
  assignmentStart,
  onAssignmentStart,
}: {
  parsed: ParsedPayslip;
  settings: Settings;
  chosenEg: string;
  onChoose: (eg: string) => void;
  assignmentStart: string;
  onAssignmentStart: (v: string) => void;
}) {
  const { t } = useI18n();
  const base = parsed.lines.grundlohn?.rate ?? parsed.summary.stundenlohn?.value;
  const printed = parsed.info.find((i) => /entgeltgruppe|^eg$/i.test(i.label.trim()));
  const printedKnown = printed ? /2[ab]|\b[13-9]\b/.test(printed.value) : false;
  const matches = base !== undefined && !printedKnown ? matchTariffGroups(base, parsed.month?.value) : [];
  const eg2 = ambiguousEg2(parsed);
  const bz = parsed.lines.branchenzuschlag?.rate;
  const steps = base !== undefined && bz !== undefined ? matchBzSteps(base, bz, settings.eg) : [];
  return (
    <div className="stack" data-testid="tariff-match">
      {eg2 && (
        <p>
          {t("setupMatch.eg2")}{" "}
          <button type="button" className="btn" onClick={() => onChoose("2a")}>EG 2a</button>{" "}
          <button type="button" className="btn" onClick={() => onChoose("2b")}>EG 2b</button>
        </p>
      )}
      {!printed && matches.length === 1 && (
        <p>
          {t("setupMatch.unique", { name: "EG " + matches[0]!.eg })} <span className="badge">prüfen</span>{" "}
          <button type="button" className="btn" onClick={() => onChoose(matches[0]!.eg)}>
            {t("setupMatch.useSuggestion")}
          </button>
        </p>
      )}
      {!printed && matches.length > 1 && (
        <p>
          {t("setupMatch.several")}{" "}
          {matches.map((m) => (
            <button key={m.eg + m.kind} type="button" className="btn" onClick={() => onChoose(m.eg)}>
              EG {m.eg}
            </button>
          ))}
        </p>
      )}
      {!printed && base !== undefined && matches.length === 0 && !eg2 && <p>{t("setupMatch.none")}</p>}
      {steps.length > 0 && (
        <p>
          {t("setupMatch.bzStep", { name: steps.map((s) => s.pct + " %").join(", ") })}
          <label>
            {t("setupMatch.assignmentStart")}
            <input type="date" value={assignmentStart} onChange={(e) => onAssignmentStart(e.target.value)} />
          </label>
        </p>
      )}
      {chosenEg && <p role="status">{t("setupMatch.chosen", { name: chosenEg })}</p>}
    </div>
  );
}
