import { formatMonthLabel, useI18n } from "@/i18n";
import { shiftMonth, todayISO } from "@/lib/format";

export function MonthNav({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  const { locale, t } = useI18n();
  // SL-23: the current month, computed the same way App picks its starting month.
  const currentMonth = todayISO().slice(0, 7);
  const isCurrentMonth = month === currentMonth;
  return (
    <div className="month-nav" role="group" aria-label={t("month.nav")}>
      <button type="button" className="btn" onClick={() => onChange(shiftMonth(month, -1))} aria-label={t("month.prev")}>
        ‹
      </button>
      <h2 aria-live="polite">{formatMonthLabel(month, locale)}</h2>
      <button type="button" className="btn" onClick={() => onChange(shiftMonth(month, 1))} aria-label={t("month.next")}>
        ›
      </button>
      <button
        type="button"
        className="btn month-today-btn"
        onClick={() => onChange(currentMonth)}
        disabled={isCurrentMonth}
      >
        {t("month.today")}
      </button>
    </div>
  );
}
