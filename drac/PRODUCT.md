# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Coordinator (night-shift control room):** Triages the ranked DMA priority queue, reviews evidence, caveats, and freshness, and manually assigns the available crew.
- **Crew lead:** Reviews assigned case details, evidence, human-decision boundaries, and transitions case status (`assign` -> `acknowledge` -> `escalate` / `close`).
- **NRW analyst:** Inspects DMA-level temporal night-flow charts, apparent loss trends, citizen report themes, pressure events, work orders, and runs scenario replays (`A`–`E`) or data uploads.
- **Demo judges & visiting engineers (landing page):** Evaluates what the platform decides, why it can be trusted, and enters the control room.

## Product Purpose

Water Loss Command Platform for a Dhaka water utility's night control room. It fuses night-flow telemetry, pressure events, work orders, and citizen reports into a transparent, ranked DMA priority queue with confidence, caveats, and evidence so operators can decide where to send their limited night crew.

## Positioning

- **Evidence-first, never autonomous dispatch:** Every assignment is made by a human operator through an explicit confirmation flow; when `review_required` is true, the operator must confirm they have read the evidence and caveats.
- **Honest uncertainty:** Confidence drops and is visibly marked when sensor feeds go stale or offline; rankings never hide missing data or use high-confidence styling on stale feeds.
- **Non-accusatory language:** All status and risk labels come strictly from `lib/wording.ts` ("Suspected leak", "Reports need verification", "Likely data artifact", "Unusual pattern", "Pressure issue", "Demand surge", "Normal"). Words such as `theft`, `illegal`, `fraud`, `confirmed leak`, and `culprit` are banned from UI copy and enforced by unit test.

## Operating Context

- Primary display environment: 1280x720 projector / laptop in a night-shift control room, scaling down to tablet width.
- Timezone: API returns UTC; all timestamps are displayed in Dhaka time (`UTC+6`) with date, UTC on hover, and relative times anchored to the simulated clock from `/api/v1/system/status` (never the browser clock).
- Role switcher in top bar (`coordinator`, `crew_lead`, `nrw_analyst`) stored in `localStorage` for demo ergonomics (no login/JWT).
- Backend integration via Next.js `/api/:path*` rewrite to `BACKEND_URL`, with graceful fallback to last-good cached data ("stale view") or bundled mock snapshots when the backend is unreachable.

## Capabilities and Constraints

- **Routes:** `/` (landing page), `/queue` (priority queue), `/cases` (case list), `/cases/[caseId]` (case detail, EN/BN explanation, workflow & audit CSV export), `/dma/[dmaId]` (DMA detail, night-flow & loss charts with synthetic points marked, report themes, pressure events, work orders), `/data` (scenario A–E replay, reset, multi-file upload, rejects table), `/system` (feed status, role health, fallback indicator, policy version, sim clock, role disable toggles), `/map` (DMA spatial overview).
- **Transparency rules:** Every number in an explanation must appear in `EvidenceList`; AI-reworded vs. template explanations are visibly labeled; synthetic baseline/history points are visually distinct with a "generated baseline" legend.
- **Bilingual explanation support:** English (`en`) and Bangla (`bn` with `lang="bn"` and Noto Sans Bengali).
- **Stack:** Next.js App Router, TypeScript, Bun, Tailwind CSS, Radix UI primitives + Lucide icons, TanStack Query, Recharts, `next/font/google` (Atkinson Hyperlegible & Noto Sans Bengali).

## Evidence on Hand

- `FRONTEND.md`: Full UI specification, routes, component tree, data contracts, UI rules, and Section 7 design tokens.
- `Intelligence Engine – Implementation Spec (Spring Boot).md`: `DmaAssessment` JSON contract (Section 9) and scoring/fusion rules.
- `NeuraHack2026/scenarios` and `NeuraHack2026/samples`: Backend sample/scenario datasets.

## Product Principles

1. **Human decides, system explains:** Never auto-assign crews or hide why a DMA ranked where it did.
2. **Uncertainty is first-class:** Stale feeds, degraded roles, and review flags are always visible alongside scores.
3. **Strict vocabulary discipline:** Only approved non-accusatory wording from `lib/wording.ts`.
4. **Simulated clock integrity:** Every relative timestamp and "as of" badge reflects the system simulation clock in Dhaka time.
5. **Graceful degradation:** Failed polls preserve the last good view in read-only stale mode rather than blanking the console.

## Accessibility & Inclusion

- Status is never conveyed by color alone (always paired with text label or icon).
- Visible keyboard focus everywhere; keyboard-navigable priority table rows; focus-trapped dialogs.
- `lang="bn"` on Bangla text blocks; `prefers-reduced-motion` respected.
- WCAG AA contrast across all token pairs.
