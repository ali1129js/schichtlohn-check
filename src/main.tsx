import "./lib/zod-config";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { DataProvider } from "./state/DataContext";
import { HolidaySyncProvider } from "./state/HolidaySync";
import { ThemeProvider } from "./state/ThemeContext";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <DataProvider>
        <HolidaySyncProvider>
          <App />
        </HolidaySyncProvider>
      </DataProvider>
    </ThemeProvider>
  </StrictMode>
);
