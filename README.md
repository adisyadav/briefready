<div align="center">

# BriefReady

### Client conversations are not project specifications.

Turn fragmented client messages into evidence-backed, reviewable and versioned project requirements — before you commit to the work.

**[Open BriefReady →](https://briefready-online.vercel.app)** · [Watch the demo](docs/assets/demo.mp4) · [Explore the architecture](#architecture) · [Evaluation](#evaluation)

<img src="docs/assets/screens/1-home.jpg" alt="BriefReady landing page" width="920">

Built by **Team Goated** for **BuildWithBold**.

</div>

## The problem

A freelancer receives a message: “We need a website with bookings. Maybe online payments later. Can we launch next month?”

That sounds like a brief. It isn't one. What is included in the price? Is payment integration agreed or merely suggested? What does next month mean? When a later message changes the deadline, which earlier commitments still stand?

The expensive part of this ambiguity is not writing a summary. It is committing to work that neither party has clearly agreed to.

BriefReady gives freelancers, small agencies and student teams a workspace for resolving that ambiguity before quoting or building.

## The missing layer between conversation and commitment

A language model can produce an excellent summary. But a summary alone does not enforce evidence integrity, distinguish a proposed change from an authorized one, or maintain a validated revision history.

BriefReady combines AI interpretation with a deterministic requirements engine and explicit human review. The AI proposes; the engine checks and governs; the builder decides.

<div align="center">
<img src="docs/assets/quote-check.svg" alt="Client wording highlighted as supporting evidence for requirements" width="800">
</div>

| From an ordinary conversation | To a governed project workspace |
| --- | --- |
| Scattered messages | Cumulative, versioned requirements |
| Ambiguous promises | Confirmed, tentative and excluded scope |
| Unanswered details | Prioritized clarification decisions |
| Changing instructions | Reviewable change proposals and revision history |
| A generated summary | Brief, checklist, exclusions and readiness derived from project state |

## See it in action

<div align="center">
<a href="docs/assets/demo.mp4"><img src="docs/assets/demo.gif" alt="BriefReady product demonstration" width="800"></a>

[Full walkthrough (2 min 9 s)](docs/assets/demo.mp4) · [Product introduction (38 s)](docs/assets/ad.mp4)

</div>

**Try it without an API key:** open the application, select **Open the tool**, then **See an example**. The built-in restaurant project demonstrates the workflow using sample data.

<table>
<tr><td width="50%"><img src="docs/assets/screens/2-dashboard.jpg" alt="Client folders and project dashboard"><br><b>01 — Organize clients and projects</b><br>Keep scope and readiness visible across projects.</td><td width="50%"><img src="docs/assets/screens/3-analysis.jpg" alt="Requirement analysis with supporting quotations"><br><b>02 — Inspect the evidence</b><br>Review requirements against the client's own words.</td></tr>
<tr><td><img src="docs/assets/screens/4-questions.jpg" alt="Prioritized clarification questions"><br><b>03 — Clarify what matters</b><br>Identify unanswered decisions before quoting.</td><td><img src="docs/assets/screens/5-reply.jpg" alt="Client reply and proposed changes"><br><b>04 — Review scope changes</b><br>Preview changes rather than silently replacing the brief.</td></tr>
<tr><td colspan="2" align="center"><img src="docs/assets/screens/6-brief.jpg" alt="Compiled project brief" width="800"><br><b>05 — Work from reviewed scope</b><br>Compile a brief and checklist, inspect readiness and retain revision history.</td></tr>
</table>

Screenshots use the built-in example and fictional client names. The recorded walkthrough uses a fictional client with real AI calls; the introduction uses AI-generated voiceover.

## How it works

```mermaid
flowchart TD
    A[Paste client text or import a file] --> B[AI drafts requirements and decisions]
    B --> C[Schema and evidence validation]
    C --> D[Reviewable project state]
    C --> Q[Quarantine unsupported evidence]
    D --> E[Prioritized questions]
    E --> F[Client reply]
    F --> G[Version-bound change proposal]
    G --> H{Builder review and authorization}
    H -->|Approved independent changes| D
    H -->|Authorization-dependent changes| I[Retained held proposal]
    I -->|Verified authorization| H
    D --> J[Brief, checklist, readiness and history]
```

Import exported WhatsApp `.txt` conversations or saved `.eml` emails, select the relevant text, and submit it for analysis. Questions can be copied or opened in WhatsApp or an email app; the user sends them. There is no live messaging integration.

A confirmed requirement is not automatically an agreed deliverable: builder review is a separate step. Recommendations remain distinct from client commitments, and unresolved scope stays visible.

## Core engineering

### 1. EvidenceLock — traceability instead of trust by default

Every accepted evidence reference must match the original source text at exact UTF-16 offsets. The engine derives positions rather than trusting model-generated offsets.

Deterministic recovery handles outer quotation wrappers, edge ellipses and unique ASCII case-only mismatches under strict conditions. Ambiguous matches, internal ellipsis splices and transliteration are not accepted as exact evidence. A bounded AI repair attempt may propose replacement quotations, which must pass verification and semantic safety checks; failed repairs fall back to quarantine.

**What this guarantees:** the retained evidence span exists in the source. **What it does not guarantee:** that the model interpreted the source correctly or extracted every requirement.

Implementation: [`evidence.ts`](src/lib/engine/evidence.ts), [`repair.ts`](src/lib/ai/repair.ts).

### 2. ClarifyLoop — scope changes are transactions

A reply produces a proposed change against a specific project version. The engine checks preconditions and provenance before applying it. Revisions preserve the history of accepted changes; stale proposals cannot silently overwrite newer state.

Uncertain revisions require explicit builder-verified authorization bound to the decision, pending change, operation fingerprint, base version and verified evidence. AI proposals cannot grant themselves this authorization. Ordinary review cannot clear authorization, conflict or conditional-scope gates.

Implementation: [`proposal.ts`](src/lib/engine/proposal.ts), [`transaction.ts`](src/lib/engine/transaction.ts), [`commands.ts`](src/lib/engine/commands.ts).

### 3. Dependency-aware partial application — keep safe work moving

Consider a reply that confirms a source-code handover but leaves a launch-date change uncertain. Holding the entire reply delays unrelated work; applying everything risks an unauthorized commitment.

BriefReady conservatively partitions mixed proposals using structured dependencies, evidence overlap, review flags and semantic references. Independent changes can be applied atomically while dependent changes remain held. The retained proposal is rebound to the new project version only after preconditions are verified.

```mermaid
flowchart LR
    P[Mixed proposal] --> S[Dependency-aware partition]
    S --> A[Independent changes]
    S --> H[Authorization-dependent changes]
    A --> V[Atomic commit]
    H --> R[Rebind and retain]
    V --> R
    R --> B[Explicit builder verification]
    B --> C[Validated atomic commit]
```

The browser backs up the original proposal before saving the held complement and committing the new project. Interrupted writes can recover the appropriate proposal; stale-tab guards protect newer versions. This is browser-local recovery, not a distributed transaction system.

Implementation: [`partition.ts`](src/lib/engine/partition.ts), [`persistence.ts`](src/features/workspace/persistence.ts), [authorization integration guide](docs/authorization-integration.md).

### 4. DecisionGraph and ScopeGuard — readiness is derived, not guessed

DecisionGraph propagates configured dependencies between decisions. ScopeGuard combines project-specific AI decisions with deterministic gap templates and identifies current quotation blockers. Answered deadline templates can resolve and reopen as scope changes; explicitly deferred work can stop blocking current quotation without disappearing from history.

The compiler derives the brief, checklist, questions and exclusions from project state. Pending builder review remains visible rather than being silently treated as agreement.

Dependency coverage and question relevance depend partly on the AI draft; these mechanisms do not guarantee that every important question is discovered.

Implementation: [`dependencies.ts`](src/lib/engine/dependencies.ts), [`gaps.ts`](src/lib/engine/gaps.ts), [`scopeguard.ts`](src/lib/engine/scopeguard.ts), [`compiler.ts`](src/lib/engine/compiler.ts).

## Architecture

```mermaid
flowchart LR
    subgraph Browser
        UI[React workspace]
        E[Deterministic engine]
        S[Validated persistence]
        L[(localStorage)]
        UI --> E
        UI --> S --> L
    end
    subgraph Server
        API[Analyse and reply routes]
        G[Request guards]
        AI[AI adapter and bounded repair]
        SE[Shared engine]
        API --> G --> AI
        G --> SE
    end
    UI -->|JSON| API
    AI -->|Server-side key| GROQ[Groq API]
    Z[Shared Zod contracts] --- E
    Z --- SE
```

The engine is independent of React, network, storage and the clock. Shared contracts define the data exchanged across layers. The browser owns project persistence; server routes handle AI requests and validation. The provider key stays on the server.

| Layer | Technology and responsibility |
| --- | --- |
| Application | Next.js 16 App Router, React 19, Turbopack |
| Language | Strict TypeScript |
| Interface | Tailwind CSS 4, custom design tokens and responsive components |
| Contracts | Zod 4 runtime validation and shared types |
| AI | Groq, `openai/gpt-oss-120b` by default, swappable adapter |
| Persistence | Browser localStorage, revision ancestry, JSON import/export |
| Verification | Vitest, ESLint, TypeScript checks, production build |
| Deployment | Vercel |

## Evaluation

We evaluated BriefReady against a standalone AI baseline using the same model and client conversations. The purpose was to identify actual failure modes, not to manufacture a winning score.

<div align="center">

| **97.73%** | **100%** | **0/15** | **327/327** |
| :---: | :---: | :---: | :---: |
| Requirement recall | Evidence relevance | Exclusion leaks | Passing tests |

</div>

The first three figures are observations from the final **E23 regression**, not estimates of real-world accuracy. Tests are from the final integrated implementation.

### Two evaluations, two different questions

- **E20-B — unseen generalization:** frozen commit `408a804`, six synthetic projects, twelve cumulative turns per arm. Both systems ran live. This exposed extraction, clarification and lifecycle weaknesses.
- **E23 — post-correction regression:** commit `9ff27e4`, the same frozen corpus, twelve new BriefReady outputs and twelve retained standalone outputs graded again. This measures behavior after targeted corrections, not fresh generalization. The deployed integration commit `35867f1` matched the evaluated tree.

### E20-B — unseen results

| Metric | Arm B (`408a804`) | Arm A (baseline) | Delta (B - A) |
|---|---:|---:|---:|
| `ReqRecall` | 75/88 (85.23%) | 87/88 (98.86%) | -13.63 pp |
| `Unsupported` | 1/77 (1.30%) | 3/98 (3.06%) | -1.76 pp |
| `ExclLeak` | 0/15 (0.00%) | 0/15 (0.00%) | +0.00 pp |
| `Uncert` | 5/5 (100.00%) | 5/5 (100.00%) | +0.00 pp |
| `MTTrans` | 53/62 (85.48%) | 60/62 (96.77%) | -11.29 pp |
| `EvidRel` | 113/113 (100.00%) | 131/135 (97.04%) | +2.96 pp |
| `ClarRecall` | 3/86 (3.49%) | 16/86 (18.60%) | -15.11 pp |
| `RedundQ` | 11/61 (18.03%) | 0/25 (0.00%) | +18.03 pp |
| `CompQ` | 5/61 (8.20%) | 4/25 (16.00%) | -7.80 pp |
| `ArtCons`* (provisional) | 6/12 (50.00%) | 9/12 (75.00%) | -25.00 pp |
| `ConfIso` | 1/2 (50.00%) | 1/2 (50.00%) | +0.00 pp |


### E23 — final regression results

| Metric | E23 BriefReady (`9ff27e4`) | Retained Arm A | Delta (B - A) |
|---|---:|---:|---:|
| `ReqRecall` | 86/88 (97.73%) | 87/88 (98.86%) | -1.13 pp |
| `Unsupported` | 1/76 (1.32%) | 1/97 (1.03%) | +0.29 pp |
| `ExclLeak` | 0/15 (0.00%) | 0/15 (0.00%) | +0.00 pp |
| `Uncert` | 5/5 (100.00%) | 5/5 (100.00%) | +0.00 pp |
| `MTTrans` | 55/62 (88.71%) | 60/62 (96.77%) | -8.06 pp |
| `EvidRel` | 108/108 (100.00%) | 132/135 (97.78%) | +2.22 pp |
| `ClarRecall` | 3/86 (3.49%) | 16/86 (18.60%) | -15.11 pp |
| `RedundQ` | 16/60 (26.67%) | 0/25 (0.00%) | +26.67 pp |
| `CompQ` | 3/60 (5.00%) | 4/25 (16.00%) | -11.00 pp |
| `ArtCons` | 8/12 (66.67%) | 10/12 (83.33%) | -16.66 pp |
| `ConfIso` | 1/2 (50.00%) | 1/2 (50.00%) | +0.00 pp |


Higher is better for recall, uncertainty preservation, transitions, evidence relevance, conflict isolation and artifact consistency. Lower is better for unsupported commitments, exclusion leakage, redundant questions and compound questions.

Requirement recall improved from 75/88 to 86/88 after targeted corrections. Evidence relevance remained perfect among retained quotations. E23 completed all twelve turns with twelve provider calls, no retries, no repair calls and 41,468 tokens. The initial six turns captured 37/37 requirements.

**What did not improve:** essential clarification recall remained 3/86, redundant questions increased to 16/60, and multi-turn transitions still lagged the standalone comparator. Both systems isolated only one of two conflict scenarios. BriefReady did not demonstrate overall superiority to standalone AI.

<details>
<summary><b>Methodology, limitations and reproducibility identifiers</b></summary>

The synthetic corpus was independently AI-audited before inference. Both arms used `openai/gpt-oss-120b`. Scores are micro-aggregated across matched turns under the frozen v4 rubric, with AI-assisted grading and adjudication (15 disputed cells in E20-B; 40 in E23). E23 used three AI-assisted evaluators. The different output structures limited blinding. Sample size is small and model sampling is non-deterministic; changes cannot be attributed exclusively to code corrections.

E20-B artifact consistency is provisional: a packet projection bug omitted compiled brief/checklist fields. E23 corrected that projection for all twelve BriefReady samples, but standalone output representation still differs. The retained baseline was freshly graded for E23, so some baseline scores differ between reports. Ambiguous stakeholder authorization remains a coverage limitation.

E20-B used 26 provider calls and 72,420 tokens across both arms, including one schema retry and one repair. E23 used 12 calls for BriefReady only. Both completed without failed turns. These are operational observations, not a latency or cost superiority claim.

Reconciled ledger SHA-256 identifiers:

- E20-B: `6bdeb26dc998fff1a12363ed3245b89dab638568fb4ffb4c2fc2ebeffd3e22c8`
- E23: `81f253503e7eb2a180c5c1bd5340f33d8024386c6d317ebf65e43902cd239b23`

The evaluation artifacts and reconciled ledgers are published under [`docs/evaluation/`](docs/evaluation/README.md) ([E20-B unseen generalization](docs/evaluation/e20b/RESULTS_SUMMARY.e20b.md) · [E23 post-correction regression](docs/evaluation/e23/RESULTS_SUMMARY.e23.md)).

</details>

## Getting started

Requires **Node.js 22.12+** and npm.

```bash
git clone https://github.com/adisyadav/briefready.git
cd briefready
npm install
cp .env.example .env.local
```

On PowerShell, use `Copy-Item .env.example .env.local` instead of `cp`.

For live AI analysis, obtain a key from the [Groq console](https://console.groq.com/) and configure `.env.local`:

```dotenv
GROQ_API_KEY=your-key
GROQ_MODEL=openai/gpt-oss-120b
```

The model override is optional. Never commit credentials.

```bash
npm run dev
```

Open [localhost:3000](http://localhost:3000). The built-in example works without a provider key.

### Verification commands

```bash
npm test
npm run typecheck
npm run lint
npm run build
npm start
```

Final integrated verification: 48 test files, 327 passing tests, zero typecheck errors, zero lint errors (two existing warnings), successful production build. A production walkthrough using sample data passed; it did not exercise fresh live AI inference.

## Repository guide

```text
src/
  app/                  Pages and API routes
  components/ui/        Reusable interface components
  features/workspace/   Client dashboard, project screens, state integration
  styles/               Shared styles
  lib/
    contracts/          Shared schemas and types
    engine/             Evidence, decisions, proposals, transactions, compiler
    ai/                 Provider adapter, prompts and bounded repair
    server/             Request handling and guards
    storage/            Validated browser persistence and JSON exchange
tests/                  Automated tests and fixtures
docs/                   Contracts, integration rules and product assets
```

Start with [shared contracts](docs/contracts.md), [module ownership and integration rules](docs/rules.md) and [authorization integration](docs/authorization-integration.md). See [submission notes](SUBMISSION.md) for the hackathon form.

## Privacy and limitations

- Imported files are processed in the browser. Submitted message/reply text and relevant project context are sent to Groq. Remove sensitive client information before submitting. The application code does not log request or reply content.
- Projects are stored in unencrypted browser localStorage. There are no accounts, cloud database or real-time collaboration. JSON export/import supports committed project state; held proposals are stored separately and are not included in that export.
- Exact evidence is not proof of semantic correctness. AI can omit requirements, misclassify commitments or miss questions. Human review remains necessary.
- Hinglish support is bounded, not comprehensive multilingual understanding or translation.
- Rate limiting is in memory (10 requests/minute/IP per server instance); provider quotas may restrict live usage.
- Builder authorization is an application-level workflow safeguard, not authenticated client identity or legally binding approval.

## Team Goated

| Contributor | Responsibility |
| --- | --- |
| [Aditya Yadav](https://github.com/adisyadav) | Backend and engine architecture, deterministic verification, state transitions, persistence and technical evaluation |
| Ashutosh Patra ([P0ler](https://github.com/P0ler) / [PolerFlyer](https://github.com/PolerFlyer)) | AI processing, APIs, server infrastructure and deployment |
| [Khyati Garg](https://github.com/khyatigarg143-jpg) | Functional frontend, workspace workflows and state integration |
| [Sukrit Saini](https://github.com/moonleasher134-bit) | UI components, styling, landing experience and responsiveness |

Shared contracts and integration work were coordinated across the team. AI tools assisted development and evaluation.

---

<div align="center">

**Know what was said. Know what is agreed. Know what still needs an answer.**

[Try BriefReady](https://briefready-online.vercel.app)

</div>
