import { useEffect, useState } from "react";
import { AppShell, TABS, type Tab } from "@/components/AppShell";
import { shiftMonth, todayISO } from "@/lib/format";
import { readMonthFromUrl, writeMonthToUrl } from "@/lib/urlState";
import { DataPage } from "@/pages/DataPage";
import { PayPage } from "@/pages/PayPage";
import { PayslipPage } from "@/pages/PayslipPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { ShiftsPage } from "@/pages/ShiftsPage";

const fromHash = (): Tab => {
  const h = location.hash.slice(1);
  return (TABS.find((t) => t.id === h)?.id ?? "shifts") as Tab;
};

export function App() {
  const [tab, setTab] = useState<Tab>(fromHash);
  const [month, setMonth] = useState(() => readMonthFromUrl(todayISO().slice(0, 7)));
  const handleMonth = (next: string) => {
    setMonth(next);
    writeMonthToUrl(next);
  };
  useEffect(() => {
    const on = () => setTab(fromHash());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  // Block body on purpose: newer Chrome returns a Promise from scrollTo, and an effect that
  // returns a non-function makes React throw on cleanup, which unmounted the whole app on every
  // tab change (tests/effects.test.ts).
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [tab]);
  return (
    <AppShell
      tab={tab}
      onTab={setTab}
      onPrevMonth={() => handleMonth(shiftMonth(month, -1))}
      onNextMonth={() => handleMonth(shiftMonth(month, 1))}
    >
      {tab === "shifts" && <ShiftsPage month={month} onMonth={handleMonth} />}
      {tab === "pay" && <PayPage month={month} onMonth={handleMonth} />}
      {tab === "payslip" && <PayslipPage month={month} onMonth={handleMonth} />}
      {tab === "settings" && <SettingsPage />}
      {tab === "data" && <DataPage month={month} />}
    </AppShell>
  );
}
