import { useMemo, useState } from "react";
import { formatMonthLabel, useI18n } from "@/i18n";
import { azkEnabled, buildAzkLedger, emptyAzk, newCorrectionId } from "@/lib/azk";
import { num2 } from "@/lib/format";
import type { AzkAccount } from "@/lib/model";
import { AZK_PLUS_HOURS_LIMIT } from "@/rules/defaults";
import { useData } from "@/state/DataContext";

function signed(n: number): string {
  return (n > 0 ? "+" : n < 0 ? "\u2212" : "\u00b1") + num2(Math.abs(n));
}

export function AzkSection({ month }: { month: string }) {
  const { data, setAzk } = useData();
  const { locale, t } = useI18n();
  const azk: AzkAccount = data.azk ?? emptyAzk();
  const ledger = useMemo(
    () => buildAzkLedger(data, month, AZK_PLUS_HOURS_LIMIT),
    [data, month],
  );
  const [opening, setOpening] = useState(azk.openingBalance === null ? "" : String(azk.openingBalance));
  const [startMonth, setStartMonth] = useState(azk.startMonth ?? month);
  const [corrDate, setCorrDate] = useState("");
  const [corrHours, setCorrHours] = useState("");
  const [corrNote, setCorrNote] = useState("");
  const [formError, setFormError] = useState("");

  const saveOpening = () => {
    const value = Number(opening.replace(",", "."));
    if (!Number.isFinite(value) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(startMonth)) {
      setFormError(t("azk.invalidOpening"));
      return;
    }
    setFormError("");
    setAzk({ ...azk, openingBalance: Math.round(value * 100) / 100, startMonth });
  };

  const addCorrection = () => {
    const value = Number(corrHours.replace(",", "."));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(corrDate) || !Number.isFinite(value)) {
      setFormError(t("azk.invalidCorrection"));
      return;
    }
    setFormError("");
    setAzk({
      ...azk,
      corrections: [
        ...azk.corrections,
        { id: newCorrectionId(), date: corrDate, hours: Math.round(value * 100) / 100, note: corrNote.trim().slice(0, 200) },
      ],
    });
    setCorrDate("");
    setCorrHours("");
    setCorrNote("");
  };

  const confirmMonth = (m: string) => {
    if (azk.confirmedMonths.includes(m)) return;
    setAzk({ ...azk, confirmedMonths: [...azk.confirmedMonths, m] });
  };

  const removeCorrection = (id: string) => {
    setAzk({ ...azk, corrections: azk.corrections.filter((c) => c.id !== id) });
  };

  const over = ledger.rows.some((r) => r.overLimit);

  return (
    <section className="card" aria-labelledby="azk-title" data-testid="azk-section">
      <h3 id="azk-title">{t("azk.title")}</h3>
      <p className="small muted">{t("azk.intro")}</p>

      <div className="azk-setup">
        <label>
          {t("azk.opening")}
          <input
            data-testid="azk-opening"
            inputMode="decimal"
            value={opening}
            onChange={(e) => setOpening(e.target.value)}
          />
        </label>
        <label>
          {t("azk.startMonth")}
          <input
            data-testid="azk-start"
            type="month"
            value={startMonth}
            onChange={(e) => setStartMonth(e.target.value)}
          />
        </label>
        <button type="button" className="btn" data-testid="azk-save-opening" onClick={saveOpening}>
          {t("azk.saveOpening")}
        </button>
      </div>

      {!azkEnabled(azk) && <p data-testid="azk-off">{t("azk.off")}</p>}
      {formError && (
        <p className="alert alert--warn" role="alert">
          {formError}
        </p>
      )}

      {ledger.enabled && (
        <>
          <p className="small" data-testid="azk-opening-summary">
            {t("azk.openingSummary", {
              balance: signed(ledger.openingBalance ?? 0),
              month: formatMonthLabel(ledger.startMonth ?? month, locale),
            })}
          </p>
          {over && (
            <p className="alert alert--warn" role="status" data-testid="azk-limit">
              {t("azk.limitWarning", { limit: num2(ledger.limit) })}
            </p>
          )}
          {ledger.stoppedAt && (
            <p className="alert alert--warn" role="status" data-testid="azk-stopped">
              {t("azk.stopped", { month: formatMonthLabel(ledger.stoppedAt, locale) })}
            </p>
          )}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">{t("azk.colMonth")}</th>
                  <th scope="col" className="num">{t("azk.colWorked")}</th>
                  <th scope="col" className="num">{t("azk.colContract")}</th>
                  <th scope="col" className="num">{t("azk.colPayout")}</th>
                  <th scope="col" className="num">{t("azk.colCorrection")}</th>
                  <th scope="col" className="num">{t("azk.colCalculated")}</th>
                  <th scope="col" className="num">{t("azk.colPayslip")}</th>
                  <th scope="col" className="num">{t("azk.colDiff")}</th>
                  <th scope="col">{t("azk.colStatus")}</th>
                </tr>
              </thead>
              <tbody>
                {ledger.rows.map((row) => (
                  <tr key={row.month} data-testid={"azk-row-" + row.month} className={row.mismatch ? "azk-mismatch" : undefined}>
                    <th scope="row">{formatMonthLabel(row.month, locale)}</th>
                    <td className="num">{num2(row.worked)}</td>
                    <td className="num">{num2(row.contractHours)}</td>
                    <td className="num">{num2(row.payout)}</td>
                    <td className="num">{row.correctionHours ? signed(row.correctionHours) : "–"}</td>
                    <td className="num" data-testid={"azk-calc-" + row.month}>
                      {row.calculated === null ? "–" : signed(row.calculated)}
                    </td>
                    <td className="num">{row.payslipBalance === null ? "–" : signed(row.payslipBalance)}</td>
                    <td className="num">{row.difference === null ? "–" : signed(row.difference)}</td>
                    <td>
                      {row.missing && (
                        <span className="badge badge--amber" data-testid={"azk-missing-" + row.month}>
                          {t("azk.missing")}
                        </span>
                      )}
                      {row.blocked && !row.missing && <span className="badge badge--grey">{t("azk.blocked")}</span>}
                      {row.mismatch && (
                        <span className="badge badge--red" data-testid={"azk-mismatch-" + row.month}>
                          {t("azk.mismatch")}
                        </span>
                      )}
                      {row.overLimit && <span className="badge badge--amber">{t("azk.overLimit")}</span>}
                      {row.missing && row.blocked && row.month === ledger.stoppedAt && !row.confirmed && (
                        <button
                          type="button"
                          className="btn"
                          data-testid={"azk-confirm-" + row.month}
                          onClick={() => confirmMonth(row.month)}
                        >
                          {t("azk.confirm")}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h4>{t("azk.correctionsTitle")}</h4>
          <div className="azk-setup">
            <label>
              {t("azk.corrDate")}
              <input data-testid="azk-corr-date" type="date" value={corrDate} onChange={(e) => setCorrDate(e.target.value)} />
            </label>
            <label>
              {t("azk.corrHours")}
              <input data-testid="azk-corr-hours" inputMode="decimal" value={corrHours} onChange={(e) => setCorrHours(e.target.value)} />
            </label>
            <label>
              {t("azk.corrNote")}
              <input data-testid="azk-corr-note" value={corrNote} maxLength={200} onChange={(e) => setCorrNote(e.target.value)} />
            </label>
            <button type="button" className="btn" data-testid="azk-add-correction" onClick={addCorrection}>
              {t("azk.addCorrection")}
            </button>
          </div>
          {azk.corrections.length > 0 && (
            <ul className="small list" data-testid="azk-corrections">
              {azk.corrections.map((c) => (
                <li key={c.id}>
                  {c.date.split("-").reverse().join(".")}: {signed(c.hours)} h{c.note ? " · " + c.note : ""}{" "}
                  <button type="button" className="btn" onClick={() => removeCorrection(c.id)}>
                    {t("azk.removeCorrection")}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
