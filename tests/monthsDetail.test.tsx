// @vitest-environment jsdom
import { SCHEMA_VERSION } from "@/lib/model";
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { I18nProvider } from "@/i18n";
import { yearToDateTotals } from "@/lib/yearTotals";
import { DATA_KEY } from "@/lib/storage";
import type { AppData } from "@/lib/model";
import { PayPage } from "@/pages/PayPage";
import { DataProvider } from "@/state/DataContext";
import { settings, shift } from "./helpers";

const st = settings({ region: "BE" });
const shifts = [
  shift("2026-01-10", "06:00", "14:00"),
  shift("2026-02-14", "22:00", "06:00", [{ start: "02:00", minutes: 30 }]),
  shift("2026-03-08", "06:00", "14:00"), // Sunday
  shift("2026-04-02", "06:00", "14:00"),
];

function seed() {
  const data: AppData = { schemaVersion: SCHEMA_VERSION, labelMap: {}, settings: st, shifts, payslips: {} };
  localStorage.setItem(DATA_KEY, JSON.stringify(data));
}

function renderPage(month: string, locale: "en" | "de" = "en") {
  seed();
  return render(
    <I18nProvider initialLocale={locale}>
      <DataProvider>
        <PayPage month={month} onMonth={() => {}} />
      </DataProvider>
    </I18nProvider>,
  );
}

describe("PayPage months in detail (SL-22)", () => {
  afterEach(() => {
    localStorage.clear();
  });

  it("sits closed under the year-to-date strip and lists January to the active month", () => {
    renderPage("2026-03");
    const details = screen.getByTestId("ytd-months") as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(screen.getByText("Months in detail")).toBeTruthy();
    expect(screen.getByTestId("ytd-strip").nextElementSibling).toBe(details);

    const rows = within(details).getAllByRole("row").filter((row) => row.closest("tbody"));
    expect(rows.map((row) => row.getAttribute("data-testid"))).toEqual([
      "ytd-month-2026-01",
      "ytd-month-2026-02",
      "ytd-month-2026-03",
    ]);
    const ytd = yearToDateTotals(shifts, {}, "2026-03", st);
    for (const row of ytd.rows) {
      const cells = within(screen.getByTestId("ytd-month-" + row.month)).getAllByRole("cell");
      expect(cells).toHaveLength(3);
    }
    expect(within(screen.getByTestId("ytd-month-2026-01")).getByRole("rowheader").textContent).toBe("January 2026");
    expect(within(details).getAllByRole("columnheader").map((c) => c.textContent)).toEqual([
      "Month",
      "Hours",
      "Gross pay",
      "Allowances (night, Sunday, holiday)",
    ]);
  });

  it("shows a totals row that equals the year-to-date strip", () => {
    renderPage("2026-04");
    expect(screen.getByTestId("ytd-months-total-hours").textContent).toBe(screen.getByTestId("ytd-hours").textContent);
    expect(screen.getByTestId("ytd-months-total-gross").textContent).toBe(screen.getByTestId("ytd-gross").textContent);
    expect(screen.getByTestId("ytd-months-total-allowances").textContent).toBe(
      screen.getByTestId("ytd-allowances").textContent,
    );
    expect(within(screen.getByTestId("ytd-months-total")).getByRole("rowheader").textContent).toBe("Total");
  });

  it("marks only the active month row", () => {
    renderPage("2026-02");
    const active = screen.getByTestId("ytd-month-2026-02");
    expect(active.getAttribute("aria-current")).toBe("true");
    expect(active.classList.contains("ytd-months__active")).toBe(true);
    expect(within(active).getByText("Active month")).toBeTruthy();
    const other = screen.getByTestId("ytd-month-2026-01");
    expect(other.getAttribute("aria-current")).toBeNull();
    expect(within(other).queryByText("Active month")).toBeNull();
    expect(screen.queryByTestId("ytd-month-2026-03")).toBeNull();
  });

  it("uses German labels", () => {
    renderPage("2026-03", "de");
    expect(screen.getByText("Monate im Detail")).toBeTruthy();
    expect(within(screen.getByTestId("ytd-month-2026-03")).getByText("Aktiver Monat")).toBeTruthy();
    expect(within(screen.getByTestId("ytd-months-total")).getByRole("rowheader").textContent).toBe("Summe");
    expect(within(screen.getByTestId("ytd-months")).getAllByRole("columnheader")[0]?.textContent).toBe("Monat");
  });
});
