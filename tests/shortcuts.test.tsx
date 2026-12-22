// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "@/components/AppShell";
import { I18nProvider } from "@/i18n";
import { isTypingTarget, resolveShortcut, SHORTCUTS } from "@/lib/shortcuts";
import { DataProvider } from "@/state/DataContext";
import { ThemeProvider } from "@/state/ThemeContext";

afterEach(() => {
  cleanup();
});

describe("shortcuts helper", () => {
  it("resolves [, ], ?, and Escape outside typing targets", () => {
    expect(SHORTCUTS.length).toBeGreaterThanOrEqual(4);
    expect(resolveShortcut({ key: "[", target: document.body }, false)).toBe("prev-month");
    expect(resolveShortcut({ key: "]", target: document.body }, false)).toBe("next-month");
    expect(resolveShortcut({ key: "?", target: document.body }, false)).toBe("open-help");
    expect(resolveShortcut({ key: "?", target: document.body }, true)).toBe("close-help");
    expect(resolveShortcut({ key: "Escape", target: document.body }, true)).toBe("close-help");
    expect(resolveShortcut({ key: "[", target: document.body }, true)).toBeNull();
  });

  it("ignores shortcuts while typing in input, textarea, select, or contentEditable", () => {
    for (const tag of ["input", "textarea", "select"] as const) {
      const el = document.createElement(tag);
      expect(isTypingTarget(el)).toBe(true);
      expect(resolveShortcut({ key: "?", target: el }, false)).toBeNull();
      expect(resolveShortcut({ key: "[", target: el }, false)).toBeNull();
    }
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    expect(isTypingTarget(editable)).toBe(true);
    expect(resolveShortcut({ key: "?", target: editable }, false)).toBeNull();
  });

  it("ignores modified keys", () => {
    expect(resolveShortcut({ key: "?", ctrlKey: true, target: document.body }, false)).toBeNull();
    expect(resolveShortcut({ key: "[", metaKey: true, target: document.body }, false)).toBeNull();
  });
});

describe("AppShell shortcuts dialog & month navigation", () => {
  function renderShell(locale: "de" | "en" = "en", onPrev = vi.fn(), onNext = vi.fn()) {
    return render(
      <I18nProvider initialLocale={locale}>
        <ThemeProvider>
          <DataProvider>
            <AppShell tab="shifts" onTab={vi.fn()} onPrevMonth={onPrev} onNextMonth={onNext}>
              <input aria-label="Test input" />
            </AppShell>
          </DataProvider>
        </ThemeProvider>
      </I18nProvider>,
    );
  }

  it("opens help dialog on ? and closes on Escape returning focus", async () => {
    const user = userEvent.setup();
    renderShell("en");
    const trigger = screen.getByRole("button", { name: "Keyboard shortcuts (?)" });
    trigger.focus();
    await user.keyboard("?");
    expect(screen.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("navigates months with [ and ] but ignores keys inside inputs", async () => {
    const user = userEvent.setup();
    const onPrev = vi.fn();
    const onNext = vi.fn();
    renderShell("de", onPrev, onNext);

    await user.keyboard("[[");
    await user.keyboard("]");
    expect(onPrev).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);

    const input = screen.getByLabelText("Test input");
    await user.click(input);
    await user.keyboard("?[[]");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onPrev).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);
  });
});
