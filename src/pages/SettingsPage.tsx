import { OCR_CONFIG } from "@/ocr/config";
import { useRef, useState, type ReactNode } from "react";
import { RuleBadge } from "@/components/RuleBadge";
import { toLabelMap } from "@/import/preview";
import { PdfImportError } from "@/import/pdfText";
import { base64ToBytes, importPayslipFile } from "@/import/source";
import { rates } from "@/lib/calc";
import { num2, todayISO } from "@/lib/format";
import { LOCAL_HOLIDAYS, REGIONS, type LocalHolidayId } from "@/lib/holidays";
import { OPEN_HOLIDAYS_ORIGIN } from "@/lib/holidays-remote";
import { defaultSettings, SettingsSchema, type Settings } from "@/lib/model";
import { inferSettingsFromPayslip, type InferredSettings } from "@/lib/settingsFromPayslip";
import {
  AZK_PAYOUT_BASE,
  BASE_HOURS_MODE,
  BZ_CHEMIE_RULE,
  BZ_HOURS,
  bzPercentFor,
  COMBINE_RULE,
  ENTGELTGRUPPEN,
  ETV_RULE,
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

export function SettingsPage() {
  const { data, setSettings } = useData();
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
  const rt = rates(st);
  const tableRate = st.eg === "custom" ? null : etvRate(st.eg, today);

  // IGBCE Chemie Berlin West picker state
  const igbceTable = igbceChemieTable(today);
  const [igbceGroup, setIgbceGroup] = useState<IgbceChemieGroup>("1");
  const [igbceYears, setIgbceYears] = useState<number>(0);
  const igbceSteps = igbceTable.groups[igbceGroup];
  const igbceStep = igbceSteps.find((s) => s.fromYears === igbceYears) ?? igbceSteps[0]!;

  // Setup from payslip state
  const setupFileRef = useRef<HTMLInputElement>(null);
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupDrag, setSetupDrag] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [setupFile, setSetupFile] = useState<string | null>(null);
  const [inferred, setInferred] = useState<InferredSettings | null>(null);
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
      setSetupFile(name);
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

  const applyDetected = () => {
    if (!inferred) return;
    update(inferred.patch);
    setSetupDone(`Applied ${inferred.changes.length} detected setting(s) from ${setupFile ?? "payslip"}.`);
    setInferred(null);
  };

  return (
    <>
      <h2>Settings</h2>
      <div className="alert alert--info" role="note">
        <strong>Tariff rates are nationwide.</strong> The DGB/GVP tables apply in all of Germany; the old Ost/West difference is gone. Only public holidays
        depend on the state, and for those the <em>work location</em> counts.
      </div>

      <section
        className={`card stack${setupDrag ? " drop-zone--active" : ""}`}
        aria-label="Setup from payslip"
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
        <h3>Setup from payslip</h3>
        <p className="small muted">
          Drop or pick a PDF or photo of your payslip to fill your base rate, Branchenzuschlag and surcharge percentages automatically. Everything stays in this
          browser; nothing is uploaded.
        </p>
        <div className="row">
          <label className="btn btn--primary file-btn">
            {setupBusy ? "Reading payslip…" : "Pick payslip (PDF / photo)…"}
            <input
              ref={setupFileRef}
              type="file"
              disabled={setupBusy}
              accept=".pdf,application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif"
              onChange={(e) => onSetupFile(e.target.files?.[0])}
            />
          </label>
          <button type="button" className="btn" disabled={setupBusy} onClick={onSampleSetup}>
            Try sample payslip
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
          </div>
        )}
        {inferred && (
          <div className="stack" data-testid="payslip-setup-preview">
            <p className="small">
              <strong>Detected from {setupFile}:</strong>
            </p>
            {inferred.changes.length > 0 ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Setting</th>
                      <th scope="col">Detected</th>
                      <th scope="col">Source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inferred.changes.map((c) => (
                      <tr key={c.key}>
                        <td>{c.label}</td>
                        <td>
                          <strong>{c.valueText}</strong>
                          {c.note && <div className="small muted">{c.note}</div>}
                        </td>
                        <td className="small muted">{c.source}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="small muted">No hourly wage or surcharge lines could be detected from this file.</p>
            )}
            {inferred.notes.map((n) => (
              <p key={n} className="small muted">
                {n}
              </p>
            ))}
            <p className="small muted">Not on payslips (check manually): {inferred.manualCheck.join(", ")}.</p>
            <div className="row">
              {inferred.changes.length > 0 && (
                <button type="button" className="btn btn--primary" onClick={applyDetected}>
                  Apply detected settings
                </button>
              )}
              <button type="button" className="btn" onClick={() => setInferred(null)}>
                Dismiss
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="card stack">
        <h3>Pay & tariff</h3>
        <Field label="Entgeltgruppe (EG)" htmlFor="eg" rule={ETV_RULE}>
          <select
            id="eg"
            value={st.eg}
            onChange={(e) => {
              const eg = e.target.value as Entgeltgruppe | "custom";
              const rate = eg === "custom" ? null : etvRate(eg, today);
              update({ eg, ...(rate !== null ? { baseRate: rate } : {}) });
            }}
          >
            {ENTGELTGRUPPEN.map((g) => (
              <option key={g} value={g}>
                EG {g}
                {etvRate(g, today) !== null ? ` · ${num2(etvRate(g, today)!)} €` : ""}
              </option>
            ))}
            <option value="custom">Custom rate</option>
          </select>
        </Field>
        <Field
          label="Base hourly rate (€)"
          htmlFor="base"
          hint={
            tableRate !== null && tableRate !== st.baseRate ? (
              <>
                Table rate today: {num2(tableRate)} €.{" "}
                <button type="button" className="linklike" onClick={() => update({ baseRate: tableRate })}>
                  Use it
                </button>{" "}
                (Add an Erfahrungszuschlag here if you get one.)
              </>
            ) : (
              "From the table for today's date. Add an Erfahrungszuschlag here if you get one."
            )
          }
        >
          <input id="base" type="number" step="0.01" min="0" inputMode="decimal" value={st.baseRate} onChange={(e) => update({ baseRate: num(e.target.value) })} />
        </Field>

        <fieldset className="line-fields stack">
          <legend>
            IGBCE Chemie Berlin West (ab {igbceTable.validFrom.split("-").reverse().join(".")}){" "}
            <RuleBadge rule={IGBCE_CHEMIE_RULE} compact />
          </legend>
          <p className="small muted">
            Pick an Entgeltgruppe and Tätigkeitsjahre step from the public IGBCE Chemie Berlin West table
            {igbceTable.increasePct ? ` (+${igbceTable.increasePct.toLocaleString("de-DE")} %)` : ""}.
          </p>
          <div className="row">
            <div className="field">
              <label htmlFor="igbce-eg">Entgeltgruppe (IGBCE)</label>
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
                      ? `${multi ? "from " : ""}${num2(first.hourly)} €/h`
                      : `${multi ? "from " : ""}${first.monthly.toLocaleString("de-DE")} €/mo`;
                  return (
                    <option key={g} value={g}>
                      EG {g} · {summary}
                    </option>
                  );
                })}
              </select>
            </div>
            <div className="field">
              <label htmlFor="igbce-step">Tätigkeitsjahre</label>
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
                  <strong>{igbceStep.monthly.toLocaleString("de-DE")} €/month</strong> · <strong>{num2(igbceStep.hourly)} €/h</strong>
                </span>
                <button
                  type="button"
                  className="btn"
                  onClick={() => update({ eg: "custom", baseRate: igbceStep.hourly! })}
                >
                  Use {num2(igbceStep.hourly)} €/h as base rate
                </button>
              </div>
              <p className="small muted">
                Sets Entgeltgruppe to Custom rate and fills Base hourly rate. If you are not paid a Zeitarbeit Branchenzuschlag, set Branchenzuschlag to 0 %.
              </p>
            </div>
          ) : (
            <p className="small muted" role="note">
              <strong>{igbceStep.monthly.toLocaleString("de-DE")} €/month</strong> (monthly salary only). The official IGBCE sheet lists no hourly rate for EG{" "}
              {igbceGroup}; enter your contractual hourly rate manually in Base hourly rate above.
            </p>
          )}
        </fieldset>

        <Field
          label="Months at the customer (Einsatzmonate)"
          htmlFor="bzm"
          rule={BZ_CHEMIE_RULE}
          hint="Used to pick the Branchenzuschlag step (Chemie): from 3, 5, 7, 9 and 15 months."
        >
          <input id="bzm" type="number" min="0" max="240" step="1" value={st.bzMonths} onChange={(e) => update({ bzMonths: Math.round(num(e.target.value)) })} />
        </Field>
        <Field label="Branchenzuschlag entered as" htmlFor="bzmode" hint="Enter the % or the €/h exactly as on your payslip (Satz of the Branchenzuschlag line).">
          <select id="bzmode" value={st.bzMode} onChange={(e) => update({ bzMode: e.target.value as Settings["bzMode"], bzEur: st.bzEur || rt.bz })}>
            <option value="pct">percent of the base rate</option>
            <option value="eur">€ per hour</option>
          </select>
        </Field>
        {st.bzMode === "pct" ? (
          <Field label="Branchenzuschlag (%)" htmlFor="bzp" hint={`= ${num2(rt.bz)} €/h → ${num2(rt.withBz)} €/h with base.`}>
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
                <input type="checkbox" checked={st.bzAuto} onChange={(e) => update({ bzAuto: e.target.checked })} /> from table
              </label>
            </div>
          </Field>
        ) : (
          <Field label="Branchenzuschlag (€/h)" htmlFor="bze" hint={`= ${num2(rt.bzPct)} % of the base rate → ${num2(rt.withBz)} €/h with base.`}>
            <input id="bze" type="number" min="0" max="100" step="0.01" inputMode="decimal" value={st.bzEur} onChange={(e) => update({ bzEur: num(e.target.value) })} />
          </Field>
        )}
      </section>

      <section className="card stack">
        <h3>Schedule, location & surcharges</h3>
        <Field label="Weekly hours (contract)" htmlFor="wh" rule={WEEKLY_HOURS}>
          <input id="wh" type="number" min="1" max="60" step="0.5" value={st.weeklyHours} onChange={(e) => update({ weeklyHours: num(e.target.value) })} />
        </Field>
        <Field
          label="State of the workplace (Bundesland)"
          htmlFor="region"
          hint="Work location decides holidays, not your home address. Example: you live in Brandenburg but work in Berlin → choose Berlin."
        >
          <select id="region" value={st.region} onChange={(e) => update({ region: e.target.value as Settings["region"] })}>
            {REGIONS.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Night window" htmlFor="ns" rule={NIGHT_WINDOW}>
          <div className="row">
            <input id="ns" type="time" value={st.nightStart} onChange={(e) => e.target.value && update({ nightStart: e.target.value })} />
            <span>to</span>
            <input id="ne" type="time" aria-label="Night window end" value={st.nightEnd} onChange={(e) => e.target.value && update({ nightEnd: e.target.value })} />
          </div>
        </Field>
        <Field label="Night surcharge (%)" htmlFor="np" rule={NIGHT_PCT} hint={`= ${num2(rt.surcharge.night)} €/h`}>
          <input id="np" type="number" min="0" max="300" step="1" value={st.nightPct} onChange={(e) => update({ nightPct: num(e.target.value) })} />
        </Field>
        <Field label="Sunday surcharge (%)" htmlFor="sp" rule={SUNDAY_PCT} hint={`= ${num2(rt.surcharge.sunday)} €/h`}>
          <input id="sp" type="number" min="0" max="300" step="1" value={st.sundayPct} onChange={(e) => update({ sundayPct: num(e.target.value) })} />
        </Field>
        <Field label="Holiday surcharge (%)" htmlFor="hp" rule={HOLIDAY_PCT} hint={`= ${num2(rt.surcharge.holiday)} €/h`}>
          <input id="hp" type="number" min="0" max="300" step="1" value={st.holidayPct} onChange={(e) => update({ holidayPct: num(e.target.value) })} />
        </Field>
        <Field label="Overtime surcharge (%)" htmlFor="op" rule={OVERTIME_PCT} hint={`= ${num2(rt.overtime)} €/h`}>
          <input id="op" type="number" min="0" max="300" step="1" value={st.overtimePct} onChange={(e) => update({ overtimePct: num(e.target.value) })} />
        </Field>
      </section>

      <details className="card stack" data-testid="advanced-settings">
        <summary>
          <strong>Advanced settings</strong> <span className="small muted">(AZK, rounding, holiday sync, OCR, reset)</span>
        </summary>
        <div className="stack">
          <Field label="Branchenzuschlag is paid on" htmlFor="bzh" rule={BZ_HOURS}>
            <select id="bzh" value={st.bzHours} onChange={(e) => update({ bzHours: e.target.value as Settings["bzHours"] })}>
              <option value="paid">all paid hours (worked + Urlaub + AZK payout)</option>
              <option value="base">base hours only</option>
            </select>
          </Field>
          <Field label="Freizeitauszahlung (AZK payout) is paid at" htmlFor="azp" rule={AZK_PAYOUT_BASE}>
            <select id="azp" value={st.azkPayoutBase} onChange={(e) => update({ azkPayoutBase: e.target.value as Settings["azkPayoutBase"] })}>
              <option value="base">the base rate (BZ in the BZ line)</option>
              <option value="base+bz">base + Branchenzuschlag</option>
            </select>
          </Field>
          <Field label="Base pay counts" htmlFor="bhm" rule={BASE_HOURS_MODE}>
            <select id="bhm" value={st.baseHoursMode} onChange={(e) => update({ baseHoursMode: e.target.value as Settings["baseHoursMode"] })}>
              <option value="worked">worked hours</option>
              <option value="contract">contract hours (rest goes to the AZK)</option>
            </select>
          </Field>
          <Field label="Overtime starts above contract hours + (%)" htmlFor="ot" rule={OVERTIME_THRESHOLD_PCT}>
            <input id="ot" type="number" min="0" max="100" step="1" value={st.overtimeThresholdPct} onChange={(e) => update({ overtimeThresholdPct: num(e.target.value) })} />
          </Field>
          <Field label="When several surcharges apply" htmlFor="comb" rule={COMBINE_RULE}>
            <select id="comb" value={st.combine} onChange={(e) => update({ combine: e.target.value as Settings["combine"] })}>
              <option value="highest">pay only the highest</option>
              <option value="sum">add them up</option>
            </select>
          </Field>
          <Field label="Surcharges are calculated on" htmlFor="sb" rule={SURCHARGE_BASE}>
            <select id="sb" value={st.surchargeBase} onChange={(e) => update({ surchargeBase: e.target.value as Settings["surchargeBase"] })}>
              <option value="base">base rate only</option>
              <option value="base+bz">base + Branchenzuschlag</option>
            </select>
          </Field>
          <Field label="Overtime surcharge is calculated on" htmlFor="ob" rule={OVERTIME_BASE}>
            <select id="ob" value={st.overtimeBase} onChange={(e) => update({ overtimeBase: e.target.value as Settings["overtimeBase"] })}>
              <option value="base">base rate only</option>
              <option value="base+bz">base + Branchenzuschlag</option>
            </select>
          </Field>
          <Field label="Rounding" htmlFor="sr" rule={SURCHARGE_ROUNDING}>
            <select id="sr" value={st.surchargeRounding} onChange={(e) => update({ surchargeRounding: e.target.value as Settings["surchargeRounding"] })}>
              <option value="amount">round the amount only (hours × % × rate)</option>
              <option value="rate">round the €/h first, then × hours</option>
            </select>
          </Field>
          <label className="inline-label">
            <input type="checkbox" checked={st.eveAsHoliday} onChange={(e) => update({ eveAsHoliday: e.target.checked })} /> 24.12. and 31.12. from 14:00 count as
            holiday (MTV § 3.6)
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
                    {h.area} Source: {h.source} (as of {h.asOf.replace(/(\d{4})-(\d{2})-(\d{2})/, "$3.$2.$1")}).
                  </>
                }
              >
                <label className="inline-label">
                  <input id={`local-holiday-${h.id}`} type="checkbox" checked={on} onChange={(e) => toggle(e.target.checked)} /> Enable this local holiday
                </label>
              </Field>
            );
          })}
          {LOCAL_HOLIDAYS.some((h) => h.region === st.region) ? (
            <p className="small muted">These days are statutory only in part of the state. Enable them if your workplace is in the listed area.</p>
          ) : (
            <p className="small muted">This state has no optional local holidays in the list.</p>
          )}

          <Field
            label="Fetch holidays online (OpenHolidays)"
            htmlFor="holiday-fetch"
            hint={`Off by default. When on, the app asks ${OPEN_HOLIDAYS_ORIGIN} for the public holidays of the workplace state: only the country, the state code and the year are sent, no shifts, wages or payslips. The built-in list stays as the offline fallback, and a fetched year is saved in this browser.`}
          >
            <label className="inline-label">
              <input id="holiday-fetch" type="checkbox" checked={st.holidayFetch} onChange={(e) => update({ holidayFetch: e.target.checked })} /> Fetch holidays
            </label>
          </Field>
          {st.holidayFetch && (
            <>
              <Field label="List that is used" htmlFor="holiday-source" hint="The fetched list never replaces the built-in rules on its own. Choose it here if you prefer it where the two differ.">
                <select id="holiday-source" value={st.holidaySource} onChange={(e) => update({ holidaySource: e.target.value as Settings["holidaySource"] })}>
                  <option value="builtin">built-in list (default)</option>
                  <option value="openholidays">OpenHolidays (fetched)</option>
                </select>
              </Field>
              {sync.status === "loading" && (
                <p className="small muted" role="status">
                  Fetching holidays…
                </p>
              )}
              {sync.note && (
                <p className="small muted" role="status">
                  {sync.note}
                </p>
              )}
              {sync.status === "ok" && sync.diffs.length === 0 && (
                <p className="small muted" role="status">
                  The fetched list matches the built-in list.
                </p>
              )}
              {sync.diffs.map((d) => (
                <div key={d.year} className="small" data-testid="holiday-diff">
                  <strong>Differences in {d.year}</strong>
                  <ul>
                    {d.items.map((i) => (
                      <li key={i.date + i.only}>
                        {i.date.replace(/(\d{4})-(\d{2})-(\d{2})/, "$3.$2.$1")} {i.name}: only in the {i.only} list
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </>
          )}

          <Field label="Tolerance (€)" htmlFor="tol" hint="Differences up to this amount are not highlighted.">
            <input id="tol" type="number" min="0" max="100" step="0.01" value={st.tolerance} onChange={(e) => update({ tolerance: num(e.target.value) })} />
          </Field>

          <div className="stack" aria-label="Text recognition">
            <strong>Scans and photos (text recognition)</strong>
            <p className="small muted">
              PDFs with a text layer are read directly. Scans and photos are read on this device with {OCR_CONFIG.engines.tesseract.name} (about{" "}
              {OCR_CONFIG.engines.tesseract.downloadMB.toLocaleString("de-DE")} MB from this site on first use). Nothing is uploaded.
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
                      `Experimental: ${OCR_CONFIG.engines.graniteDocling.name}. It needs WebGPU and downloads about ${OCR_CONFIG.engines.graniteDocling.downloadMB} MB once (kept by the browser). Your payslip still never leaves this device. Switch it on?`,
                    )
                  )
                    return;
                  update({ ocrVlm: on });
                }}
              />{" "}
              <span>
                Use the document AI model first <span className="badge badge--amber">experimental</span> (about {OCR_CONFIG.engines.graniteDocling.downloadMB} MB, needs
                WebGPU)
              </span>
            </label>
            <p className="small muted">
              Preview: the model run is not finished in this version, so the app falls back to {OCR_CONFIG.engines.tesseract.name} and nothing is downloaded yet. The
              import always shows which engine read the payslip.
            </p>
          </div>

          <div>
            <button type="button" className="btn btn--danger" onClick={() => confirm("Reset all settings to the defaults?") && setSettings(defaultSettings(today))}>
              Reset settings to defaults
            </button>
          </div>
        </div>
      </details>
    </>
  );
}
