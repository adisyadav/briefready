# BriefReady — Shared Engineering Rules

> **Temporary coordination document.** This file records shared team agreements during active development and will be removed through an approved cleanup PR once development is complete. Permanent technical documentation, tests, and application source remain.

## 1. Module Ownership

- **Aditya (`src/lib/engine/`, `src/lib/storage/`, `tests/engine/`, `tests/storage/`)**: Deterministic engine, validated storage, engine/storage testing, and system architecture.
- **Ashutosh (`src/app/api/`, `src/lib/ai/`, `src/lib/server/`, `tests/ai/`, `tests/api/`)**: AI integration, server infrastructure, API routes, AI/API testing, and deployment.
- **Khyati (`src/app/` except `api/`, `src/features/`, `tests/frontend/`)**: Functional frontend, application workflows, and state integration.
- **Sukrit (`src/components/ui/`, `src/styles/`)**: UI components, styling, visual design, and responsiveness.
- **Shared (`src/lib/contracts/`, `tests/fixtures/`, `package.json`, `package-lock.json`, root configuration)**: Require team coordination before modification.

## 2. Git Workflow

- Develop on individual branches; never develop directly on `main`.
- Obtain developer approval before committing, pushing, or creating pull requests.
- Use only explicitly approved wording for commit messages, PR titles, and PR descriptions.
- Obtain appropriate team review before merging into `main`.
- Never overwrite another developer's implementation while resolving conflicts.
- Do not perform unauthorized destructive Git operations (force-push, hard reset, rebase, or branch deletion).

## 3. Synchronization Protocol

Whenever beginning a new task or synchronizing with `main`:

1. Read the latest `docs/rules.md` and `docs/contracts.md`.
2. Inspect relevant changes to shared contracts and public interfaces.
3. If `package.json` or `package-lock.json` changed, run `npm ci` before continuing.
4. Do not independently modify shared contracts or dependencies.
5. Report integration conflicts and coordinate before resolving them.

## 4. Agent Coordination

- Coding agents must read the current repository documentation before implementation.
- Executable contracts in `src/lib/contracts/` are authoritative.
- When substantive architectural changes occur, update guiding conversations with the latest documentation.
- Personal `AGENTS.md` files and local agent configurations remain local-only and untracked.
- Agents must not invent new responsibilities, contracts, or architectural decisions.

## 5. Engineering Standards

- Preserve module ownership boundaries.
- Validate all untrusted AI outputs, API payloads, and imported data.
- Preserve verbatim evidence, provenance, revision history, and human oversight.
- Evidence recovery belongs to the engine only (`src/lib/engine/evidence.ts`, `verifyEvidenceWithRecovery`). `src/lib/ai/` does not rewrite or normalize quotes in code; when one or more candidate quotes fail `verifyEvidenceWithRecovery`, `src/lib/ai/repair.ts` may perform **at most one** bounded, deadline-limited repair call that asks the model for unbroken verbatim quotes only (excluding `decisionResolutions`, enforcing `isRepairQuoteSemanticallySafe` against contradictory polarity, mismatched numbers/dates/entities, tentative evidence for confirmed candidates, and omitted material restrictions/qualifiers, and falling back to the original draft on error/timeout).
- Write meaningful automated tests covering intended behavior and failure paths.
- Avoid unnecessary dependencies, speculative optimization, and unrelated refactoring.
- Report genuine defects, limitations, and failed checks honestly.
- Never expose API credentials or confidential client content.

## 6. Change Coordination

- Coordinate shared architectural, contractual, dependency, and ownership changes with the team before implementation.
- Update `docs/rules.md` when shared engineering agreements change.
- Update `docs/contracts.md` when approved technical contracts change.
- **Explicit Authorization Contract (E12.1–E12.1E)**: Additive `schemaVersion: 1` extensions (`Source.sequence`, `AuthorizationBinding`, `ReviewFlag.kind`, `ScopeClearance`) are active in `src/lib/contracts/`. Applying any `pendingChange` acceptance requires an explicit `mode: "builder-verified"` binding (via `authorizeProposalPendingChanges`, `buildBuilderAuthorizationBinding`, or `applyAuthorizedBatch`). Coordinate frontend and AI/API updates before merging into `main` so deferred-change confirmation flows remain unbroken.
- **Scope-Relevance & E17/E19 Integration Helpers (E17.1–E19.2)**:
  - Frontend callers **must** pass `state.items` to `getOpenQuoteBlockers(state.decisions, state.items)` (not single-argument `getOpenQuoteBlockers(state.decisions)`) so open `quote-blocking` decisions linked exclusively to `superseded` items cannot falsely block readiness.
  - `compiler.ts` renders material `item.description` values (`title: description`) across agreed and non-agreed sections; checklist completion tracking continues to key off canonical `itemId`.
  - `inferProjectDomain` ignores clearly negated English and bounded Hinglish phrases; `getComposableCapabilityTemplates` adds negation-aware composable templates for copywriting, analytics/BI, and e-commerce without changing the `ProjectDomain` contract. `gaps.ts` suppresses `website.auth_roles` when single-user login is confirmed and team roles are excluded, suppresses covered capability templates (`copy.audience`, `analytics.refresh_cadence`, `analytics.access_control`, `ecommerce.tax_shipping`) when established in active confirmed items, and inspects linked evidence quotes for approximate/flexible budget qualifiers.
  - `src/lib/ai/prompts.ts` includes authoritative non-empty item `description` values in `replyPrompt`, requires shortest single-clause quotes, and preserves Phase 2/material details. `src/lib/ai/repair.ts` logs credential-free, source-text-free `[briefready:ai-repair]` audit summaries (`RepairAuditRecord`) only when invalid quotes trigger the repair path.
  - `preserveNumericBudgetQualifier` applies only to actual project budget constraints (`PROJECT_BUDGET_RE`, excluding non-budget monetary items like deposits, transaction fees, subscriptions, and unit costs unless `budget` is explicitly present) and guards bare `"about"` against non-numeric phrases like `"thinking about"`. Partial non-withdrawal `itemUpdates` with an empty `description` preserve existing non-empty material descriptions.
  - `reconcileDecisionLifecycle` (called in `commitTransaction`) resolves open `general.deadline` template decisions once an active confirmed deadline item establishes a concrete numeric or spelled-out duration with no active conflict, and downgrades open `quote-blocking` decisions to `"detail"` when all linked items are `tentative` with verified client deferral evidence. AI-originated decisions and authorization holds are never auto-resolved.
- **Dependency-Aware Authorization Partitioning (E19.3)**:
  - `applyProposal` remains a strictly atomic single-transaction primitive.
  - Use `partitionProposalByAuthorization`, `rebindHeldProposal`, and the shared orchestration helper `applyIndependentChangesWithHold` (`src/lib/engine/partition.ts`) when a proposal mixes independent changes with unverified `pendingChange` acceptances.
  - `validateProposal` allows an already-ingested `prop.source.id` **only** when byte-for-byte identical (`kind`, `text`, `createdAt`, `sequence`), and `applyProposal` avoids duplicating canonical source records or review flag IDs across the two transactions.
  - Held proposals persist across reload/navigation in `localStorage` (`briefready:held-proposals:v1`) via `loadHeldProposals` / `saveHeldProposalForProject` in `src/features/workspace/persistence.ts` without modifying `ProjectState` (`schemaVersion: 1`). Writes merge per project and refuse to overwrite a newer `baseVersion` from another tab. Stale proposals whose `baseVersion !== project.version` are never silently applied. Because held proposals live outside `ProjectState`, JSON export/import carries committed project state only — not unapplied held proposals.
- **Temporary Compiler-to-Selector Text Dependency**: `src/features/workspace/selectors.ts` (`conditionalScopeEntries`) currently parses the exact heading `"Requirements with conditions (awaiting confirmation)"` and trailing item marker `" [condition to confirm]"` emitted by `src/lib/engine/compiler.ts` (lines 399–400). Do **not** rename either string in `compiler.ts` without updating `selectors.ts` and `tests/engine/e10-adversarial.test.ts` together in a coordinated change (or migrating the selector to read structured state).

## 7. Final Cleanup

- Remove `docs/rules.md` through an approved cleanup PR after development completes.
- Retain permanent documentation (such as `README.md` and `docs/contracts.md`), tests, and application source.
