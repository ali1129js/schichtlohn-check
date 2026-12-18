import { useMemo } from "react";
import { MonthNav } from "@/components/MonthNav";
import { PdfImport } from "@/components/PdfImport";
import { useI18n, type MessageKey } from "@/i18n";
import { calcMonth } from "@/lib/calc";
import { comparePayslip, type CompareStatus } from "@/lib/compare";
import { eur, num2 } from "@/lib/format";
import { PAYSLIP_LINE_LABEL, PAYSLIP_LINES, type Payslip, type PayslipLine } from "@/lib/model";
import { useData } from "@/state/DataContext";

const STATUS: Record<CompareStatus, { labelKey: MessageKey; cls: string }> = {
  ok: { labelKey: "payslip.statusOk", cls: "badge--green" },
  diff: { labelKey: "payslip.statusDiff", cls: "badge--red" },
  "no-payslip": { labelKey: "payslip.statusNone", cls: "badge--grey" },
  info: { labelKey: "payslip.statusInfo", cls: "badge--blue" },
};

function NumField({ id, label, value, onChange }: { id: string; label: string; value: number | undefined; onChange: (v: number | undefined) => void }) {
  return (
    <label htmlFor={id}>
      {label}
      <input
        id={id}
        type="number"
        inputMode="decimal"
        step="0.01"
        value={value ?? ""}
        onChange={(e) => {
          const v = e.target.value === "" ? undefined : Number(e.target.value);
          onChange(v === undefined || Number.isFinite(v) ? v : undefined);
        }}
      />
    </label>
  );
}

export function PayslipPage({ month, onMonth }: { month: string; onMonth: (m: string) => void }) {
  const { data, setPayslip, setLabelMap } = useData();
  const { t } = useI18n();
  const st = data.settings;
  const p: Payslip = data.payslips[month] ?? { lines: {} };
  const vacation = p.lines.tarifurlaub?.hours ?? 0;
  const payout = p.lines.freizeit?.hours ?? 0;
  const r = useMemo(() => calcMonth(data.shifts, month, st, vacation, payout), [data.shifts, month, st, vacation, payout]);
  const rows = useMemo(() => comparePayslip(r, p, st), [r, p, st]);
  const diffs = rows.filter((x) => x.status === "diff").length;

  const setLine = (line: PayslipLine, part: "hours" | "rate" | "amount", v: number | undefined) => {
    const cur = { ...p.lines[line], [part]: v };
    const lines = { ...p.lines, [line]: cur };
    setPayslip(month, { ...p, lines });
  };
  const setTop = (k: "gesamtbrutto" | "steuerfrei" | "azkSaldo", v: number | undefined) => setPayslip(month, { ...p, [k]: v });

  return (
    <>
      <MonthNav month={month} onChange={onMonth} />
      <PdfImport
        month={month}
        current={data.payslips[month]}
        onApply={(m, ps) => (setPayslip(m, ps), onMonth(m))}
        labelMap={data.labelMap}
        onLabelMap={setLabelMap}
        vlmOptIn={st.ocrVlm}
      />

      <section className="card stack" aria-label={t("payslip.compareAria")}>
        <div className="row">
          <h3>{t("payslip.compareTitle")}</h3>
          <span className="spacer" />
          {diffs > 0 ? <span className="badge badge--red">{t("payslip.diffs", { count: diffs })}</span> : <span className="badge badge--green">{t("payslip.noDiffs")}</span>}
        </div>
        <p className="small muted">{t("payslip.toleranceHint", { tol: eur(st.tolerance) })}</p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t("payslip.colLine")}</th>
                <th className="num">{t("payslip.colExpected")}</th>
                <th className="num">{t("payslip.colPayslip")}</th>
                <th className="num">{t("payslip.colDiff")}</th>
                <th>{t("payslip.colStatus")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className={row.status === "diff" ? "row-diff" : undefined}>
                  <td>
                    {row.label}
                    {row.hints.length > 0 && (
                      <ul className="hints">
                        {row.hints.map((h, i) => (
                          <li key={i}>{h}</li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className="num">{row.expected === null ? "–" : eur(row.expected)}</td>
                  <td className="num">{row.actual === null ? "–" : eur(row.actual)}</td>
                  <td className="num">{row.diff === null ? "" : `${row.diff > 0 ? "+" : ""}${num2(row.diff)}`}</td>
                  <td>
                    <span className={`badge ${STATUS[row.status].cls}`}>{t(STATUS[row.status].labelKey)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card stack" aria-label={t("payslip.valuesAria")}>
        <div className="row">
          <h3>{t("payslip.valuesTitle")}</h3>
          <span className="spacer" />
          {data.payslips[month] && (
            <button type="button" className="btn btn--danger" onClick={() => confirm(t("payslip.clearConfirm")) && setPayslip(month, null)}>
              {t("payslip.clearMonth")}
            </button>
          )}
        </div>
        {PAYSLIP_LINES.map((line) => (
          <fieldset key={line} className="line-fields">
            <legend>{PAYSLIP_LINE_LABEL[line]}</legend>
            <div className="field-grid">
              <NumField id={`${line}-h`} label={t("payslip.hours")} value={p.lines[line]?.hours} onChange={(v) => setLine(line, "hours", v)} />
              <NumField id={`${line}-r`} label={t("payslip.rate")} value={p.lines[line]?.rate} onChange={(v) => setLine(line, "rate", v)} />
              <NumField id={`${line}-a`} label={t("payslip.amount")} value={p.lines[line]?.amount} onChange={(v) => setLine(line, "amount", v)} />
            </div>
          </fieldset>
        ))}
        <fieldset className="line-fields">
          <legend>{t("payslip.totals")}</legend>
          <div className="field-grid">
            <NumField id="gb" label={t("payslip.gesamtbrutto")} value={p.gesamtbrutto} onChange={(v) => setTop("gesamtbrutto", v)} />
            <NumField id="sf" label={t("payslip.steuerfrei")} value={p.steuerfrei} onChange={(v) => setTop("steuerfrei", v)} />
            <NumField id="azk" label={t("payslip.azkSaldo")} value={p.azkSaldo} onChange={(v) => setTop("azkSaldo", v)} />
          </div>
          {p.azkSaldo !== undefined && (
            <p className="small muted">{t("payslip.azkInfo", { delta: `${r.azkDelta >= 0 ? "+" : ""}${num2(r.azkDelta)}` })}</p>
          )}
        </fieldset>
      </section>
    </>
  );
}
