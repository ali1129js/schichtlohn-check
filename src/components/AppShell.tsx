import type { ReactNode } from "react";
import { useI18n, type MessageKey } from "@/i18n";
import { useData } from "@/state/DataContext";
import { MotionToggle } from "./MotionToggle";
import { ThemeButton } from "./ThemePicker";

export type Tab = "shifts" | "pay" | "payslip" | "settings" | "data";
export const TABS: { id: Tab; labelKey: MessageKey }[] = [
  { id: "shifts", labelKey: "nav.shifts" },
  { id: "pay", labelKey: "nav.pay" },
  { id: "payslip", labelKey: "nav.payslip" },
  { id: "settings", labelKey: "nav.settings" },
  { id: "data", labelKey: "nav.data" },
];

export function PrivacyNote() {
  const { t } = useI18n();
  return (
    <p className="privacy-note" role="note">
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
        <path d="M6 10V8a6 6 0 1 1 12 0v2h1v11H5V10zm2 0h8V8a4 4 0 1 0-8 0z" fill="currentColor" />
      </svg>
      <span>
        <strong>{t("privacy.strong")}</strong> {t("privacy.rest")}
      </span>
    </p>
  );
}

export function LanguageToggle() {
  const { locale, setLocale, t } = useI18n();
  return (
    <div className="lang-toggle" role="group" aria-label={t("header.language")}>
      <button type="button" aria-pressed={locale === "de"} onClick={() => setLocale("de")}>
        DE
      </button>
      <button type="button" aria-pressed={locale === "en"} onClick={() => setLocale("en")}>
        EN
      </button>
    </div>
  );
}

export function AppShell({ tab, onTab, children }: { tab: Tab; onTab: (t: Tab) => void; children: ReactNode }) {
  const { loadError, saveError } = useData();
  const { t } = useI18n();
  return (
    <div>
      <header className="topbar">
        <div className="topbar__inner">
          <a href="#shifts" className="brand" onClick={() => onTab("shifts")}>
            Schichtlohn-Check
            <small>{t("header.subtitle")}</small>
          </a>
          <span className="spacer" />
          <div className="theme-tools">
            <LanguageToggle />
            <ThemeButton />
            <MotionToggle />
          </div>
        </div>
        <nav className="nav" aria-label={t("nav.label")}>
          {TABS.map((item) => (
            <a key={item.id} href={`#${item.id}`} aria-current={tab === item.id ? "page" : undefined} onClick={() => onTab(item.id)}>
              {t(item.labelKey)}
            </a>
          ))}
        </nav>
        <div className="accent-rule" />
      </header>
      {loadError && (
        <div role="alert" className="alert" style={{ margin: 14 }}>
          <strong>{t("error.loadTitle")}</strong> ({loadError.reason}). {t("error.loadBody", { backupKey: loadError.backupKey })}
        </div>
      )}
      {saveError && (
        <div role="alert" className="alert" style={{ margin: 14 }}>
          <strong>{t("error.saveTitle")}</strong> {saveError}
        </div>
      )}
      <main className="page">{children}</main>
      <footer className="footer">
        <PrivacyNote />
        <p>{t("footer.disclaimer")}</p>
        <p className="small muted">
          Schichtlohn-Check v{__APP_VERSION__} ·{" "}
          <a href="https://github.com/ali1129js/schichtlohn-check/blob/main/CHANGELOG.md" rel="noreferrer">
            {t("footer.changelog")}
          </a>
        </p>
      </footer>
    </div>
  );
}
