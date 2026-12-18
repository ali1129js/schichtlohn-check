import { formatMonthLabel, useI18n } from "@/i18n";
import { shiftMonth } from "@/lib/format";

export function MonthNav({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  const { locale, t } = useI18n();
  return (
    <div className="month-nav" role="group" aria-label={t("month.nav")}>
      <button type="button" className="btn" onClick={() => onChange(shiftMonth(month, -1))} aria-label={t("month.prev")}>
        ‹
      </button>
      <h2 aria-live="polite">{formatMonthLabel(month, locale)}</h2>
      <button type="button" className="btn" onClick={() => onChange(shiftMonth(month, 1))} aria-label={t("month.next")}>
        ›
      </button>
    </div>
  );
}
