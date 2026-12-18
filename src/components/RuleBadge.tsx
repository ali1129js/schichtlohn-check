import { useI18n } from "@/i18n";
import type { RuleValue } from "@/rules/defaults";

/** Shows where a default comes from. Unconfirmed values always get a visible badge. */
export function RuleBadge({ rule, compact }: { rule: RuleValue<unknown>; compact?: boolean }) {
  const { t } = useI18n();
  return (
    <span className="rule-badges">
      {rule.status === "likely" ? (
        <span className="badge badge--blue" title={`${t("badge.likely")}. ${rule.note ?? ""}`}>
          {t("badge.likely")}
        </span>
      ) : rule.verified ? (
        <span className="badge badge--green" title={`${t("badge.verified")} ${rule.asOf}: ${rule.source}`}>
          {t("badge.verified")}
        </span>
      ) : (
        <span className="badge badge--amber" title={`${t("badge.unconfirmed")}. ${rule.note ?? ""}`}>
          {t("badge.unconfirmed")}
        </span>
      )}
      {rule.kind === "maximum" && (
        <span className="badge badge--blue" title={t("badge.maximum")}>
          {t("badge.maximum")}
        </span>
      )}
      {!compact && rule.sourceUrl && (
        <a className="small" href={rule.sourceUrl} target="_blank" rel="noreferrer noopener">
          {t("badge.source")}
        </a>
      )}
    </span>
  );
}

export function RuleNote({ rule }: { rule: RuleValue<unknown> }) {
  const { t } = useI18n();
  return (
    <p className="small muted">
      {rule.source} ({t("badge.checked", { date: rule.asOf })}).{rule.note ? ` ${rule.note}` : ""}
    </p>
  );
}
