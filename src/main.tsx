import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Tell the welcome intro in index.html that the app is on screen, so it can fade away.
requestAnimationFrame(() => {
  (window as unknown as { __rookwiseReady?: boolean }).__rookwiseReady = true;
  window.dispatchEvent(new Event("rookwise:ready"));
});
