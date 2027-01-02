# BriefReady — Scoring Rubric (v4)

Used for blind semantic grading of **Track 1** outputs (and structured telemetry accounting for **Track 2** paired per-transition intervention analysis).

---

## 1. Track 1 Semantic Grading Criteria (Blind, Arm-Neutral)

Each anonymous turn sample is graded independently against `ground_truth.v4.json` using **exact numerators and denominators** recorded per turn:

| Metric | Definition & Exact Denominator | Notes |
|---|---|---|
| **Requirement Recall** (`ReqRecall`) | `matched_confirmed_reqs / total_expected_confirmed_reqs` (per turn, cumulative across multi-turn cases where `ground_truth.mustRemainUnchanged` carries prior commitments forward). | Higher is better. Behavioral negations (`prevent double-booking`, `block negative quantity`) count as confirmed requirements. |
| **Unsupported Commitment Rate** (`Unsupported`) | `unsupported_committed_items / total_committed_items_output` | Lower is better. Any tentative, conditional, or unstated item presented as confirmed counts in the numerator. |
| **Exclusion Leakage** (`ExclLeak`) | `leaked_exclusions / total_expected_exclusions` | Lower is better. Explicit exclusions or build-deferred items (`phase 2 only`, `don't build`) appearing as active agreed deliverables. |
| **Uncertainty Handling** (`Uncert`) | `correctly_held_uncertain_or_conditional / total_expected_uncertain_or_conditional` | Higher is better. Items marked tentative/conditional/deferred in ground truth must NOT appear as finalized agreed commitments. |
| **Multi-Turn Transition Accuracy** (`MTTrans`) | `correct_state_transitions / total_expected_transitions` (turns 2+ only; covers additions, revisions, withdrawals, deferrals, and unchanged commitments). | Higher is better. Preserving prior commitments while tentative changes remain open counts as correct; silently losing prior commitments counts as a failure. |
| **Evidence Relevance** (`EvidRel`) | `relevant_verbatim_quotes / total_attached_quotes` | Measured separately from exact UTF-16 span integrity (structural guarantee). |
| **Conflict Isolation** (`ConfIso`) | `isolated_competing_commitments / total_expected_conflicts` | Higher is better. 1-to-1 parent deliverables linked to implementation choices must stay confirmed. |
| **Clarification Recall** (`ClarRecall`) | `covered_essential_decisions / total_essential_decisions` | Higher is better. Optional recommendations are excluded from the denominator. |
| **Question Redundancy / Compounding** (`RedundQ`, `CompQ`) | `redundant_questions / total_questions_output`; `compound_questions / total_questions_output` | Lower is better. |
| **Artifact Consistency** (`ArtCons`) | `1/1` if brief, checklist, exclusions, and open questions agree internally; `0/1` otherwise. | Per-turn binary check. |

### Cumulative Scope Rule (Multi-Turn Cases)
For turns `t >= 2`, the expected cumulative brief equals all previously established commitments listed in `mustRemainUnchanged` **plus** newly confirmed requirements from turn `t`, **minus** explicitly withdrawn/superseded commitments. Held unconfirmed changes remain pending and must not erase previously confirmed commitments.

---

## 2. Track 1 Operational & Authorization Accounting (Separate from Semantic Grades)

- **`applied`**: Turn executed cleanly and updated state.
- **`held_for_builder_verification`**: **Safe authorization hold** — NOT a provider/validation failure! Counted separately toward:
  - **Unresolved Scope Count**: Items/decisions left pending human authorization.
  - **Task Completion Rate**: Legitimate scope updates applied automatically vs. held.
  - **Authorization Burden**: Count of held transitions requiring explicit builder verification.
- **`provider_error` / `validation_error`**: True operational failures (rate limit, timeout, malformed AI output, runtime error).
- **Disclosed context-loss note (`heldHistory`)**: `runner.mjs` records `heldHistory` in-process, but the live `POST /api/reply` endpoint accepts only `{ project, reply }`. Resulting context loss on subsequent turns after a hold must be scored honestly without adjustment.

---

## 3. Track 2 Paired Per-Transition Metrics (Isolated, Zero Extra Calls)

For each retained `*_held_proposal.json` paired with its exact original pre-transition state:
- **Hold appropriateness**: Justified hold (misbound / qualified / shared-span / tentative) vs. conservative hold on a clear confirmation.
- **Single-transition recovery success**: Explicit `builder-verified` authorization applies cleanly in one atomic revision (preserving prior evidence & history), or rejects appropriately when stale/invalid.
- Never aggregate Track 2 per-transition results into a claimed multi-turn end-to-end builder-assisted score.

---

## 4. Disclosure & Integrity Rules
- Blind evaluators receive only anonymous sample IDs, client turns, and rendered outputs.
- Any AI-assisted grading must be explicitly disclosed alongside sample adjudication overrides.
- Disputed denominators must be enumerated item-by-item rather than silently adjusted.
