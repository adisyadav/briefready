# BriefReady Shared Contracts

Executable Zod schemas, inferred TypeScript types, API contracts, and deterministic engine interfaces live in `src/lib/contracts/` and are re-exported from `@/lib/contracts`.

## 1. Public Contract Exports

- `src/lib/contracts/project.ts`: `ProjectStateSchema`, `SourceSchema`, `EvidenceSchema`, `ItemSchema`, `DecisionSchema`, `DependencySchema`, `RecommendationSchema`, `ReviewFlagSchema`, `RevisionSchema`, `StateChangeSchema`, and inferred types.
- `src/lib/contracts/extraction.ts`: `ExtractionDraftSchema`, candidate schemas (`ExtractionItemCandidateSchema`, `ExtractionDecisionCandidateSchema`, `ExtractionDependencyCandidateSchema`, `ExtractionRecommendationCandidateSchema`), and inferred types.
- `src/lib/contracts/changes.ts`: `ChangeProposalSchema`, `ReplyDraftSchema`, re-exported `StateChangeSchema`, and inferred types.
- `src/lib/contracts/api.ts`: `AnalyseRequestSchema`, `AnalyseResponseSchema`, `ReplyRequestSchema`, `ReplyResponseSchema`, `ApiErrorCodeSchema`, `ApiErrorResponseSchema`, and inferred types.
- `src/lib/contracts/artifacts.ts`: `ProjectArtifactsSchema` and inferred types.
- `src/lib/contracts/engine.ts`: `DeterministicEngine` interface, `EngineResult<T>`, `EngineError`, `EngineErrorCode`, and input/output interfaces.
- `src/lib/contracts/index.ts`: Barrel export for all contracts.

## 2. Module Ownership & Integration Boundaries

- `src/lib/contracts/` & `tests/fixtures/`: Shared contracts (coordinated across team).
- `src/lib/engine/` & `src/lib/storage/`: Aditya (deterministic verification, state transitions, dependency propagation, artifact compilation, storage).
- `src/app/api/`, `src/lib/ai/`, `src/lib/server/`: Ashutosh (AI semantic extraction, API route handlers, server orchestration).
- `src/app/` (except `api/`) & `src/features/`: Khyati (frontend application and workflows).
- `src/components/ui/` & `src/styles/`: Sukrit (UI components and styling).

Contracts are environment-independent: no React, Next.js, browser APIs, environment variables, or AI provider SDKs.

## 3. AI Draft vs. Authoritative State vs. Change Proposal

- **`ExtractionDraft` / `ReplyDraft` (untrusted AI output)**: Uses temporary `tempId` references and verbatim `evidenceQuotes`. Cannot assign canonical IDs, UTF-16 offsets, project versions, revision history, or review status.
- **`ProjectState` (`schemaVersion: 1`, authoritative state)**: Holds canonical IDs, verified UTF-16 `Evidence` spans (`start` inclusive, `end` exclusive), separated `commitment`, `specStatus`, `lifecycle`, and `reviewStatus` fields, plus `revisions` and `reviewFlags`.
- **`ChangeProposal`**: Targets a specific `projectId` and `baseVersion` with a `source` and explicit `StateChange[]` operations. A proposal is reviewable and never an applied state update until validated and applied by the engine.

## 4. API Shapes

- `POST /api/analyse`:
  - Request: `{ text: string }`
  - Success: `{ success: true, data: { project: ProjectState, warnings: string[] } }`
- `POST /api/reply`:
  - Request: `{ project: ProjectState, reply: string }`
  - Success: `{ success: true, data: { proposal: ChangeProposal, warnings: string[] } }`
- Error (both endpoints):
  - `{ success: false, error: { code: ApiErrorCode, message: string, retryable: boolean } }`
  - Codes: `INVALID_INPUT`, `INPUT_TOO_LONG`, `NOT_PROJECT_REQUEST`, `RATE_LIMITED`, `PROVIDER_ERROR`, `INVALID_AI_OUTPUT`, `TIMEOUT`, `INTERNAL_ERROR`.

## 5. Engine Interface Signatures (`DeterministicEngine`)

- `verifyEvidence(source, quotes) -> EngineResult<VerifiedEvidenceResult>`
- `validateExtraction(source, draft) -> EngineResult<{ draft, reviewFlags }>`
- `detectGaps(project) -> DetectedGap[]`
- `createProjectState(input) -> EngineResult<ProjectState>`
- `validateProjectState(project) -> EngineResult<ProjectState>`
- `buildProposalFromReply(input) -> EngineResult<ChangeProposal>`
- `validateProposal(input) -> EngineResult<ChangeProposal>`
- `applyProposal(input) -> EngineResult<ProjectState>`
- `resolveDecision(input) -> EngineResult<ProjectState>`
- `propagateDependencies(project) -> EngineResult<ProjectState>`
- `prioritizeDecisions(decisions) -> Decision[]`
- `getOpenQuoteBlockers(decisions, items?) -> Decision[]` — Returns open `quote-blocking` decisions in priority order. When `items` is supplied (required for frontend readiness calculations), filters via `isDecisionRelevantToCurrentScope(decision, items)` so decisions linked exclusively to `superseded` items do not block readiness. Single-argument invocation remains backwards-compatible.
- `isDecisionRelevantToCurrentScope(decision, items) -> boolean` — Shared scope-relevance predicate used by `compileArtifacts`, `getOpenQuoteBlockers`, and `detectGaps`. Preserves `pendingChange` decisions, unlinked decisions, and decisions linked to non-superseded (including dependency-`inactive`) items while excluding decisions linked exclusively to `superseded` items.
- `verifyEvidenceWithRecovery(source, quotes) -> EngineResult<RecoveredEvidenceResult>` — Deterministic pre-quarantine recovery for symmetrically matched outer quote wrappers, leading/trailing ellipses, and unique ASCII case-only mismatches (`>= 12` chars, exact UTF-16 length, original source slice; rejects internal ellipses, ambiguous matches, Unicode folding, and transliteration), followed by strict `verifyEvidence` UTF-16 verification.
- `recoverEvidenceQuote(sourceText, rawQuote) -> Omit<EvidenceRecoveryRecord, "originalQuote"> | null`
- `inferProjectDomain(text) -> ProjectDomain` — Conservatively infers domain from non-excluded text (ignores negated English and bounded Hinglish exclusion phrases).
- `getComposableCapabilityTemplates(text) -> DecisionTemplate[]` — Returns negation-aware composable capability templates (copywriting, analytics/BI, e-commerce) without replacing the primary `ProjectDomain` union.
- `partitionProposalByAuthorization({ project, proposal }) -> EngineResult<ProposalPartition>` — Conservatively partitions a `ChangeProposal` into self-contained `applicableProposal` and authorization-dependent `heldProposal` (with full transitive dependency closure across IDs, `dependencies`, overlapping evidence spans, open non-advisory flags, semantic target references, and anaphoric back-references).
- `rebindHeldProposal({ previousProject, nextProject, heldProposal }) -> EngineResult<ChangeProposal>` — Safely rebinds a retained held proposal to `nextProject.version` after verifying all `previous` preconditions; preserves canonical `source`, `sequence`, evidence, provenance, and `mode: "ai-proposal"` without ever upgrading authorization.
- `applyIndependentChangesWithHold({ project, proposal, now, revisionId }) -> EngineResult<ApplyIndependentWithHoldResult>` — Shared orchestration path for both frontend and evaluation harness; calls `applyProposal` atomically on independent changes, rebinds the held complement, and fails closed without returning a mutated state if rebinding fails.
- `compileArtifacts(project) -> EngineResult<ProjectArtifacts>`
- `updateItemManually(input) -> EngineResult<ProjectState>`
- `updateRecommendationStatus(input) -> EngineResult<ProjectState>`

## 6. Fixture Usage

Synthetic fixtures live in `tests/fixtures/restaurant.ts` (exported via `tests/fixtures/index.ts`) and provide consistent, schema-valid samples for independent AI, engine, and frontend development. They are synthetic only and not connected to production behavior.

## 7. Approved Additive Extensions (`schemaVersion: 1`)

- **`Decision.pendingChange?: PendingChange`**: Non-recursive, optional deferred item change (`revise` or `supersede`) created when an uncertain or conditional client reply targets an existing item. Tracks `id`, `targetItemId`, `acceptOptionId`, `operation` (with `previous` precondition snapshot), `proposalEvidence`, optional `confirmationEvidence`, and `status` (`pending | applied | rejected | invalidated`).
  - **Engine semantics**: Selecting `acceptOptionId` without valid `answer.evidence` is rejected (`EVIDENCE_NOT_FOUND`). When confirmed with valid evidence and matching `previous` snapshot, `resolveDecision` applies the change atomically in the same revision. Intervening edits mark `pendingChange.status = "invalidated"` and raise an open `ReviewFlag`. Reopening a resolved decision never reverses an already-applied change.
- **`Item.deactivationOrigin?: "manual" | "dependency"` & `Decision.deactivationOrigin?: "manual" | "dependency"`**: Optional ownership marker distinguishing manual pauses from dependency-driven deactivation.
  - **Engine semantics**: `propagateDependencies` records `"dependency"` when deactivating, clears the field when reactivating, and **never** reactivates a record marked `"manual"` even when referenced by an `activate` rule. Legacy inactive/deactivated records without the field are handled conservatively.
- **Explicit Authorization Architecture (E12.1C, optional & backward-compatible with `schemaVersion: 1`)**:
  - **`Source.sequence?: number`**: Engine-assigned strictly increasing ingest sequence per project (`1, 2, ...`). Rejects duplicate or caller-manipulated sequences in `createProjectState`, `buildProposalFromReply`, `validateProposal`, and `validateProjectState`. Immune to equal wall-clock timestamps and array reordering. Legacy sources without `sequence` are migrated deterministically and non-destructively in storage on load/import using `(createdAt, arrayIndex)`. Unsigned imported JSON remains an unauthenticated external handoff.
  - **`AuthorizationBinding`** (optional on `DecisionAnswer.authorizationBinding` and `PendingChange.authorization`): Binds `decisionId`, `pendingChangeId`, canonical `operationFingerprint`, `baseVersion`, `mode` (`"ai-proposal" | "builder-verified" | "manual-override"`), verified `evidence`, `verifiedAt`, and optional `revisionId`.
    - **Mandatory enforcement (E12.1E)**: Applying any `pendingChange` acceptance across `resolveDecision`, `validateProposal`/`applyProposal`, or `applyAuthorizedBatch` **requires** an explicit `mode: "builder-verified"` binding (no topic-token heuristics establish consent). `buildProposalFromReply` only emits `"ai-proposal"` candidates. Use `authorizeProposalPendingChanges` (for selective proposal approval), `buildBuilderAuthorizationBinding` (for single `resolveDecision`), or `applyAuthorizedBatch` (for atomic multi-decision approval). Legacy source sequences are normalized via `ensureSourceSequences` **before** authorization checks and automatically inside `commitTransaction`.
  - **`ReviewFlag.kind?: "advisory" | "authorization-hold" | "conditional-scope" | "conflict"`** (+ optional `decisionId`, `resolutionEvidence`): Enforceable persistent gates. Ordinary `updateItemManually({ reviewStatus: "reviewed" })` clears only `"advisory"` flags and never bypasses `"authorization-hold"`, `"conditional-scope"`, or `"conflict"` gates. Authorization holds on proposed *pending* revisions never suppress previously agreed confirmed scope on the target item. Legacy flags without `kind` are conservatively classified rather than blindly downgraded to `"advisory"`.
  - **`Item.clearances?: ScopeClearance[]`**: Governed recovery record bound to `itemId`, `itemTitle`, full semantic `itemFingerprint` (`id`, `title`, `description`, `commitment`, `specStatus`), `clearsUpToSequence`, `mode` (`"decision-resolved" | "builder-verified"`), optional `decisionId`, verified `evidence`, and `verifiedAt`. Created via `clearConditionalScope`. Neither topic-relevant unlinked prose nor topic-token overlap on a linked decision clears conditional/uncertain scope in `compileArtifacts` — only an applied `builder-verified` `pendingChange` on that item or an explicit valid `ScopeClearance` does.
- **Compatibility**: All fields are optional and backward-compatible with `schemaVersion: 1`. Existing fixtures, stored JSON, AI schemas, and API routes continue to parse unchanged. Frontend developers should attach verified client evidence (and explicit `builder-verified` bindings for batch confirmations) before confirming a `pendingChange` acceptance option.

## 8. Contract Change Procedure

Shared contract changes require agreement from affected developers in the team's WhatsApp group before implementation.
