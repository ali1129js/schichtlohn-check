import { useRef, useState } from "react";
import { PrivacyNote } from "@/components/AppShell";
import { RuleBadge, RuleNote } from "@/components/RuleBadge";
import { formatMonthLabel, useI18n } from "@/i18n";
import { num2 } from "@/lib/format";
import { HOLIDAY_NOTE, holidays, regionLabel } from "@/lib/holidays";
import { monthCsvFilename, shiftsOfMonth, shiftsToCsv } from "@/lib/csvExport";
import { exportJson, importJson } from "@/lib/storage";
import { decryptBackup, encryptBackup, isEncryptedBackup, MIN_PASSPHRASE_LENGTH } from "@/lib/encryptedBackup";
import { ETV_FIRST_TERMINATION, isAfterEtvTermination, ALL_RULES, IGBCE_CHEMIE_GROUPS, IGBCE_CHEMIE_RULE, IGBCE_CHEMIE_TABLES, type IgbceChemieStep } from "@/rules/defaults";
import { useData } from "@/state/DataContext";

function formatIgbceCell(step: IgbceChemieStep | undefined) {
  if (!step) return <span className="muted">-</span>;
  return (
    <>
      <div>{step.monthly.toLocaleString("de-DE")} €</div>
      {step.hourly !== undefined && <div className="small muted">{num2(step.hourly)} €/h</div>}
    </>
  );
}

export function DataPage({ month }: { month: string }) {
  const { data, replaceAll } = useData();
  const { t, locale } = useI18n();
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [confirmPassphrase, setConfirmPassphrase] = useState("");
  const year = Number(month.slice(0, 4));
  const monthShifts = shiftsOfMonth(data.shifts, month);

  const doExport = () => {
    const blob = new Blob([exportJson(data)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `schichtlohn-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const doExportCsv = () => {
    const blob = new Blob([shiftsToCsv(data.shifts, data.settings)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `schichtlohn-shifts-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const doExportMonthCsv = () => {
    const blob = new Blob([shiftsToCsv(monthShifts, data.settings)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = monthCsvFilename(month);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const doEncryptedExport = async () => {
    if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
      setMsg({ ok: false, text: t("data.encryptedTooShort") });
      return;
    }
    if (passphrase !== confirmPassphrase) {
      setMsg({ ok: false, text: t("data.encryptedMismatch") });
      return;
    }
    const encrypted = await encryptBackup(exportJson(data), passphrase);
    setPassphrase("");
    setConfirmPassphrase("");
    const blob = new Blob([encrypted], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `schichtlohn-backup-${new Date().toISOString().slice(0, 10)}.encrypted.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    setMsg({ ok: true, text: t("data.encryptedSaved") });
  };

  const doImport = async (f: File | undefined) => {
    if (!f) return;
    let text = await f.text();
    if (fileRef.current) fileRef.current.value = "";
    if (isEncryptedBackup(text)) {
      const entered = window.prompt(t("data.encryptedAsk")) ?? "";
      const opened = await decryptBackup(text, entered);
      if (!opened.ok) return setMsg({ ok: false, text: opened.error });
      text = opened.text;
    }
    const r = importJson(text);
    if (!r.ok) return setMsg({ ok: false, text: r.error });
    if (!confirm(t("data.importConfirm", { name: f.name, shifts: r.data.shifts.length }))) return;
    replaceAll(r.data);
    setMsg({ ok: true, text: t("data.importDone", { shifts: r.data.shifts.length, payslips: Object.keys(r.data.payslips).length }) });
  };

  return (
    <>
      <h2>{t("data.title")}</h2>
      <section className="card stack">
        <h3>{t("data.yourData")}</h3>
        <PrivacyNote />
        <p className="small muted">
          {t("data.storedSummary", { shifts: data.shifts.length, payslips: Object.keys(data.payslips).length })}
        </p>
        <div className="row">
          <button type="button" className="btn btn--primary" onClick={doExport}>
            {t("data.export")}
          </button>
          <button type="button" className="btn" onClick={doExportCsv}>
            {t("data.exportCsv")}
          </button>
          <button type="button" className="btn" onClick={doExportMonthCsv} disabled={monthShifts.length === 0}>
            {t("data.exportMonthCsv", { month: formatMonthLabel(month, locale) })}
          </button>
          <label className="btn file-btn">
            {t("data.import")}
            <input ref={fileRef} type="file" accept="application/json,.json" onChange={(e) => void doImport(e.target.files?.[0])} />
          </label>
        </div>

        <div className="stack">
          <h4>{t("data.encryptedTitle")}</h4>
          <p className="small muted">{t("data.encryptedWarning")}</p>
          <label>
            {t("data.encryptedPassphrase")}
            <input type="password" autoComplete="new-password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
          </label>
          <label>
            {t("data.encryptedConfirm")}
            <input type="password" autoComplete="new-password" value={confirmPassphrase} onChange={(e) => setConfirmPassphrase(e.target.value)} />
          </label>
          <button type="button" className="btn" onClick={() => void doEncryptedExport()}>
            {t("data.encryptedTitle")}
          </button>
        </div>
        {msg && (
          <div role={msg.ok ? "status" : "alert"} className={`alert${msg.ok ? " alert--ok" : ""}`}>
            {msg.text}
          </div>
        )}
      </section>

      <section className="card stack">
        <h3>{t("data.sourcesTitle")}</h3>
        {isAfterEtvTermination(month) && (
          <div className="alert alert--info" role="note" data-testid="etv-last-known">
            {t("data.etvExpired", { date: ETV_FIRST_TERMINATION.split("-").reverse().join(".") })}
          </div>
        )}
        <p className="small muted">
          {t("data.sourcesDesc1")} <span className="badge badge--green">{t("badge.verified")}</span> {t("data.sourcesDesc2")}{" "}
          <span className="badge badge--amber">{t("badge.unconfirmed")}</span> {t("data.sourcesDesc3")}
        </p>
        <ul className="sources">
          {ALL_RULES.map((r) => (
            <li key={r.label}>
              <div className="row">
                <strong>{r.label}</strong>
                <RuleBadge rule={r} />
              </div>
              <RuleNote rule={r} />
            </li>
          ))}
        </ul>
      </section>

      <section className="card stack" aria-label={t("data.igbceAria")}>
        <div className="row">
          <h3>{t("data.igbceTitle")}</h3>
          <RuleBadge rule={IGBCE_CHEMIE_RULE} />
        </div>
        <RuleNote rule={IGBCE_CHEMIE_RULE} />
        {IGBCE_CHEMIE_TABLES.map((table) => (
          <div key={table.validFrom} className="stack">
            <p className="small">
              <strong>
                {t("data.igbceValidFrom", { date: table.validFrom.split("-").reverse().join(".") })}
                {table.increasePct ? ` (+${table.increasePct.toLocaleString("de-DE")} %)` : ""}
              </strong>
            </p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t("data.igbceColEg")}</th>
                    <th scope="col">{t("data.igbceColStart")}</th>
                    <th scope="col">{t("data.igbceCol2")}</th>
                    <th scope="col">{t("data.igbceCol3")}</th>
                    <th scope="col">{t("data.igbceCol4")}</th>
                    <th scope="col">{t("data.igbceCol6")}</th>
                  </tr>
                </thead>
                <tbody>
                  {IGBCE_CHEMIE_GROUPS.map((g) => {
                    const steps = table.groups[g];
                    const byYears = new Map(steps.map((s) => [s.fromYears, s]));
                    return (
                      <tr key={g}>
                        <th scope="row">EG {g}</th>
                        <td>{formatIgbceCell(byYears.get(0))}</td>
                        <td>{formatIgbceCell(byYears.get(2))}</td>
                        <td>{formatIgbceCell(byYears.get(3))}</td>
                        <td>{formatIgbceCell(byYears.get(4))}</td>
                        <td>{formatIgbceCell(byYears.get(6))}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="small muted">{t("data.igbceFootnote")}</p>
          </div>
        ))}
      </section>

      <section className="card stack">
        <h3>{t("data.holidaysTitle", { year, region: regionLabel(data.settings.region) })}</h3>
        <p className="small muted">
          {t("data.holidaysDesc")} {HOLIDAY_NOTE}
        </p>
        <ul className="small list">
          {holidays(year, data.settings.region, data.settings.localHolidays).map((h) => (
            <li key={h.date}>
              {new Date(`${h.date}T12:00:00Z`).toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "UTC" })} {h.name}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
