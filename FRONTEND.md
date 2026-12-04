# Frontend spec: Water Loss Command Platform (Next.js + Bun)

Spec for the coding agent that builds `frontend/`. It covers the stack, routes, components, data contracts, the landing page and the build order.
Companion docs: *NeuraHack 2026 – Water Loss Platform* (architecture) and *Intelligence Engine – Implementation Spec* (the `DmaAssessment` JSON).

Status markers used below:
- **Decided**: chosen by the team.
- **Proposed**: a recommendation; ask before adding it.
- **NOT VERIFIED**: check before relying on it.

---

## 1. Goals and priorities

The frontend is the operator console. It is the whole live demo and is worth 20/100 points directly (queue, evidence, case workflow). It also carries the resilience and scenario demos.

Build in this order of value:
1. Priority queue with visible factors, confidence, review flag and data freshness.
2. Case detail with evidence, caveats, alternatives, and the assign → acknowledge → escalate/close workflow with audit.
3. Data/scenarios screen: replay B and C, reset, upload, rejected rows.
4. System status: feeds, roles, fallback, role toggles for the resilience demo.
5. DMA detail with a night-flow chart.
6. Landing page. It is **not scored**, so build it last and keep it small (section 7).
7. Map (optional).

---

## 2. Stack

| Item | Choice | Status |
|---|---|---|
| Framework | Next.js, App Router, TypeScript | Decided |
| Package manager / runner | Bun (`bun install`, `bun run dev`, `bun run build`, `bun run start`) | Decided |
| Styling | Tailwind CSS (comes with `create-next-app`) | Proposed |
| UI primitives | shadcn/ui (copies components into the repo; uses Radix) | Proposed |
| Server state / polling | TanStack Query | Proposed (alternative: SWR, or plain `fetch` + `setInterval`) |
| Charts | Recharts (night-flow line + baseline band) | Proposed |
| Map | MapLibre GL or react-leaflet | Optional; only if time allows |
| Fonts | `next/font/google` (built into Next.js, no extra dependency) | Proposed |

**Bun notes (NOT VERIFIED; check against current docs):**
- Create the app: `bun create next-app frontend` (TypeScript, App Router, Tailwind, ESLint).
- `bun run dev` may still run Next.js on Node.js. That's fine: Bun is used as the package manager and script runner.
- Docker: an `oven/bun` image for install and build. If `next start` misbehaves under Bun, use a Node runtime stage for running.

**Backend access:** use a Next.js rewrite from `/api/:path*` to `${BACKEND_URL}/api/:path*`. The browser only calls the same origin, so there is no CORS setup.
- `BACKEND_URL` is a server-side environment variable (`http://backend:8080` in Docker Compose).
- No secrets live in the frontend. DeepSeek is called by the backend only.

---

## 3. Routes

Route groups keep the landing page and the console separate. The console has one shared shell.

```
app/
  (marketing)/
    page.tsx                  /                 Landing page (section 7)
  (console)/
    layout.tsx                                  AppShell: sidebar, top bar, degraded banner
    queue/page.tsx            /queue            Priority queue (console home)
    cases/page.tsx            /cases            All cases, filter by status/owner
    cases/[caseId]/page.tsx   /cases/:id        Case detail + workflow + audit
    dma/[dmaId]/page.tsx      /dma/:id          DMA detail: roles, chart, reports, events, WOs
    data/page.tsx             /data             Scenario replay, upload, reset, rejected rows
    system/page.tsx           /system           Feeds, roles, fallback, policy, toggles, clock
    map/page.tsx              /map              Optional
  not-found.tsx
  error.tsx                                     Console-level error with retry
```

| Route | Main user | Must show |
|---|---|---|
| `/queue` | Coordinator | Ranked list, factors, confidence, review flag, freshness, crew suggestion, `as_of`, policy version |
| `/cases/:id` | Coordinator, crew lead | Owner, sent to, next step, status, evidence, caveats, alternatives, "human decides", explanation EN/BN, actions, audit timeline |
| `/dma/:id` | Analyst | Each role's status and score, night flow vs baseline chart (synthetic points marked), report themes, pressure events, work orders |
| `/data` | Analyst / demo driver | Replay A–E buttons, reset, multi-file upload, accepted vs rejected counts, rejects table with reasons |
| `/system` | Everyone / demo driver | Feed status per DMA with `last_live_at`, role status, fallback on/off, policy version, simulated clock, role disable toggles |

**Role switcher (no login):** coordinator / crew lead / NRW analyst, in the top bar, stored in `localStorage` (wrapped in try/catch). It changes the default landing route and which actions are shown. It is not security; the brief allows simplified roles. JWT is deliberately out of scope.

---

## 4. Components

```
components/
  shell/
    AppShell            sidebar + top bar + main; skip-to-content link
    Sidebar             Queue, Cases, Data, System, Map(optional)
    TopBar              SimClockBadge, RoleSwitcher, RunStatus (last ranking as_of)
    SimClockBadge       "Sim time 2 Dec 00:00 Dhaka" (UTC on hover)
    RoleSwitcher
    DegradedBanner      shown when /system/status says degraded; names affected DMAs
  queue/
    PriorityTable       sortable; keyboard navigable rows
    PriorityRow         rank, DMA, risk type, priority, confidence, freshness, review, crew
    RiskTypeBadge       label from lib/wording.ts, never raw enum
    ConfidenceMeter     0–1 bar + level word (high/medium/low); not colour alone
    FactorBreakdown     5 stacked segments: anomaly, hydraulic, impact, complaints, urgency
    FreshnessBadge      live / stale since hh:mm / offline since hh:mm
    ReviewRequiredTag   "Needs review" + reason tooltip
    CrewSuggestion      "CREW-N1 suggested" or reason none fits
    QueueFilters        risk type, review only, stale only
    RankFrozenNote      "Rank based on data up to 14:32"
  case/
    CaseHeader          DMA, rank, status, owner, sent to, next step (ownership requirement)
    EvidenceList        one EvidenceItem per evidence entry; source ids link to /dma
    EvidenceItem        text + value vs baseline + change % + observed time
    RoleStatusStrip     temporal / hydraulic / reports: OK, DEGRADED, UNAVAILABLE
    ScoreBreakdown      the 5 component scores with weights
    AlternativesPanel   alternatives considered + why ruled out
    CaveatsPanel        caveats + confidence reasons
    HumanDecidesPanel   what the system leaves to people
    ExplanationPanel    EN/BN tabs; "Template" or "AI wording, based on evidence fields" label
    CaseActions         Assign, Acknowledge, Escalate, Close, all state-aware
    AssignDialog        crew select, note, confirmation (see rules)
    CloseDialog         resolution code + notes
    AuditTimeline       who, from → to, when, note; Export CSV button
  dma/
    NightFlowChart      line + baseline band (median ± spread); synthetic points hollow
    LossChart           apparent loss per day; billing_batch days marked
    ReportThemes        themes with member count, channels, duplicates, needs-review
    PressureEvents
    WorkOrders
  data/
    ScenarioCard        A–E: one-line description, Replay button, last replay time
    ResetBaseline       confirm dialog (it clears scenario data)
    UploadDropzone      accepts several CSV/JSON files at once (Scenario B has two)
    IngestSummary       accepted / rejected per file
    RejectsTable        file, row, reason, raw row (truncated)
  system/
    FeedStatusTable
    RoleStatusGrid
    RoleToggle          disable/enable a role (resilience demo); confirm before disable
    FallbackIndicator
    PolicyVersion
  landing/              section 7
  ui/                   shadcn/ui primitives (button, dialog, table, tabs, tooltip, badge)
lib/
  api.ts                typed fetch wrappers for every endpoint (section 5)
  types.ts              DmaAssessment, Case, AuditEntry, SystemStatus, IngestResult …
  queries.ts            query keys + polling intervals
  time.ts               UTC → Dhaka (UTC+6) display, relative "4 h ago" from sim clock
  wording.ts            enum → label maps + banned-word check
```

---

## 5. Data contracts

Types mirror the backend JSON. `DmaAssessment` is defined in the intelligence spec, section 9; copy it into `lib/types.ts`.

| UI need | Endpoint | Refresh |
|---|---|---|
| Queue | `GET /api/v1/priorities` | poll every 10 s + after any ingest or case action |
| DMA detail | `GET /api/v1/dmas/{id}` | on open + after ingest |
| Cases | `GET /api/v1/cases`, `POST /api/v1/cases/{id}/transition` | after action |
| Explanation | `GET /api/v1/cases/{id}/explanation` | on open; never blocks the page |
| Audit export | `GET /api/v1/cases/audit/export` | on click (download) |
| Replay scenarios | `GET /api/v1/ingest/scenarios` | on page open; definitions and affected DMAs come from the backend |
| Scenario replay | `POST /api/v1/ingest/scenario/{id}` | then invalidate everything |
| Reset | `POST /api/v1/ingest/reset` | then invalidate everything |
| Upload | `POST /api/v1/ingest/upload` (multipart, many files) | then invalidate everything |
| Rejects | `GET /api/v1/ingest/rejects` | after ingest |
| System | `GET /api/v1/system/status` | poll every 10 s |
| Role toggle | `POST /api/v1/admin/roles/{role}/disable` (and enable) | then invalidate status + queue |

Endpoint names follow the architecture doc. Confirm them with the backend engineer before wiring.

---

## 6. UI rules (these carry marks)

**Safe behaviour**
- The UI never auto-assigns. Every assignment is a person clicking through `AssignDialog`.
- When `review_required` is true, the button reads **"Assign for verification"**. The dialog shows the caveats and needs an "I've read the evidence and caveats" checkbox before confirming.
- Never show high confidence styling on stale or offline data. Show the confidence the backend sends, plus the freshness badge and `rank_basis_as_of`.
- Wording comes only from `lib/wording.ts`: "Suspected leak", "Reports need verification", "Likely data artifact", "Unusual pattern", "Pressure issue", "Demand surge", "Normal". A unit test fails the build if any UI string contains: theft, illegal, fraud, confirmed leak, culprit.
- `illegal_connection_review` work orders are labelled "Connection review (category only)".

**Transparency**
- Every queue row shows why it ranks where it does (`FactorBreakdown`), not just a colour.
- Every number in `ExplanationPanel` must appear in `EvidenceList` on the same page.
- AI-reworded text carries a visible label; template text is labelled "Template".
- Synthetic history points are visually distinct in charts, with a legend entry "generated baseline".

**Time**
- The API sends UTC. Display in Dhaka time (UTC+6) with the date. Show UTC on hover.
- "Now" is always the simulated clock from `/system/status`, never the browser clock.

**States**
- Every data view has loading (skeleton), empty ("No areas need attention. Replay a scenario from Data to test the queue."), and error ("Couldn't reach the backend. Retrying every 10 s. Last good ranking: 00:00.") states.
- If the queue request fails, keep showing the last good data with a "stale view" notice, so the UI degrades to read-only instead of going blank.

**Accessibility and quality**
- Status is never conveyed by colour alone: always a word or icon too.
- Visible keyboard focus everywhere; table rows reachable by keyboard; dialogs trap focus.
- `lang="bn"` on Bangla text blocks; Bangla font loaded (section 7).
- Respect `prefers-reduced-motion`.
- Layout works at 1280×720 (projector) first, then down to tablet width. Mobile is not a target for the console.

---

## 7. Landing page (`/`)

Not scored. Build it last, timebox to about 45 minutes, and skip it if behind.
Its job: in 20 seconds, tell a judge what the platform decides and why it can be trusted, then send them into the console.

**Audience:** judges and visiting engineers, on a projector or laptop.
**Subject:** a Dhaka water utility's night control room, choosing where its one available crew goes.

### Design tokens

Light theme on purpose: it projects better than a dark UI. The console uses the same tokens.

| Name | Hex | Use |
|---|---|---|
| Limewash | `#EEF1EC` | page background (cool grey-green, not cream) |
| Cast iron | `#26343B` | primary text, headings |
| Main line | `#1E6F86` | primary actions, links, live water line |
| Monsoon | `#5C6F78` | secondary text, axes, borders |
| Suspected loss | `#B8691A` | suspected-leak marks, the rising line segment |
| Needs review | `#A23B3B` | review_required, offline |
| Holding | `#3F7D4E` | live feed, normal |

Check every text/background pair for WCAG AA contrast before finalising (NOT VERIFIED for these exact values).

**Type**
- **Atkinson Hyperlegible Next** for all Latin text: headings and UI. It was designed for legibility, which suits a night-shift control room. Fall back to Atkinson Hyperlegible if "Next" isn't on Google Fonts (NOT VERIFIED).
- **Noto Sans Bengali** for all Bangla text.
- Tabular figures for every number (`font-variant-numeric: tabular-nums`).
- Scale: 14 / 16 / 20 / 28 / 44 / 64. Body 16 with line-height 1.55; line length under 75 characters.
- No monospace for data labels. No all-caps labels.

### Layout (left-aligned throughout)

```
+--------------------------------------------------------------------+
| [logo]                                   Open control room         |
|                                                                    |
| One night crew. Eight areas.           +------------------------+ |
| Send it where the evidence is.         | Tonight's queue (live) | |
|                                        | 1 GUL-014 Suspected    | |
| The platform reads night flow,         |   leak · medium conf.  | |
| pressure, work orders and citizen      | 2 MDP-007 Suspected    | |
| reports, and ranks areas with the      |   leak                 | |
| evidence and doubt shown.              | 3 DHN-003 Reports need | |
|                                        |   verification         | |
| [Open control room] [Replay scenario B]+------------------------+ |
|                                                                    |
|  ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~/^^^^^^^  night flow rising  |
|  ======= 28-day normal band =========            out of its band   |
+--------------------------------------------------------------------+
| How a ranking is made (a real sequence, so numbered steps fit)     |
|  1 Ingest   2 Four checks   3 Fusion weighs them   4 People decide |
+--------------------------------------------------------------------+
| What it will not do                                                |
|  It never sends a crew on its own. It never calls anything theft.  |
|  It lowers its confidence when a sensor goes quiet.                |
+--------------------------------------------------------------------+
| System now: 3 feeds (1 stale, 1 offline) · 3 checks running · v1   |
+--------------------------------------------------------------------+
```

**The one memorable element:** a full-width night-flow line under the hero. It shows GUL-014's real points: a flat 28-day band, then the climb to 21.5 kL/h. The rising segment is in Suspected loss amber, labelled "+17% above its normal". It draws once on page load (about 1.2 s), and appears static under reduced motion. Nothing else on the page animates.
- Data comes from `GET /api/v1/dmas/DMA-GUL-014`.
- Fallback when the backend is down: a static JSON snapshot bundled in the repo.

**Hero queue card:** the top 3 from `GET /api/v1/priorities`, using the console's own `PriorityRow` in a compact variant. This proves the landing page is the real product, not a mock-up. If the backend is unreachable, show "Console offline. Start the stack with docker compose up."

**Copy rules:** plain verbs, sentence case, specific nouns from the data (crew, night flow, area). The buttons say exactly what happens: "Open control room" and "Replay scenario B". No arrows in button text, no all-caps eyebrows above headings, no single highlighted word in the headline.

**Avoid (generic tells):** identical rounded feature cards with soft shadows, gradient washes, a big-number-plus-tiny-label stat row, fade-up animation on every section, dark background with one neon accent.

The status strip at the bottom uses " · " separators once because it's a real compact status line. Don't reuse that pattern elsewhere.

---

## 8. Folder layout and scripts

```
frontend/
  app/            routes (section 3)
  components/     section 4
  lib/            section 4
  public/         logo, static GUL-014 snapshot JSON for landing fallback
  tests/          wording ban test, time conversion test, component tests (optional)
  next.config.ts  rewrites /api → BACKEND_URL
  .env.example    BACKEND_URL=http://localhost:8080
  Dockerfile
  package.json    scripts: dev, build, start, lint, test
```

---

## 9. Build order for the coding agent

Each stage ends with `bun run build` passing and the page working against the real backend, or mock JSON until the backend is ready.

1. **Scaffold:** `create-next-app` with Bun, rewrites, `lib/types.ts`, `lib/api.ts`, `lib/time.ts`, `lib/wording.ts` + wording ban test, AppShell with sidebar, top bar and sim clock. Mock JSON fixtures copied from the intelligence spec, section 9.
2. **`/queue`:** PriorityTable with all badges, FactorBreakdown, polling, empty/error states.
3. **`/cases/:id`:** CaseHeader (ownership), evidence, caveats, alternatives, human-decides, actions + dialogs, audit timeline + CSV export.
4. **`/data`:** scenario cards, reset, multi-file upload, rejects table. Rehearse B and C here.
5. **`/system`:** feeds, roles, fallback, role toggles, DegradedBanner wiring.
6. **`/dma/:id`:** charts (synthetic points marked), report themes, events, WOs. ExplanationPanel EN/BN.
7. **Dockerfile** + service in `docker-compose.yml`; test a clean build.
8. **Landing page** (section 7), only if stages 1–7 are done.
9. **Map**, optional.

**Rules for the agent**
- Never stage, commit or push. Suggest a commit message at the end of each stage.
- Add no dependency beyond the **Decided** items without asking. **Proposed** items need a yes first.
- Use no colours or fonts outside section 7's tokens.
- Write no UI text outside `lib/wording.ts` for status and risk labels.
- Never compute rankings or confidence in the frontend: display what the backend sends.

---

## 10. Open decisions

- [ ] Approve or replace the Proposed stack items (Tailwind, shadcn/ui, TanStack Query, Recharts)
- [ ] Build the landing page at all, given it isn't scored
- [ ] Map: include or skip
- [ ] Confirm endpoint names with the backend engineer
- [ ] Polling (10 s) vs server-sent events for queue refresh
