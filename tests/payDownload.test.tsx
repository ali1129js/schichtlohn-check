import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "@/i18n";
import { DataProvider } from "@/state/DataContext";
import { PayPage } from "@/pages/PayPage";
import {
  buildMarkdownBlob,
  downloadPaySummaryMarkdown,
  paySummaryFilename,
} from "@/lib/download";

describe("paySummary download helper", () => {
  it("builds schichtlohn-YYYY-MM.md filenames and falls back safely", () => {
    expect(paySummaryFilename("2026-08")).toBe("schichtlohn-2026-08.md");
    expect(paySummaryFilename(" 2026-12 ")).toBe("schichtlohn-2026-12.md");
    expect(paySummaryFilename("invalid")).toBe("schichtlohn-summary.md");
  });

  it("creates a UTF-8 markdown Blob", async () => {
    const blob = buildMarkdownBlob("# Pay Summary\n");
    expect(blob.type).toContain("text/markdown");
    expect(await blob.text()).toBe("# Pay Summary\n");
  });

  it("returns filename safely in non-DOM environments", () => {
    expect(downloadPaySummaryMarkdown("2026-08", "# Test")).toBe("schichtlohn-2026-08.md");
  });

  it("renders Download .md button in DE and EN PayPage markup", () => {
    const deHtml = renderToStaticMarkup(
      <I18nProvider initialLocale="de">
        <DataProvider>
          <PayPage month="2026-08" onMonth={vi.fn()} />
        </DataProvider>
      </I18nProvider>,
    );
    expect(deHtml).toContain("Als .md laden");

    const enHtml = renderToStaticMarkup(
      <I18nProvider initialLocale="en">
        <DataProvider>
          <PayPage month="2026-08" onMonth={vi.fn()} />
        </DataProvider>
      </I18nProvider>,
    );
    expect(enHtml).toContain("Download .md");
  });
});
