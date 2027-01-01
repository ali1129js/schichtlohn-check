import { useEffect, useMemo, useState } from "react";
import { AzkSection } from "@/components/AzkSection";
import { MonthNav } from "@/components/MonthNav";
import { useI18n } from "@/i18n";
import { calcMonth, monthDates, ratesForDate } from "@/lib/calc";
import { experienceOnDate } from "@/lib/experience";
import { eur, hours, num2 } from "@/lib/format";
import { downloadPaySummaryMarkdown } from "@/lib/download";
import { formatPaySummaryMarkdown } from "@/lib/paySummaryMarkdown";
import { regionLabel } from "@/lib/holidays";
import { yearToDateTotals } from "@/lib/yearTotals";
import { compareWithPreviousMonth } from "@/lib/monthCompare";
import { formatMonthLabel } from "@/i18n";
import { ETV_FIRST_TERMINATION, etvRate, isAfterEtvTermination } from "@/rules/defaults";
import { useData } from "@/state/DataContext";

export function GrossOnlyNotice() {
  const { t } = useI18n();
  return (
    <div className="alert alert--info" role="note">
      <strong>{t("pay.grossStrong")}</strong> {t("pay.grossRest")}
    </div>
  );
}

export function PayPage({ month, onMonth }: { month: string; onMonth: (m: string) => void }) {
  const { data } = useData();
  const { locale, t } = useI18n();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const st = data.settings;
  const vacation = data.payslips[month]?.lines.tarifurlaub?.hours ?? 0;
  const payout = data.payslips[month]?.lines.freizeit?.hours ?? 0;
  const r = useMemo(() => calcMonth(data.shifts, month, st, vacation, payout), [data.shifts, month, st, vacation, payout]);
  const mDates = monthDates(month);
  const rt = ratesForDate(st, mDates[mDates.length - 1]!);
  const h = r.hours;
  const noShifts = h.worked === 0;
  const ytd = useMemo(
    () => yearToDateTotals(data.shifts, data.payslips, month, st),
    [data.shifts, data.payslips, month, st],
  );
  const cmp = useMemo(
    () => compareWithPreviousMonth(data.shifts, data.payslips, month, st),
    [data.shifts, data.payslips, month, st],
  );
  const signedHours = (n: number) => (n > 0 ? "+" : n < 0 ? "\u2212" : "\u00b1") + num2(Math.abs(n));
  const signedEur = (n: number) => (n > 0 ? "+" : n < 0 ? "\u2212" : "\u00b1") + eur(Math.abs(n));

  return (
    <>
      <div className="pay-header">
        <MonthNav month={month} onChange={onMonth} />
        <div className="pay-header-actions">
          <button
            type="button"
            className="btn pay-copy-btn"
            onClick={() => {
              const md = formatPaySummaryMarkdown(r, locale);
              if (navigator.clipboard?.writeText) {
                void navigator.clipboard.writeText(md).then(() => setCopied(true));
              }
            }}
          >
            {copied ? t("pay.copied") : t("pay.copyMarkdown")}
          </button>
          <button
            type="button"
            className="btn pay-download-btn"
            onClick={() => {
              const md = formatPaySummaryMarkdown(r, locale);
              downloadPaySummaryMarkdown(month, md);
            }}
          >
            {t("pay.downloadMarkdown")}
          </button>
          <button type="button" className="btn pay-print-btn" onClick={() => window.print()}>
            {t("pay.print")}
          </button>
          <span className="sr-only" role="status" aria-live="polite">
            {copied ? t("pay.copied") : ""}
          </span>
        </div>
      </div>
      <GrossOnlyNotice />
      {isAfterEtvTermination(month) && (
        <div className="alert alert--info" role="note" data-testid="etv-last-known">
          {t("pay.etvExpired", {
            date: ETV_FIRST_TERMINATION.split("-").reverse().join("."),
            month: formatMonthLabel(month, locale),
          })}
        </div>
      )}
      {st.bzByAssignmentDate && st.assignmentStart && st.eg !== "custom" && (
        <div className="alert alert--info" role="note" data-testid="bz-next-step">
          {r.nextBzStep
            ? t("pay.nextBzStep", {
                pct: num2(r.nextBzStep.pct),
                date: r.nextBzStep.date.split("-").reverse().join("."),
                months: r.nextBzStep.fromMonths,
              })
            : t("pay.maxBzStep", { pct: num2(rt.bzPct) })}
        </div>
      )}
      {st.bzCapEnabled && st.comparableHourlyPay > 0 && r.bzCapped && (
        <div className="alert alert--info" role="note" data-testid="bz-cap-info">
          {t("pay.bzCapNotice", {
            uncapped: num2(r.uncappedBzRate),
            capped: num2(r.bzRate),
            comparable: num2(st.comparableHourlyPay),
          })}
        </div>
      )}
      {noShifts && <p className="card muted">{t("pay.noShifts")}</p>}

      <section className="card ytd-strip" aria-labelledby="ytd-title" data-testid="ytd-strip">
        <h3 id="ytd-title">{t("pay.ytdTitle", { year: ytd.year })}</h3>
        <p className="small muted">
          {t("pay.ytdRange", { from: ytd.from, to: ytd.to, months: ytd.monthsWorked })}
        </p>
        <dl className="ytd-grid">
          <div>
            <dt>{t("pay.ytdHours")}</dt>
            <dd className="num" data-testid="ytd-hours">{num2(ytd.hours)}</dd>
          </div>
          <div>
            <dt>{t("pay.ytdGross")}</dt>
            <dd className="num" data-testid="ytd-gross">{eur(ytd.gross)}</dd>
          </div>
          <div>
            <dt>{t("pay.ytdAllowances")}</dt>
            <dd className="num" data-testid="ytd-allowances">{eur(ytd.allowances)}</dd>
          </div>
        </dl>
      </section>

      <details className="card ytd-months" data-testid="ytd-months">
        <summary>{t("pay.monthsDetail")}</summary>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">{t("pay.monthsColMonth")}</th>
                <th scope="col" className="num">{t("pay.ytdHours")}</th>
                <th scope="col" className="num">{t("pay.ytdGross")}</th>
                <th scope="col" className="num">{t("pay.ytdAllowances")}</th>
              </tr>
            </thead>
            <tbody>
              {ytd.rows.map((row) => {
                const active = row.month === month;
                return (
                  <tr
                    key={row.month}
                    className={active ? "ytd-months__active" : undefined}
                    aria-current={active ? "true" : undefined}
                    data-testid={"ytd-month-" + row.month}
                  >
                    <th scope="row">
                      {formatMonthLabel(row.month, locale)}
                      {active && <span className="ytd-months__badge">{t("pay.monthsActive")}</span>}
                    </th>
                    <td className="num">{num2(row.hours)}</td>
                    <td className="num">{eur(row.gross)}</td>
                    <td className="num">{eur(row.allowances)}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr data-testid="ytd-months-total">
                <th scope="row">{t("pay.monthsTotal")}</th>
                <td className="num" data-testid="ytd-months-total-hours">{num2(ytd.hours)}</td>
                <td className="num" data-testid="ytd-months-total-gross">{eur(ytd.gross)}</td>
                <td className="num" data-testid="ytd-months-total-allowances">{eur(ytd.allowances)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </details>

      <p className="card month-compare" data-testid="month-compare">
        <strong>{t("pay.compareTitle")}</strong>{" "}
        {t("pay.compareLine", {
          prev: formatMonthLabel(cmp.previousMonth, locale),
          hours: signedHours(cmp.hoursDiff),
          hoursPrev: num2(cmp.previousHours),
          gross: signedEur(cmp.grossDiff),
          grossPrev: eur(cmp.previousGross),
        })}
      </p>

      <section className="card">
        <h3>{t("pay.hoursTitle")}</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t("pay.colCategory")}</th>
                <th className="num">{t("pay.colHours")}</th>
                <th>{t("pay.colRule")}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>{t("pay.workedRow")}</td>
                <td className="num">
                  <strong>{hours(h.worked)}</strong>
                </td>
                <td className="small">{t("pay.contractRule", { hours: num2(r.contractHours), weekly: st.weeklyHours })}</td>
              </tr>
              <tr>
                <td>{t("pay.normalRow")}</td>
                <td className="num">{hours(h.normal)}</td>
                <td />
              </tr>
              <tr>
                <td>{t("pay.nightRow")}</td>
                <td className="num">{hours(h.night)}</td>
                <td className="small">
                  {st.nightStart}-{st.nightEnd}
                  {h.rawNight !== h.night ? ` · ${t("pay.nightInWindow", { hours: hours(h.rawNight) })}` : ""}
                </td>
              </tr>
              <tr>
                <td>{t("pay.sundayRow")}</td>
                <td className="num">{hours(h.sunday)}</td>
                <td className="small">{h.rawSunday !== h.sunday ? t("pay.sundayOn", { hours: hours(h.rawSunday) }) : ""}</td>
              </tr>
              <tr>
                <td>{t("pay.holidayRow")}</td>
                <td className="num">{hours(h.holiday)}</td>
                <td className="small">
                  {regionLabel(st.region)}
                  {st.eveAsHoliday ? t("pay.eveSuffix") : ""}
                </td>
              </tr>
              <tr>
                <td>{t("pay.overtimeRow")}</td>
                <td className="num">{num2(r.overtimeHours)}</td>
                <td className="small">
                  {t("pay.overtimeRule", { threshold: num2(r.overtimeThreshold) })}
                  {vacation ? t("pay.overtimeVac", { hours: num2(vacation) }) : ""}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="small muted">
          {st.combine === "highest" ? t("pay.combineHighest") : t("pay.combineSum")}{" "}
          {t("pay.azkDelta", { delta: `${r.azkDelta >= 0 ? "+" : ""}${num2(r.azkDelta)}` })}
        </p>
      </section>

      <section className="card">
        <h3>{t("pay.breakdownTitle")}</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t("pay.colComponent")}</th>
                <th className="num">{t("pay.colHours")}</th>
                <th className="num">{t("pay.colRate")}</th>
                <th className="num">{t("pay.colAmount")}</th>
                <th className="num" title={t("pay.taxFreeTitle")}>
                  {t("pay.colTaxFree")}
                </th>
                <th className="num" title={t("pay.svFreeTitle")}>
                  {t("pay.colSvFree")}
                </th>
              </tr>
            </thead>
            <tbody>
              {r.components.map((c, idx) => (
                <tr key={`${c.key}-${idx}`}>
                  <td>{c.label}</td>
                  <td className="num">{num2(c.hours)}</td>
                  <td className="num">{num2(c.rate)}</td>
                  <td className="num">{eur(c.amount)}</td>
                  <td className="num">{c.taxFree ? eur(c.taxFree) : "–"}</td>
                  <td className="num">{c.svFree ? eur(c.svFree) : "–"}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th>{t("pay.grossTotal")}</th>
                <td />
                <td />
                <th className="num">{eur(r.total)}</th>
                <th className="num">{eur(r.taxFree)}</th>
                <th className="num">{eur(r.svFree)}</th>
              </tr>
            </tfoot>
          </table>
        </div>
        <ul className="small muted list">
          <li>
            {t("pay.noteBase", {
              base: num2(r.baseRate),
              bzPct: num2(rt.bzPct),
              bz: num2(rt.bz),
              mode: st.baseHoursMode === "worked" ? t("pay.modeWorked") : t("pay.modeContract"),
              baseHours: num2(r.baseHours),
            })}{" "}
            {st.bzHours === "paid" ? t("pay.bzPaid") : t("pay.bzBase")}
          </li>
          <li>
            {t("pay.noteSurcharges", {
              target: st.surchargeBase === "base" ? t("pay.targetBase", { rate: num2(r.baseRate) }) : t("pay.targetCombined", { rate: num2(rt.withBz) }),
              rounding: st.surchargeRounding === "rate" ? t("pay.roundRate") : t("pay.roundAmount"),
            })}
          </li>
          <li>{t("pay.noteS3b", { grundlohn: num2(rt.grundlohn) })}</li>
          {st.experienceEnabled && (() => {
            const end = mDates[mDates.length - 1]!;
            const base = st.followTariffByDate && st.eg !== "custom" ? (etvRate(st.eg, end) ?? st.baseRate) : st.baseRate;
            const ex = experienceOnDate(st, end, base);
            if (ex.kind === "none") return <li>{t("pay.experienceNone")}</li>;
            return (
              <li data-testid="experience-note">
                {t("pay.experienceIncluded", { supplement: num2(ex.supplement), resulting: num2(ex.resulting) })}{" "}
                {t("pay.experienceBzUnconfirmed")}
                {ex.switchedToStandard ? " " + t("pay.experienceSwitched") : ""}
              </li>
            );
          })()}
          <li>{st.experienceEnabled ? t("pay.noteExcludedWithoutExperience") : t("pay.noteExcluded")}</li>
        </ul>
      </section>
      <AzkSection month={month} />
    </>
  );
}
