import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useI18n, type MessageKey } from "@/i18n";
import { resolveShortcut, SHORTCUTS } from "@/lib/shortcuts";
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

export function AppShell({
  tab,
  onTab,
  onPrevMonth,
  onNextMonth,
  children,
}: {
  tab: Tab;
  onTab: (t: Tab) => void;
  onPrevMonth?: () => void;
  onNextMonth?: () => void;
  children: ReactNode;
}) {
  const { loadError, saveError } = useData();
  const { t } = useI18n();
  const [helpOpen, setHelpOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const openHelp = useCallback((opener?: HTMLElement | null) => {
    if (typeof document !== "undefined") {
      returnFocusRef.current =
        opener ??
        (document.activeElement instanceof HTMLElement ? document.activeElement : triggerRef.current);
    }
    setHelpOpen(true);
  }, []);

  const closeHelp = useCallback(() => {
    setHelpOpen(false);
    const target = returnFocusRef.current ?? triggerRef.current;
    returnFocusRef.current = null;
    if (target && target.isConnected) {
      target.focus();
    }
  }, []);

  useEffect(() => {
    if (helpOpen) {
      closeRef.current?.focus();
    }
  }, [helpOpen]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onKeyDown = (event: KeyboardEvent) => {
      const action = resolveShortcut(event, helpOpen);
      if (!action) return;
      if (action === "open-help") {
        event.preventDefault();
        openHelp();
      } else if (action === "close-help") {
        event.preventDefault();
        closeHelp();
      } else if (action === "prev-month" && onPrevMonth) {
        event.preventDefault();
        onPrevMonth();
      } else if (action === "next-month" && onNextMonth) {
        event.preventDefault();
        onNextMonth();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [helpOpen, openHelp, closeHelp, onPrevMonth, onNextMonth]);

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
            <button
              ref={triggerRef}
              type="button"
              className="btn"
              aria-label={t("shortcuts.button")}
              aria-haspopup="dialog"
              aria-expanded={helpOpen}
              onClick={() => openHelp(triggerRef.current)}
            >
              ?
            </button>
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
      {helpOpen && (
        <div
          className="modal-backdrop"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.45)",
            display: "grid",
            placeItems: "center",
            zIndex: 100,
            padding: 16,
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) closeHelp();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="shortcuts-dialog-title"
            className="card"
            style={{ maxWidth: 420, width: "100%", padding: 20 }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 12 }}>
              <h2 id="shortcuts-dialog-title" style={{ margin: 0 }}>
                {t("shortcuts.title")}
              </h2>
              <button ref={closeRef} type="button" className="btn" onClick={closeHelp}>
                {t("shortcuts.close")}
              </button>
            </div>
            <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "8px 16px", margin: 0 }}>
              {SHORTCUTS.map((item) => (
                <div key={item.keys} style={{ display: "contents" }}>
                  <dt>
                    <kbd>{item.keys}</kbd>
                  </dt>
                  <dd style={{ margin: 0 }}>{t(item.labelKey)}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      )}
    </div>
  );
}
