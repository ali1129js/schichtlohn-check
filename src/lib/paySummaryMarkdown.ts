import type { MonthResult } from "./calc";
import { eur, hours, num2 } from "./format";

export type PaySummaryLocale = "de" | "en";

const LABELS: Record<
  PaySummaryLocale,
  {
    heading: string;
    hoursHeading: string;
    payHeading: string;
    category: string;
    hours: string;
    worked: string;
    normal: string;
    night: string;
    sunday: string;
    holiday: string;
    component: string;
    rate: string;
    gross: string;
    taxFree: string;
    svFree: string;
    total: string;
  }
> = {
  de: {
    heading: "Lohnübersicht",
    hoursHeading: "Stunden",
    payHeading: "Bestandteile & Zuschläge (Brutto)",
    category: "Kategorie",
    hours: "Stunden",
    worked: "Gearbeitet",
    normal: "Normalstunden",
    night: "Nachtstunden",
    sunday: "Sonntagsstunden",
    holiday: "Feiertagsstunden",
    component: "Bestandteil",
    rate: "Satz (€/h)",
    gross: "Brutto",
    taxFree: "Steuerfrei",
    svFree: "SV-frei",
    total: "Brutto gesamt",
  },
  en: {
    heading: "Pay summary",
    hoursHeading: "Hours",
    payHeading: "Components & surcharges (gross)",
    category: "Category",
    hours: "Hours",
    worked: "Worked",
    normal: "Normal hours",
    night: "Night hours",
    sunday: "Sunday hours",
    holiday: "Holiday hours",
    component: "Component",
    rate: "Rate (€/h)",
    gross: "Gross",
    taxFree: "Tax-free",
    svFree: "SV-free",
    total: "Gross total",
  },
};

function escCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

/** Pure formatter: monthly hours, surcharges, and gross total as Markdown tables. */
export function formatPaySummaryMarkdown(
  result: MonthResult,
  locale: PaySummaryLocale = "de"
): string {
  const l = LABELS[locale];
  const h = result.hours;
  const lines: string[] = [
    `# ${l.heading} (${result.month})`,
    "",
    `## ${l.hoursHeading}`,
    "",
    `| ${l.category} | ${l.hours} |`,
    "| --- | ---: |",
    `| ${l.worked} | ${hours(h.worked)} |`,
    `| ${l.normal} | ${hours(h.normal)} |`,
    `| ${l.night} | ${hours(h.night)} |`,
    `| ${l.sunday} | ${hours(h.sunday)} |`,
    `| ${l.holiday} | ${hours(h.holiday)} |`,
    "",
    `## ${l.payHeading}`,
    "",
    `| ${l.component} | ${l.hours} | ${l.rate} | ${l.gross} | ${l.taxFree} | ${l.svFree} |`,
    "| --- | ---: | ---: | ---: | ---: | ---: |",
  ];

  for (const c of result.components) {
    lines.push(
      `| ${escCell(c.label)} | ${num2(c.hours)} | ${num2(c.rate)} | ${eur(c.amount)} | ${c.taxFree ? eur(c.taxFree) : "–"} | ${c.svFree ? eur(c.svFree) : "–"} |`
    );
  }

  lines.push(
    `| **${l.total}** | | | **${eur(result.total)}** | **${eur(result.taxFree)}** | **${eur(result.svFree)}** |`
  );

  return lines.join("\n");
}
