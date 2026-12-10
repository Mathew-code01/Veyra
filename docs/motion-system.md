# VEYRA Desktop — Product-Grade Motion Specification

VEYRA Desktop shares VEYRA's cross-platform motion language (`#5B4FC0` indigo restraint, calm editorial curves, and deterministic timing) while adapting to the requirements of a real-time interview copilot.

See the full cross-platform reference catalog in `veyra-website/docs/motion-system.md`.

---

## Core Motion Principles for Desktop

1. **Zero interview distraction**: No continuous ambient loops, decorative blurs, or bounce/overshoot springs during `LiveInterview` or inside `CopilotOverlay`.
2. **Spatial & state clarity**:
   - Navigation switches (`AppShell`, `Sidebar`) use quick `220ms–260ms` directional fades (`cubic-bezier(0.2, 0.75, 0.25, 1)`).
   - Active sidebar indicator animates smoothly across items using subtle scale/opacity transitions.
   - Settings tabs (`Settings.tsx`) and modal dialogs (`Dialog.tsx`) use deterministic `180ms–240ms` surface reveals.
   - `CopilotOverlay` uses compact height-locked transitions (`max-height`, `opacity`, `transform`) so switching between `Idle`, `Listening`, `Thinking`, `Answer`, and `Paused` never covers the candidate's interview call.
   - `QuestionPractice` transitions stages cleanly (prompt → recording/typing → evaluation feedback) with progressive metric bar fills (`transition-[width] duration-300`).
3. **Lightweight & reduced-motion compliant**:
   - All motion primitives live in CSS (`client/src/styles/globals.css` and `client/src/styles/experience.css`), requiring zero extra runtime animation dependency.
   - `@media (prefers-reduced-motion: reduce)` collapses transition and keyframe durations to `0.01ms` immediately.

## Keyframe & Class Primitives

- `.veyra-enter` / `.veyra-view-enter`: `220ms cubic-bezier(0.2, 0.75, 0.25, 1)` workspace route & panel entry.
- `.veyra-tab-panel`: `180ms cubic-bezier(0.2, 0.75, 0.25, 1)` Settings & tab switch clarity.
- `.veyra-stagger`: Staggered first-paint child reveal (`40ms` increments, capped at `240ms`).
- `.veyra-overlay-enter`: Compact crisp `180ms` overlay panel arrival.
- `.veyra-stage-switch`: `180ms` subtle slide-up + fade for Practice & Live Copilot stage changes.
- `.veyra-audio-bars`: Deterministic real-state voice bar indicators (active only when audio capture is active and reduced motion is off).
- `.veyra-status-live`: Subtle ring pulse strictly scoped to active capture indicator (`Live`).
- `.veyra-progress-fill`: `320ms cubic-bezier(0.22, 1, 0.36, 1)` fill transition for practice/readiness gauges.
