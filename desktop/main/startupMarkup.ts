// desktop/main/startupMarkup.ts
//
// Pure markup for the startup splash. No Electron imports: the splash is
// rendered before the React application exists, so it must not depend on the
// renderer bundle, the preload bridge or any network asset.
//
// The splash exists so a slow or failing startup never presents an empty
// window. It always shows the product name, the current stage and honest
// progress, and it never implies the workspace is ready before it is.

import type { StartupStageId } from "./startupState";

export interface StartupRenderState {
  readonly stage: StartupStageId;
  readonly label: string;
  readonly detail?: string;
  readonly progress: number;
}

/** Ordered stages and the progress each one represents. */
export const STARTUP_STAGES: ReadonlyArray<{
  readonly stage: StartupStageId;
  readonly progress: number;
}> = Object.freeze([
  { stage: "boot", progress: 0.05 },
  { stage: "database", progress: 0.2 },
  { stage: "profile", progress: 0.35 },
  { stage: "security", progress: 0.5 },
  { stage: "models", progress: 0.65 },
  { stage: "services", progress: 0.8 },
  { stage: "renderer", progress: 0.9 },
  { stage: "ready", progress: 1 },
]);

export const INITIAL_STARTUP_STATE: StartupRenderState = Object.freeze({
  stage: "boot",
  label: "Starting VEYRA",
  progress: 0.05,
});

export function progressForStage(stage: StartupStageId): number {
  return STARTUP_STAGES.find((entry) => entry.stage === stage)?.progress ?? 0.05;
}

/** Clamp progress to 0–100 so a caller cannot render an invalid bar width. */
export function progressPercent(progress: number): number {
  if (!Number.isFinite(progress)) return 0;
  return Math.min(100, Math.max(0, Math.round(progress * 100)));
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Build the splash document. The markup contains no inline script: a strict
 * `default-src 'none'` policy blocks inline scripts, and relaxing it just to
 * paint a progress bar would weaken the policy for no reason. The main process
 * updates the document through `executeJavaScript`, which is not subject to
 * the page CSP.
 */
export function buildStartupMarkup(state: StartupRenderState = INITIAL_STARTUP_STATE): string {
  const initial = {
    label: state.label,
    detail: state.detail ?? "",
    progress: progressPercent(state.progress),
  };

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:;" />
<title>VEYRA</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body {
    display: flex; flex-direction: column; justify-content: center;
    gap: 18px; padding: 28px 32px;
    background: radial-gradient(120% 120% at 50% -10%, #1b1750 0%, #0b0d10 62%);
    color: #eef0f6;
    font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
    -webkit-user-select: none; user-select: none;
  }
  .brand { display: flex; align-items: center; gap: 12px; }
  .mark { width: 42px; height: 42px; flex: none; }
  .wordmark { font-size: 22px; font-weight: 600; letter-spacing: 0.22em; }
  .tagline { margin-top: 2px; font-size: 11.5px; letter-spacing: 0.06em; color: #9aa3b8; }
  .stage { font-size: 13.5px; font-weight: 500; color: #dfe3ee; min-height: 18px; }
  .detail { font-size: 12px; color: #8b93a8; min-height: 16px; }
  .track { height: 4px; border-radius: 999px; background: #232636; overflow: hidden; }
  .bar {
    height: 100%; width: ${initial.progress}%;
    border-radius: 999px;
    background: linear-gradient(90deg, #4b42d1, #7b6df0 55%, #a99bff);
    transition: width 240ms ease-out;
  }
  .footer { display: flex; justify-content: space-between; font-size: 11px; color: #6f778c; }
  .pulse { animation: pulse 1.6s ease-in-out infinite; }
  @keyframes pulse { 0%, 100% { opacity: 1 } 50% { opacity: 0.55 } }
</style>
</head>
<body>
  <div class="brand">
    <svg class="mark" viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="lw" x1="6" y1="6" x2="26" y2="44" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#6B5CE7" /><stop offset="52%" stop-color="#4338CA" /><stop offset="100%" stop-color="#1A146B" />
        </linearGradient>
        <linearGradient id="rw" x1="25" y1="18" x2="44" y2="7" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#4B42D1" /><stop offset="100%" stop-color="#6E61EE" />
        </linearGradient>
      </defs>
      <path d="M 5.4 8.2 C 4.5 6.6 6.2 5.1 7.8 6.0 L 32.0 24.4 C 33.1 25.2 33.4 26.8 32.7 28.0 L 25.0 41.8 C 24.1 43.4 21.8 43.4 20.9 41.8 L 5.4 8.2 Z" fill="url(#lw)" />
      <path d="M 41.4 6.6 C 42.6 5.4 44.4 6.5 44.1 8.1 L 39.6 31.0 C 39.4 32.3 38.4 33.3 37.1 33.5 L 30.0 34.6 L 41.4 6.6 Z" fill="url(#rw)" />
    </svg>
    <div>
      <div class="wordmark">VEYRA</div>
      <div class="tagline">Private interview preparation</div>
    </div>
  </div>

  <div class="stage pulse" id="stage" role="status" aria-live="polite">${escapeHtml(initial.label)}</div>
  <div class="track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${initial.progress}" id="track">
    <div class="bar" id="bar"></div>
  </div>
  <div class="detail" id="detail">${escapeHtml(initial.detail)}</div>
  <div class="footer"><span>Your data stays on this device</span><span id="percent">${initial.progress}%</span></div>
</body>
</html>`;
}

/**
 * Script the main process runs in the splash through `executeJavaScript`.
 *
 * It is a self-contained IIFE so nothing has to be pre-defined in the page,
 * and every value is JSON-encoded (or, for `textContent`, assigned as a plain
 * string) so stage text can never be interpreted as markup.
 */
export function buildStageUpdateScript(state: StartupRenderState): string {
  const payload = {
    label: state.label,
    detail: state.detail ?? "",
    progress: progressPercent(state.progress),
  };

  // Escape angle brackets as well: safe in JS source and, should this snippet
  // ever be logged or embedded in markup, it cannot open or close a tag.
  const encoded = JSON.stringify(payload)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e");

  return `(function (next) {
    var stageEl = document.getElementById("stage");
    var detailEl = document.getElementById("detail");
    var barEl = document.getElementById("bar");
    var trackEl = document.getElementById("track");
    var percentEl = document.getElementById("percent");
    if (!stageEl || !detailEl || !barEl || !trackEl || !percentEl) return;
    stageEl.textContent = next.label;
    detailEl.textContent = next.detail;
    barEl.style.width = next.progress + "%";
    percentEl.textContent = next.progress + "%";
    trackEl.setAttribute("aria-valuenow", String(next.progress));
  })(${encoded});`;
}
