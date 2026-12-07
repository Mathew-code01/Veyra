import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./app/App";

import "./styles/globals.css";
import "./styles/experience.css";

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("Veyra root element was not found.");
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
