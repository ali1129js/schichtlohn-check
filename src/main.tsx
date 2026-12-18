import "./lib/zod-config";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { I18nProvider } from "./i18n";
import { DataProvider } from "./state/DataContext";
import { HolidaySyncProvider } from "./state/HolidaySync";
import { ThemeProvider } from "./state/ThemeContext";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <I18nProvider>
      <ThemeProvider>
        <DataProvider>
          <HolidaySyncProvider>
            <App />
          </HolidaySyncProvider>
        </DataProvider>
      </ThemeProvider>
    </I18nProvider>
  </StrictMode>
);
