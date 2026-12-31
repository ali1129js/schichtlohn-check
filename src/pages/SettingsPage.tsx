import { OCR_CONFIG } from "@/ocr/config";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { RuleBadge } from "@/components/RuleBadge";
import { useI18n } from "@/i18n";
import { PdfImportError } from "@/import/pdfText";
import { applyPreview, buildPreview, toLabelMap } from "@/import/preview";
import type { ParsedPayslip } from "@/import/parser";
import { base64ToBytes, importPayslipFile } from "@/import/source";
import { calcMonth, cents, ratesForDate } from "@/lib/calc";
import { experienceOnDate } from "@/lib/experience";
import { eur, num2, todayISO } from "@/lib/format";
import { LOCAL_HOLIDAYS, REGIONS, type LocalHolidayId } from "@/lib/holidays";
import { OPEN_HOLIDAYS_ORIGIN } from "@/lib/holidays-remote";
import { defaultSettings, SettingsSchema, type Settings } from "@/lib/model";
import { inferSettingsFromPayslip, type InferredSettings } from "@/lib/settingsFromPayslip";
import { PayslipSetupPreview, validateSettings } from "@/components/PayslipSetupPreview";
import { browserKV, DATA_KEY, saveData } from "@/lib/storage";
import {
  AZK_PAYOUT_BASE,
  BASE_HOURS_MODE,
  BZ_CHEMIE_RULE,
  BZ_HOURS,
  bzPercentFor,
  COMBINE_RULE,
  ENTGELTGRUPPEN,
  ETV_RULE,
  ERFAHRUNGSZUSCHLAG_RULE,
  etvRate,
  HOLIDAY_PCT,
  IGBCE_CHEMIE_GROUPS,
  IGBCE_CHEMIE_RULE,
  igbceChemieStepLabel,
  igbceChemieTable,
  NIGHT_PCT,
  NIGHT_WINDOW,
  OVERTIME_BASE,
  OVERTIME_PCT,
  OVERTIME_THRESHOLD_PCT,
  SUNDAY_PCT,
  SURCHARGE_BASE,
  SURCHARGE_ROUNDING,
  WEEKLY_HOURS,
  type Entgeltgruppe,
  type IgbceChemieGroup,
  type RuleValue,
} from "@/rules/defaults";
import { useData } from "@/state/DataContext";
import { useHolidaySync } from "@/state/HolidaySync";

function Field({ label, htmlFor, rule, children, hint }: { label: string; htmlFor: string; rule?: RuleValue<unknown>; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="field">
      <div className="field__label">
        <label htmlFor={htmlFor}>{label}</label>
        {rule && <RuleBadge rule={rule} />}
      </div>
      {children}
      {hint && <p className="small muted">{hint}</p>}
    </div>
  );
}


function appliedCount(patch: Partial<Settings>): number {
  const keys = new Set<string>();
  for (const k of Object.keys(patch)) keys.add(k === "bzAuto" || k === "bzMode" || k === "bzEur" ? "bz" : k);
  return keys.size;
}

export function SettingsPage() {
  const { data, setSettings, setPayslip } = useData();
  const { t } = useI18n();
  const st = data.settings;
  const sync = useHolidaySync();
  const today = todayISO();

  const update = (patch: Partial<Settings>) => {
    let next = { ...st, ...patch };
    if (next.bzAuto && next.eg !== "custom") next = { ...next, bzPct: bzPercentFor(next.eg, next.bzMonths) };
    const ok = SettingsSchema.safeParse(next);
    if (ok.success) setSettings(ok.data);
  };
  const num = (v: string) => (v === "" ? NaN : Number(v));
  const rt = ratesForDate(st, today);
  const tableRate = st.eg === "custom" ? null : etvRate(st.eg, today);
  const april2027Rate = st.eg === "custom" ? null : etvRate(st.eg, "2027-04-01");
  const datedPreview = (() => {
    if (st.eg === "custom" || st.followTariffByDate) return null;
    const months = [...new Set(data.shifts.map((s) => s.date.slice(0, 7)))].sort();
    let fixedSum = 0;
    let datedSum = 0;
    const enabledSt: Settings = { ...st, followTariffByDate: true };
    for (const m of months) {
      const vac = data.payslips[m]?.lines.tarifurlaub?.hours ?? 0;
      const pay = data.payslips[m]?.lines.freizeit?.hours ?? 0;
      fixedSum += calcMonth(data.shifts, m, st, vac, pay).total;
      datedSum += calcMonth(data.shifts, m, enabledSt, vac, pay).total;
    }
    return { monthsCount: months.length, diff: cents(datedSum - fixedSum) };
  })();

  const igbceTable = igbceChemieTable(today);
  const [igbceGroup, setIgbceGroup] = useState<IgbceChemieGroup>("1");
  const [igbceYears, setIgbceYears] = useState<number>(0);
  const igbceSteps = igbceTable.groups[igbceGroup];
  const igbceStep = igbceSteps.find((s) => s.fromYears === igbceYears) ?? igbceSteps[0]!;

  const setupFileRef = useRef<HTMLInputElement>(null);
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupDrag, setSetupDrag] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [undoSettings, setUndoSettings] = useState<Settings | null>(null);
  const appliedRef = useRef<Settings | null>(null);
  const [inferred, setInferred] = useState<InferredSettings | null>(null);
  const [setupParsed, setSetupParsed] = useState<ParsedPayslip | null>(null);
  const [setupDone, setSetupDone] = useState<string | null>(null);

  const runPayslipSetup = async (load: () => Promise<{ bytes: Uint8Array; name: string }>) => {
    setSetupBusy(true);
    setSetupError(null);
    setSetupDone(null);
    setInferred(null);
    try {
      const { bytes, name } = await load();
      const imported = await importPayslipFile(bytes, name, {
        labelMap: toLabelMap(data.labelMap),
        convertHeic: async (b) => (await import("@/import/heic")).convertHeicInBrowser(b),
        ocr: async () => {
          const { detectEnv, startOcr } = await import("@/ocr/engines");
          return startOcr(OCR_CONFIG, detectEnv({ graniteDocling: st.ocrVlm }));
        },
      });
      setSetupParsed(imported.parsed);
      setInferred(inferSettingsFromPayslip(imported.parsed, st));
    } catch (e) {
      setSetupError(e instanceof PdfImportError ? e.message : `Could not read payslip (${e instanceof Error ? e.message : "unknown error"}).`);
    } finally {
      setSetupBusy(false);
      if (setupFileRef.current) setupFileRef.current.value = "";
    }
  };

  const onSetupFile = (f: File | undefined) => f && void runPayslipSetup(async () => ({ bytes: new Uint8Array(await f.arrayBuffer()), name: f.name }));
  const onSampleSetup = () =>
    void runPayslipSetup(async () => {
      const { SAMPLE_PAYSLIP_PDF_BASE64 } = await import("@/import/samplePayslipPdf");
      return { bytes: base64ToBytes(SAMPLE_PAYSLIP_PDF_BASE64), name: "Musterabrechnung-03-2026.pdf" };
    });

  // SL-38: undo stays available until another setting changes or the page is left.
  useEffect(() => {
    if (undoSettings && appliedRef.current && JSON.stringify(st) !== JSON.stringify(appliedRef.current)) {
      setUndoSettings(null);
      appliedRef.current = null;
    }
  }, [st, undoSettings]);

  const applyDetected = (patch: Partial<Settings>): string | null => {
    let next = { ...st, ...patch };
    if (next.bzAuto && next.eg !== "custom") next = { ...next, bzPct: bzPercentFor(next.eg, next.bzMonths) };
    const valid = validateSettings(next);
    if (!valid) return t("setupReview.invalidResult");
    try {
      // Check that the result can be written before changing the settings in memory.
      const probe = browserKV();
      const before = probe.getItem(DATA_KEY);
      saveData(probe, { ...data, settings: valid });
      if (before !== null) probe.setItem(DATA_KEY, before);
      else localStorage.removeItem(DATA_KEY);
    } catch (e) {
      return t("setupReview.saveFailed", { name: e instanceof Error ? e.message : "" });
    }
    const previous = st;
    setSettings(valid);
    appliedRef.current = valid;
    setUndoSettings(previous);
    setSetupDone(t("setupReview.applied", { count: appliedCount(patch) }));
    return null;
  };

  const undoDetected = () => {
    if (!undoSettings) return;
    setSettings(undoSettings);
    setUndoSettings(null);
    appliedRef.current = null;
    setSetupDone(t("setupReview.undone"));
  };

  return (
    <>
      <h2>{t("settings.title")}</h2>
      <div className="alert alert--info" role="note">
        <strong>{t("settings.nationwideStrong")}</strong> {t("settings.nationwideRest")}
      </div>

      <section
        className={`card stack${setupDrag ? " drop-zone--active" : ""}`}
        aria-label={t("settings.setupTitle")}
        onDragOver={(e) => {
          e.preventDefault();
          setSetupDrag(true);
        }}
        onDragLeave={() => setSetupDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setSetupDrag(false);
          onSetupFile(e.dataTransfer.files?.[0]);
        }}
      >
        <h3>{t("settings.setupTitle")}</h3>
        <p className="small muted">{t("settings.setupDesc")}</p>
        <div className="row">
          <label className="btn btn--primary file-btn">
            {setupBusy ? t("settings.setupReading") : t("settings.setupPick")}
            <input
              ref={setupFileRef}
              type="file"
              disabled={setupBusy}
              accept=".pdf,application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif"
              onChange={(e) => onSetupFile(e.target.files?.[0])}
            />
          </label>
          <button type="button" className="btn" disabled={setupBusy} onClick={onSampleSetup}>
            {t("settings.setupSample")}
          </button>
        </div>
        {setupError && (
          <div role="alert" className="alert">
            {setupError}
          </div>
        )}
        {setupDone && (
          <div role="status" className="alert alert--ok">
            {setupDone}
            {undoSettings && (
              <button type="button" className="btn" onClick={undoDetected}>
                {t("setupReview.undo")}
              </button>
            )}
          </div>
        )}
        {inferred && (
          <div className="stack">
            <p className="small">
              <strong>{t("settings.setupDetectedNoFile")}</strong>
            </p>
<PayslipSetupPreview
              inferred={inferred}
              settings={st}
              onApply={applyDetected}
              onDismiss={() => setInferred(null)}
              parsed={setupParsed ?? undefined}
              payslipExists={(month) => Boolean(data.payslips[month])}
              onSavePayslip={(month) => {
                if (!setupParsed) return;
                const fields = buildPreview(setupParsed);
                const saved = applyPreview(fields, data.payslips[month] ?? { lines: {} }, setupParsed.payType);
                if (saved.ok) setPayslip(month, saved.payslip);
              }}
            />
          </div>
        )}
      </section>

      <section className="card stack">
        <h3>{t("settings.payTitle")}</h3>
        <Field label={t("settings.egLabel")} htmlFor="eg" rule={ETV_RULE}>
          <select
            id="eg"
            value={st.eg}
            onChange={(e) => {
              const eg = e.target.value as Entgeltgruppe | "custom";
              if (eg === "custom") {
                update({ eg, followTariffByDate: false });
              } else {
                const rate = etvRate(eg, today);
                const enableByDate = st.eg === "custom" ? true : st.followTariffByDate;
                update({ eg, followTariffByDate: enableByDate, ...(rate !== null ? { baseRate: rate } : {}) });
              }
            }}
          >
            {ENTGELTGRUPPEN.map((g) => (
              <option key={g} value={g}>
                EG {g}
                {etvRate(g, today) !== null ? ` · ${num2(etvRate(g, today)!)} €` : ""}
              </option>
            ))}
            <option value="custom">{t("settings.egCustom")}</option>
          </select>
        </Field>
        <Field
          label={t("settings.baseLabel")}
          htmlFor="base"
          hint={
            tableRate !== null && tableRate !== st.baseRate ? (
              <>
                {t("settings.baseTableToday", { rate: num2(tableRate) })}{" "}
                <button type="button" className="linklike" onClick={() => update({ baseRate: tableRate })}>
                  {t("settings.baseUseIt")}
                </button>{" "}
                {t("settings.baseHintSuffix")}
              </>
            ) : (
              t("settings.baseHintDefault")
            )
          }
        >
          <input id="base" type="number" step="0.01" min="0" inputMode="decimal" value={st.baseRate} onChange={(e) => update({ baseRate: num(e.target.value), followTariffByDate: false })} />
        </Field>
        {st.eg !== "custom" && (
          <div className="stack" style={{ gap: 6 }}>
            <label className="check">
              <input
                id="follow-tariff-by-date"
                type="checkbox"
                checked={st.followTariffByDate}
                onChange={(e) => update({ followTariffByDate: e.target.checked })}
              />
              <span>{t("settings.followTariffByDate")}</span>
            </label>
            <p className="small muted">{t("settings.followTariffHint")}</p>
            {datedPreview && tableRate !== null && april2027Rate !== null && (
              <div className="alert alert--info" role="note" data-testid="dated-tariff-preview">
                <strong>{t("settings.followTariffPreviewTitle")}</strong>{" "}
                {t("settings.followTariffPreviewRates", {
                  todayRate: num2(tableRate),
                  nextRate: num2(april2027Rate),
                  fixedRate: num2(st.baseRate),
                })}{" "}
                {datedPreview.monthsCount > 0 && datedPreview.diff !== 0
                  ? t("settings.followTariffPreviewDiff", {
                      months: datedPreview.monthsCount,
                      diff: (datedPreview.diff > 0 ? "+" : "") + eur(datedPreview.diff),
                    })
                  : t("settings.followTariffPreviewSame")}{" "}
                <button type="button" className="linklike" onClick={() => update({ followTariffByDate: true })}>
                  {t("settings.followTariffEnable")}
                </button>
              </div>
            )}
          </div>
        )}

        <fieldset className="line-fields stack" data-testid="experience-section">
          <legend>
            {t("settings.experienceLegend")} <RuleBadge rule={{ ...ERFAHRUNGSZUSCHLAG_RULE, value: ERFAHRUNGSZUSCHLAG_RULE.standard }} compact />
          </legend>
          <label className="check">
            <input
              id="experience-enabled"
              type="checkbox"
              checked={st.experienceEnabled}
              onChange={(e) => update({ experienceEnabled: e.target.checked })}
            />
            <span>{t("settings.experienceEnable")}</span>
          </label>
          <p className="small muted">{t("settings.experienceHint")}</p>
          {st.experienceEnabled && (
            <div className="stack" style={{ gap: 8 }}>
              <Field label={t("settings.employmentStart")} htmlFor="employment-start">
                <input
                  id="employment-start"
                  type="date"
                  value={st.employmentStart ?? ""}
                  onChange={(e) => update({ employmentStart: e.target.value || undefined })}
                />
              </Field>
              <Field label={t("settings.assignmentStart")} htmlFor="experience-assignment-start" hint={t("settings.experienceAssignmentHint")}>
                <input
                  id="experience-assignment-start"
                  type="date"
                  value={st.assignmentStart ?? ""}
                  onChange={(e) => update({ assignmentStart: e.target.value || undefined })}
                />
              </Field>
              <Field label={t("settings.experienceRule")} htmlFor="experience-rule">
                <select
                  id="experience-rule"
                  value={st.experienceRule}
                  onChange={(e) => update({ experienceRule: e.target.value as Settings["experienceRule"] })}
                >
                  <option value="standard">{t("settings.experienceRuleStandard")}</option>
                  <option value="transitional">{t("settings.experienceRuleTransitional")}</option>
                </select>
              </Field>
              <p className="small muted" data-testid="experience-preview">
                {(() => {
                  const base = st.followTariffByDate && st.eg !== "custom" ? (etvRate(st.eg, today) ?? st.baseRate) : st.baseRate;
                  const ex = experienceOnDate(st, today, base);
                  if (ex.kind === "none") return t("settings.experienceNone");
                  return t("settings.experienceToday", { supplement: num2(ex.supplement), resulting: num2(ex.resulting) });
                })()}
              </p>
              {st.experienceRule === "transitional" && today >= ERFAHRUNGSZUSCHLAG_RULE.transitional.standardFrom && (
                <p className="small muted">{t("settings.experienceSwitched")}</p>
              )}
              <p className="small muted">{t("settings.experienceBzUnconfirmed")}</p>
            </div>
          )}
        </fieldset>

        <fieldset className="line-fields stack">
          <legend>
            {t("settings.igbceLegend", { date: igbceTable.validFrom.split("-").reverse().join(".") })}{" "}
            <RuleBadge rule={IGBCE_CHEMIE_RULE} compact />
          </legend>
          <p className="small muted">
            {t("settings.igbceDesc", { pct: igbceTable.increasePct ? ` (+${igbceTable.increasePct.toLocaleString("de-DE")} %)` : "" })}
          </p>
          <div className="row">
            <div className="field">
              <label htmlFor="igbce-eg">{t("settings.igbceEg")}</label>
              <select
                id="igbce-eg"
                value={igbceGroup}
                onChange={(e) => {
                  const nextGroup = e.target.value as IgbceChemieGroup;
                  setIgbceGroup(nextGroup);
                  const nextSteps = igbceTable.groups[nextGroup];
                  if (!nextSteps.some((s) => s.fromYears === igbceYears)) {
                    setIgbceYears(nextSteps[0]!.fromYears);
                  }
                }}
              >
                {IGBCE_CHEMIE_GROUPS.map((g) => {
                  const first = igbceTable.groups[g][0]!;
                  const multi = igbceTable.groups[g].length > 1;
                  const summary =
                    first.hourly !== undefined
                      ? `${multi ? t("settings.igbceFrom") : ""}${num2(first.hourly)} €/h`
                      : `${multi ? t("settings.igbceFrom") : ""}${first.monthly.toLocaleString("de-DE")} €/mo`;
                  return (
                    <option key={g} value={g}>
                      EG {g} · {summary}
                    </option>
                  );
                })}
              </select>
            </div>
            <div className="field">
              <label htmlFor="igbce-step">{t("settings.igbceStep")}</label>
              <select
                id="igbce-step"
                value={igbceStep.fromYears}
                disabled={igbceSteps.length <= 1}
                onChange={(e) => setIgbceYears(Number(e.target.value))}
              >
                {igbceSteps.map((s) => (
                  <option key={s.fromYears} value={s.fromYears}>
                    {igbceChemieStepLabel(s.fromYears, igbceSteps.length)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {igbceStep.hourly !== undefined ? (
            <div className="stack">
              <div className="row">
                <span className="small">
                  <strong>
                    {igbceStep.monthly.toLocaleString("de-DE")} {t("settings.igbcePerMonth")}
                  </strong>{" "}
                  · <strong>{num2(igbceStep.hourly)} €/h</strong>
                </span>
                <button type="button" className="btn" onClick={() => update({ eg: "custom", baseRate: igbceStep.hourly! })}>
                  {t("settings.igbceUseHourly", { rate: num2(igbceStep.hourly) })}
                </button>
              </div>
              <p className="small muted">{t("settings.igbceApplyHint")}</p>
            </div>
          ) : (
            <p className="small muted" role="note">
              <strong>
                {igbceStep.monthly.toLocaleString("de-DE")} {t("settings.igbcePerMonth")}
              </strong>{" "}
              {t("settings.igbceMonthlyOnly", { eg: igbceGroup })}
            </p>
          )}
        </fieldset>

        {st.eg !== "custom" && (
          <div className="stack" style={{ gap: 8 }}>
            <label className="check">
              <input
                id="bz-by-assignment"
                type="checkbox"
                checked={st.bzByAssignmentDate}
                onChange={(e) =>
                  update({
                    bzByAssignmentDate: e.target.checked,
                    ...(e.target.checked && !st.assignmentStart ? { assignmentStart: today } : {}),
                  })
                }
              />
              <span>{t("settings.bzByAssignmentDate")}</span>
            </label>
            <p className="small muted">{t("settings.bzByAssignmentHint")}</p>
            {st.bzByAssignmentDate && (
              <div className="stack" style={{ gap: 8 }}>
                <Field label={t("settings.assignmentStart")} htmlFor="assignment-start" rule={BZ_CHEMIE_RULE}>
                  <input
                    id="assignment-start"
                    type="date"
                    value={st.assignmentStart ?? ""}
                    onChange={(e) => update({ assignmentStart: e.target.value || undefined })}
                  />
                </Field>
                <div className="stack" style={{ gap: 6 }}>
                  <span className="small" style={{ fontWeight: 600 }}>{t("settings.interruptionsTitle")}</span>
                  {st.assignmentInterruptions.map((inter, idx) => (
                    <div key={idx} className="row" style={{ gap: 6 }}>
                      <label className="small">
                        {t("settings.interruptionFrom")}{" "}
                        <input
                          type="date"
                          value={inter.from}
                          onChange={(e) => {
                            const next = st.assignmentInterruptions.map((x, i) => (i === idx ? { ...x, from: e.target.value, to: x.to < e.target.value ? e.target.value : x.to } : x));
                            update({ assignmentInterruptions: next });
                          }}
                        />
                      </label>
                      <label className="small">
                        {t("settings.interruptionTo")}{" "}
                        <input
                          type="date"
                          value={inter.to}
                          onChange={(e) => {
                            const next = st.assignmentInterruptions.map((x, i) => (i === idx ? { ...x, to: e.target.value } : x));
                            update({ assignmentInterruptions: next });
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => update({ assignmentInterruptions: st.assignmentInterruptions.filter((_, i) => i !== idx) })}
                      >
                        {t("settings.interruptionRemove")}
                      </button>
                    </div>
                  ))}
                  <div>
                    <button
                      type="button"
                      className="btn"
                      onClick={() =>
                        update({
                          assignmentInterruptions: [...st.assignmentInterruptions, { from: st.assignmentStart ?? today, to: st.assignmentStart ?? today }],
                        })
                      }
                    >
                      {t("settings.interruptionAdd")}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {!st.bzByAssignmentDate && (
        <>
        <Field label={t("settings.bzMonths")} htmlFor="bzm" rule={BZ_CHEMIE_RULE} hint={t("settings.bzMonthsHint")}>
          <input id="bzm" type="number" min="0" max="240" step="1" value={st.bzMonths} onChange={(e) => update({ bzMonths: Math.round(num(e.target.value)) })} />
        </Field>
        <Field label={t("settings.bzMode")} htmlFor="bzmode" hint={t("settings.bzModeHint")}>
          <select id="bzmode" value={st.bzMode} onChange={(e) => update({ bzMode: e.target.value as Settings["bzMode"], bzEur: st.bzEur || rt.bz })}>
            <option value="pct">{t("settings.bzModePct")}</option>
            <option value="eur">{t("settings.bzModeEur")}</option>
          </select>
        </Field>
        {st.bzMode === "pct" ? (
          <Field label={t("settings.bzPct")} htmlFor="bzp" hint={t("settings.bzPctHint", { bz: num2(rt.bz), withBz: num2(rt.withBz) })}>
            <div className="row">
              <input
                id="bzp"
                type="number"
                min="0"
                max="100"
                step="0.1"
                value={st.bzPct}
                disabled={st.bzAuto && st.eg !== "custom"}
                onChange={(e) => update({ bzPct: num(e.target.value) })}
              />
              <label className="inline-label">
                <input type="checkbox" checked={st.bzAuto} onChange={(e) => update({ bzAuto: e.target.checked })} /> {t("settings.bzFromTable")}
              </label>
            </div>
          </Field>
        ) : (
          <Field label={t("settings.bzEur")} htmlFor="bze" hint={t("settings.bzEurHint", { pct: num2(rt.bzPct), withBz: num2(rt.withBz) })}>
            <input id="bze" type="number" min="0" max="100" step="0.01" inputMode="decimal" value={st.bzEur} onChange={(e) => update({ bzEur: num(e.target.value) })} />
          </Field>
        )}
        </>
        )}

        <div className="stack" style={{ gap: 6 }}>
          <label className="check">
            <input
              id="bz-cap-enable"
              type="checkbox"
              checked={st.bzCapEnabled}
              onChange={(e) => update({ bzCapEnabled: e.target.checked })}
            />
            <span>{t("settings.bzCapEnable")}</span>
          </label>
          <p className="small muted">{t("settings.bzCapHint")}</p>
          {st.bzCapEnabled && (
            <Field
              label={t("settings.comparablePay")}
              htmlFor="comparable-pay"
              hint={t("settings.bzCapPreview", { uncapped: num2(rt.uncappedBz), capped: num2(rt.bz) })}
            >
              <input
                id="comparable-pay"
                type="number"
                min="0"
                max="1000"
                step="0.01"
                inputMode="decimal"
                value={st.comparableHourlyPay}
                onChange={(e) => update({ comparableHourlyPay: num(e.target.value) })}
              />
            </Field>
          )}
        </div>
      </section>

      <section className="card stack">
        <h3>{t("settings.scheduleTitle")}</h3>
        <Field label={t("settings.weeklyHours")} htmlFor="wh" rule={WEEKLY_HOURS}>
          <input id="wh" type="number" min="1" max="60" step="0.5" value={st.weeklyHours} onChange={(e) => update({ weeklyHours: num(e.target.value) })} />
        </Field>
        <Field label={t("settings.regionLabel")} htmlFor="region" hint={t("settings.regionHint")}>
          <select id="region" value={st.region} onChange={(e) => update({ region: e.target.value as Settings["region"] })}>
            {REGIONS.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("settings.nightWindow")} htmlFor="ns" rule={NIGHT_WINDOW}>
          <div className="row">
            <input id="ns" type="time" value={st.nightStart} onChange={(e) => e.target.value && update({ nightStart: e.target.value })} />
            <span>{t("settings.nightTo")}</span>
            <input id="ne" type="time" aria-label={t("settings.nightEndAria")} value={st.nightEnd} onChange={(e) => e.target.value && update({ nightEnd: e.target.value })} />
          </div>
        </Field>
        <Field label={t("settings.nightPct")} htmlFor="np" rule={NIGHT_PCT} hint={`= ${num2(rt.surcharge.night)} €/h`}>
          <input id="np" type="number" min="0" max="300" step="1" value={st.nightPct} onChange={(e) => update({ nightPct: num(e.target.value) })} />
        </Field>
        <Field label={t("settings.sundayPct")} htmlFor="sp" rule={SUNDAY_PCT} hint={`= ${num2(rt.surcharge.sunday)} €/h`}>
          <input id="sp" type="number" min="0" max="300" step="1" value={st.sundayPct} onChange={(e) => update({ sundayPct: num(e.target.value) })} />
        </Field>
        <Field label={t("settings.holidayPct")} htmlFor="hp" rule={HOLIDAY_PCT} hint={`= ${num2(rt.surcharge.holiday)} €/h`}>
          <input id="hp" type="number" min="0" max="300" step="1" value={st.holidayPct} onChange={(e) => update({ holidayPct: num(e.target.value) })} />
        </Field>
        <Field label={t("settings.overtimePct")} htmlFor="op" rule={OVERTIME_PCT} hint={`= ${num2(rt.overtime)} €/h`}>
          <input id="op" type="number" min="0" max="300" step="1" value={st.overtimePct} onChange={(e) => update({ overtimePct: num(e.target.value) })} />
        </Field>
      </section>

      <details className="card stack" data-testid="advanced-settings">
        <summary>
          <strong>{t("settings.advancedSummary")}</strong> <span className="small muted">{t("settings.advancedHint")}</span>
        </summary>
        <div className="stack">
          <Field label={t("settings.bzHours")} htmlFor="bzh" rule={BZ_HOURS}>
            <select id="bzh" value={st.bzHours} onChange={(e) => update({ bzHours: e.target.value as Settings["bzHours"] })}>
              <option value="paid">{t("settings.bzHoursPaid")}</option>
              <option value="base">{t("settings.bzHoursBase")}</option>
            </select>
          </Field>
          <Field label={t("settings.azkBase")} htmlFor="azp" rule={AZK_PAYOUT_BASE}>
            <select id="azp" value={st.azkPayoutBase} onChange={(e) => update({ azkPayoutBase: e.target.value as Settings["azkPayoutBase"] })}>
              <option value="base">{t("settings.azkBaseOnly")}</option>
              <option value="base+bz">{t("settings.azkBaseCombined")}</option>
            </select>
          </Field>
          <Field label={t("settings.baseHoursMode")} htmlFor="bhm" rule={BASE_HOURS_MODE}>
            <select id="bhm" value={st.baseHoursMode} onChange={(e) => update({ baseHoursMode: e.target.value as Settings["baseHoursMode"] })}>
              <option value="worked">{t("settings.baseHoursWorked")}</option>
              <option value="contract">{t("settings.baseHoursContract")}</option>
            </select>
          </Field>
          <Field label={t("settings.overtimeThreshold")} htmlFor="ot" rule={OVERTIME_THRESHOLD_PCT}>
            <input id="ot" type="number" min="0" max="100" step="1" value={st.overtimeThresholdPct} onChange={(e) => update({ overtimeThresholdPct: num(e.target.value) })} />
          </Field>
          <Field label={t("settings.combine")} htmlFor="comb" rule={COMBINE_RULE}>
            <select id="comb" value={st.combine} onChange={(e) => update({ combine: e.target.value as Settings["combine"] })}>
              <option value="highest">{t("settings.combineHighest")}</option>
              <option value="sum">{t("settings.combineSum")}</option>
            </select>
          </Field>
          <Field label={t("settings.surchargeBase")} htmlFor="sb" rule={SURCHARGE_BASE}>
            <select id="sb" value={st.surchargeBase} onChange={(e) => update({ surchargeBase: e.target.value as Settings["surchargeBase"] })}>
              <option value="base">{t("settings.baseOnly")}</option>
              <option value="base+bz">{t("settings.basePlusBz")}</option>
            </select>
          </Field>
          <Field label={t("settings.overtimeBase")} htmlFor="ob" rule={OVERTIME_BASE}>
            <select id="ob" value={st.overtimeBase} onChange={(e) => update({ overtimeBase: e.target.value as Settings["overtimeBase"] })}>
              <option value="base">{t("settings.baseOnly")}</option>
              <option value="base+bz">{t("settings.basePlusBz")}</option>
            </select>
          </Field>
          <Field label={t("settings.rounding")} htmlFor="sr" rule={SURCHARGE_ROUNDING}>
            <select id="sr" value={st.surchargeRounding} onChange={(e) => update({ surchargeRounding: e.target.value as Settings["surchargeRounding"] })}>
              <option value="amount">{t("settings.roundAmount")}</option>
              <option value="rate">{t("settings.roundRate")}</option>
            </select>
          </Field>
          <label className="inline-label">
            <input type="checkbox" checked={st.eveAsHoliday} onChange={(e) => update({ eveAsHoliday: e.target.checked })} /> {t("settings.eveAsHoliday")}
          </label>

          {LOCAL_HOLIDAYS.filter((h) => h.region === st.region).map((h) => {
            const on = st.localHolidays.includes(h.id);
            const toggle = (checked: boolean) =>
              update({
                localHolidays: checked
                  ? (Array.from(new Set([...st.localHolidays, h.id])) as LocalHolidayId[])
                  : st.localHolidays.filter((id) => id !== h.id),
              });
            return (
              <Field
                key={h.id}
                label={h.name}
                htmlFor={`local-holiday-${h.id}`}
                hint={
                  <>
                    {h.area} {h.source} ({h.asOf.replace(/(\d{4})-(\d{2})-(\d{2})/, "$3.$2.$1")}).
                  </>
                }
              >
                <label className="inline-label">
                  <input id={`local-holiday-${h.id}`} type="checkbox" checked={on} onChange={(e) => toggle(e.target.checked)} /> {t("settings.localHolidayEnable")}
                </label>
              </Field>
            );
          })}
          {LOCAL_HOLIDAYS.some((h) => h.region === st.region) ? (
            <p className="small muted">{t("settings.localHolidaySome")}</p>
          ) : (
            <p className="small muted">{t("settings.localHolidayNone")}</p>
          )}

          <Field label={t("settings.holidayFetch")} htmlFor="holiday-fetch" hint={t("settings.holidayFetchHint", { origin: OPEN_HOLIDAYS_ORIGIN })}>
            <label className="inline-label">
              <input id="holiday-fetch" type="checkbox" checked={st.holidayFetch} onChange={(e) => update({ holidayFetch: e.target.checked })} /> {t("settings.holidayFetchToggle")}
            </label>
          </Field>
          {st.holidayFetch && (
            <>
              <Field label={t("settings.holidaySource")} htmlFor="holiday-source" hint={t("settings.holidaySourceHint")}>
                <select id="holiday-source" value={st.holidaySource} onChange={(e) => update({ holidaySource: e.target.value as Settings["holidaySource"] })}>
                  <option value="builtin">{t("settings.holidaySourceBuiltin")}</option>
                  <option value="openholidays">{t("settings.holidaySourceOpen")}</option>
                </select>
              </Field>
              <div className="row" style={{ alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
                {sync.lastFetched && (
                  <span className="small muted">
                    {t("settings.holidayLastFetched", { date: sync.lastFetched.replace(/(\d{4})-(\d{2})-(\d{2})/, "$3.$2.$1") })}
                  </span>
                )}
                <button type="button" className="btn" disabled={sync.status === "loading"} onClick={sync.refetch}>
                  {t("settings.holidayFetchAgain")}
                </button>
              </div>
              {sync.status === "loading" && (
                <p className="small muted" role="status">
                  {t("settings.holidayLoading")}
                </p>
              )}
              {sync.note && (
                <p className="small muted" role="status">
                  {sync.note}
                </p>
              )}
              {sync.status === "ok" && sync.diffs.length === 0 && (
                <p className="small muted" role="status">
                  {t("settings.holidayMatches")}
                </p>
              )}
              {sync.diffs.map((d) => (
                <div key={d.year} className="small" data-testid="holiday-diff">
                  <strong>{t("settings.holidayDiffs", { year: d.year })}</strong>
                  <ul>
                    {d.items.map((i) => (
                      <li key={i.date + i.only}>
                        {i.date.replace(/(\d{4})-(\d{2})-(\d{2})/, "$3.$2.$1")} {i.name}: {t("settings.holidayOnlyIn", { only: i.only })}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </>
          )}

          <Field label={t("settings.tolerance")} htmlFor="tol" hint={t("settings.toleranceHint")}>
            <input id="tol" type="number" min="0" max="100" step="0.01" value={st.tolerance} onChange={(e) => update({ tolerance: num(e.target.value) })} />
          </Field>

          <div className="stack" aria-label={t("settings.ocrTitle")}>
            <strong>{t("settings.ocrTitle")}</strong>
            <p className="small muted">
              {t("settings.ocrDesc", {
                engine: OCR_CONFIG.engines.tesseract.name,
                mb: OCR_CONFIG.engines.tesseract.downloadMB.toLocaleString("de-DE"),
              })}
            </p>
            <label className="inline-label">
              <input
                type="checkbox"
                checked={st.ocrVlm}
                onChange={(e) => {
                  const on = e.target.checked;
                  if (
                    on &&
                    !window.confirm(
                      t("settings.ocrVlmConfirm", {
                        engine: OCR_CONFIG.engines.graniteDocling.name,
                        mb: OCR_CONFIG.engines.graniteDocling.downloadMB,
                      }),
                    )
                  )
                    return;
                  update({ ocrVlm: on });
                }}
              />{" "}
              <span>
                {t("settings.ocrVlmLabel")} <span className="badge badge--amber">{t("settings.ocrExperimental")}</span>{" "}
                {t("settings.ocrVlmMeta", { mb: OCR_CONFIG.engines.graniteDocling.downloadMB })}
              </span>
            </label>
            <p className="small muted">{t("settings.ocrVlmPreview", { engine: OCR_CONFIG.engines.tesseract.name })}</p>
          </div>

          <div>
            <button type="button" className="btn btn--danger" onClick={() => confirm(t("settings.resetConfirm")) && setSettings(defaultSettings(today))}>
              {t("settings.resetBtn")}
            </button>
          </div>
        </div>
      </details>
    </>
  );
}
