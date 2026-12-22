# LEARN.md — Schichtlohn-Check

A developer guide to how `schichtlohn-check` models German shift pay, runs in-browser payslip parsing, migrates local storage safely, and verifies everything with Vitest.

## Architecture at a glance

- **Entry & shell:** [src/main.tsx](src/main.tsx), [src/App.tsx](src/App.tsx), [src/components/AppShell.tsx](src/components/AppShell.tsx), [src/components/MonthNav.tsx](src/components/MonthNav.tsx).
- **Pages:**
  - [src/pages/ShiftsPage.tsx](src/pages/ShiftsPage.tsx) — monthly shift entry and editing.
  - [src/pages/PayPage.tsx](src/pages/PayPage.tsx) — gross/net shift pay and supplement breakdown.
  - [src/pages/PayslipPage.tsx](src/pages/PayslipPage.tsx) — PDF/image payslip import and side-by-side comparison.
  - [src/pages/SettingsPage.tsx](src/pages/SettingsPage.tsx) — tariff preset picker, Basic/Advanced rates, and "Setup from payslip".
  - [src/pages/DataPage.tsx](src/pages/DataPage.tsx) — tariff tables, JSON backup export/import, and data transparency.
- **Themes & motion:** [src/lib/theme.ts](src/lib/theme.ts), [src/components/ThemePicker.tsx](src/components/ThemePicker.tsx), [src/components/MotionToggle.tsx](src/components/MotionToggle.tsx), [src/index.css](src/index.css).

## Tariff rules & pay calculation

Frequently changing pay tables live in data files so updates are small edits rather than rebuilds:

- **Tariff table data:** [src/rules/tariffs.json](src/rules/tariffs.json) stores structured wage tables, including **IGBCE Chemie Berlin West 2027**, alongside base defaults in [src/rules/defaults.ts](src/rules/defaults.ts).
- **Core calculation:** [src/lib/calc.ts](src/lib/calc.ts) computes regular hours, night/Sunday/holiday supplements (`§ 3b EStG` tax-free limits), and monthly totals using [src/lib/time.ts](src/lib/time.ts), [src/lib/holidays.ts](src/lib/holidays.ts), and [src/lib/model.ts](src/lib/model.ts).
- **Holiday sync:** [src/lib/holidays-remote.ts](src/lib/holidays-remote.ts) and [src/state/HolidaySync.tsx](src/state/HolidaySync.tsx) fetch and cache public holidays with a "Last fetched" timestamp and manual refresh.
- **Payslip comparison:** [src/lib/compare.ts](src/lib/compare.ts) diffs calculated shift pay against imported payslip lines.

## Storage & non-destructive migrations

- **Versioned persistence:** [src/lib/storage.ts](src/lib/storage.ts) validates saved data with Zod ([src/lib/zod-config.ts](src/lib/zod-config.ts)) and migrates older schemas in place without wiping user records.
- **Setup from payslip:** [src/lib/settingsFromPayslip.ts](src/lib/settingsFromPayslip.ts) extracts candidate rates from an imported payslip and previews them before applying.

## In-browser payslip import pipeline

All payslip parsing stays in the browser so private payroll documents never leave the user's device:

- **Source handling & PDF text:** [src/components/PdfImport.tsx](src/components/PdfImport.tsx), [src/import/source.ts](src/import/source.ts), [src/import/pdfText.ts](src/import/pdfText.ts), [src/import/heic.ts](src/import/heic.ts), [src/import/polyfills.ts](src/import/polyfills.ts).
- **Layout profiles & parsing:** [src/import/profiles.ts](src/import/profiles.ts), [src/import/parser.ts](src/import/parser.ts), [src/import/categories.ts](src/import/categories.ts), [src/import/preview.ts](src/import/preview.ts).
- **Synthetic fixtures:** [src/import/samplePayslipPdf.ts](src/import/samplePayslipPdf.ts) and [tests/fixtures/synthetic.ts](tests/fixtures/synthetic.ts) keep tests realistic without real personal data.

## Internationalisation (DE / EN)

- **Locale provider & helpers:** [src/i18n/index.tsx](src/i18n/index.tsx) defaults to German (`de`) and persists the user's toggle.
- **String tables:** [src/i18n/de.json](src/i18n/de.json) and [src/i18n/en.json](src/i18n/en.json) are verified for key parity by [tests/i18n.test.tsx](tests/i18n.test.tsx).

## Running checks & tests

```bash
npm run guard      # leak-guard check (also runs automatically before test & build)
npm run typecheck  # tsc --noEmit
npm test           # Vitest suite (455+ tests)
npm run build      # guard + OCR asset copy + typecheck + Vite production build
```

Key test suites live under `tests/`:

- [tests/calc.test.ts](tests/calc.test.ts) & [tests/igbce-chemie.test.tsx](tests/igbce-chemie.test.tsx) — pay formulas and IGBCE Chemie Berlin West 2027 table.
- [tests/storage.test.ts](tests/storage.test.ts) & [tests/migrations.test.ts](tests/migrations.test.ts) — schema validation and version upgrades.
- [tests/parser.test.ts](tests/parser.test.ts), [tests/layouts.test.ts](tests/layouts.test.ts), [tests/auto-import.test.ts](tests/auto-import.test.ts) — payslip extraction.
- [tests/settings-from-payslip.test.tsx](tests/settings-from-payslip.test.tsx) — preview-before-apply settings extraction.
- [tests/holiday-sync.ui.test.tsx](tests/holiday-sync.ui.test.tsx) & [tests/ui.test.tsx](tests/ui.test.tsx) — UI flows.
