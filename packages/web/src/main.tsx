// First import: modules run in import order, so the startup timing starts before most of the app runs.
import "./pwa/bootStart.ts";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "@fontsource-variable/nunito-sans/wght.css";
import "@fontsource-variable/nunito-sans/wght-italic.css";
import "@fontsource-variable/fraunces/wght.css";
import "@fontsource/dm-mono/400.css";
import "@fontsource/dm-mono/500.css";

import { App } from "./App.tsx";
import "./index.css";
import "./pixel/theme.css";
import { installTheme } from "./theme.ts";
import { installPreloadErrorRecovery, registerServiceWorker, stripNetworkShellParam } from "./pwa/serviceWorker.ts";
import { installVisualViewportSync } from "./pwa/viewport.ts";

installTheme();
stripNetworkShellParam();
installVisualViewportSync();
installPreloadErrorRecovery();
if (!import.meta.env.DEV) {
  registerServiceWorker();
}

const root = document.getElementById("root");
if (root === null) throw new Error("index.html has no #root element.");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
