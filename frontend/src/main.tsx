import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "@fontsource-variable/bricolage-grotesque/index.css";
import "@fontsource-variable/reddit-mono/index.css";
import "./index.css";
import { useThemeStore } from "./stores/useThemeStore";

// Apply persisted Light/Dark mode, custom palette, and font stack before first paint
useThemeStore.getState().initTheme();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
