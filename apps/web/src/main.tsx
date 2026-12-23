import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource-variable/dm-sans";
import "@fontsource/eb-garamond/400.css";
import "@fontsource/eb-garamond/500.css";
import "@fontsource/eb-garamond/600.css";
import "../../../design/tokens.css";
import "./styles/app.css";
import { App } from "./App";
import { answerBackButton } from "./lib/android";
import { routeExternalLinks } from "./lib/desktop";

routeExternalLinks();
answerBackButton();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
