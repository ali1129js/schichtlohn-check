import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/i18n";
import { THEMES, type Theme } from "@/lib/theme";
import { useTheme } from "@/state/ThemeContext";

const SWATCH: Record<Theme, [string, string]> = {
  khaki: ["#D8CDAE", "#EBE4D0"],
  graphite: ["#1E2329", "#2A313A"],
  midnight: ["#1B1428", "#2A2238"],
};

/** Radio group of the three themes. */
export function ThemeOptions({ onPicked }: { onPicked?: () => void }) {
  const { theme, chosen, setTheme } = useTheme();
  const { t, locale } = useI18n();
  const name = useId();
  return (
    <fieldset className="theme-options">
      <legend className="small muted">
        {t("theme.label")}
        {chosen ? "" : locale === "de" ? " (Geräteeinstellung)" : " (following your device)"}
      </legend>
      {THEMES.map((item) => (
        <label key={item.id} className="theme-option">
          <input
            type="radio"
            name={name}
            value={item.id}
            checked={theme === item.id}
            onChange={() => {
              setTheme(item.id);
              onPicked?.();
            }}
          />
          <span className="theme-swatch" aria-hidden="true" style={{ background: `linear-gradient(135deg, ${SWATCH[item.id][0]} 50%, ${SWATCH[item.id][1]} 50%)` }} />
          {item.label}
        </label>
      ))}
    </fieldset>
  );
}

/** Small header button that opens the theme options. */
export function ThemeButton() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const panelId = useId();
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <div className="theme-menu" ref={ref}>
      <button
        type="button"
        className="icon-btn"
        aria-label={t("theme.menu")}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" strokeWidth="2" />
          <path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" />
        </svg>
      </button>
      {open && (
        <div className="theme-panel card" id={panelId}>
          <ThemeOptions onPicked={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}
