// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n";
import { PayPage } from "@/pages/PayPage";
import { DataProvider } from "@/state/DataContext";

describe("PayPage print summary", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders a Print button in EN and calls window.print", () => {
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {});
    render(
      <I18nProvider initialLocale="en">
        <DataProvider>
          <PayPage month="2026-03" onMonth={() => {}} />
        </DataProvider>
      </I18nProvider>
    );
    const btn = screen.getByRole("button", { name: "Print" });
    fireEvent.click(btn);
    expect(printSpy).toHaveBeenCalledTimes(1);
  });

  it("renders a Drucken button in DE and calls window.print", () => {
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {});
    render(
      <I18nProvider initialLocale="de">
        <DataProvider>
          <PayPage month="2026-03" onMonth={() => {}} />
        </DataProvider>
      </I18nProvider>
    );
    const btn = screen.getByRole("button", { name: "Drucken" });
    fireEvent.click(btn);
    expect(printSpy).toHaveBeenCalledTimes(1);
  });

  it("includes @media print rules hiding chrome in src/index.css", () => {
    const css = readFileSync(resolve(process.cwd(), "src/index.css"), "utf8");
    expect(css).toContain("@media print");
    expect(css).toContain(".topbar");
    expect(css).toContain(".pay-print-btn");
  });
});
