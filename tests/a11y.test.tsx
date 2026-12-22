// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { axe } from "vitest-axe";
import { I18nProvider, type Locale } from "@/i18n";
import { DataPage } from "@/pages/DataPage";
import { PayPage } from "@/pages/PayPage";
import { PayslipPage } from "@/pages/PayslipPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { ShiftsPage } from "@/pages/ShiftsPage";
import { DataProvider } from "@/state/DataContext";

const AXE_OPTIONS = {
  rules: {
    "color-contrast": { enabled: false },
  },
};

function renderPage(node: React.ReactNode, locale: Locale) {
  return render(
    <I18nProvider initialLocale={locale}>
      <DataProvider>
        <main>{node}</main>
      </DataProvider>
    </I18nProvider>
  );
}

describe("SL-14 vitest-axe accessibility suite", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  const pages: [string, () => React.ReactNode][] = [
    ["PayPage", () => <PayPage month="2026-03" onMonth={() => {}} />],
    ["PayslipPage", () => <PayslipPage month="2026-03" onMonth={() => {}} />],
    ["ShiftsPage", () => <ShiftsPage month="2026-03" onMonth={() => {}} />],
    ["DataPage", () => <DataPage month="2026-03" />],
    ["SettingsPage", () => <SettingsPage />],
  ];

  for (const locale of ["de", "en"] as const) {
    for (const [name, factory] of pages) {
      it(`has no axe violations on ${name} (${locale.toUpperCase()})`, async () => {
        const { container } = renderPage(factory(), locale);
        const results = await axe(container, AXE_OPTIONS);
        expect(results.violations).toEqual([]);
      });
    }
  }
});
