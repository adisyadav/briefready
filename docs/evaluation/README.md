# BriefReady Evaluation Evidence

This directory publishes the frozen **E20-B** unseen generalization evaluation and **E23** post-correction regression evaluation, alongside the earlier historical v3 evaluation files.

> **Sanitization note:** Local machine-specific paths were replaced with placeholders (`<eval-downloads>/`, `<home>/`, `<tmp>/`). No substantive prompts, model outputs, evidence quotations, scores, ledgers, telemetry, or checksums were altered. All 24 published files match their retained originals after path normalization.

## Two Evaluations — Different Purposes

| Evaluation | Type | Commit | Comparator | Turns | Provider Calls | Tokens | Ledger SHA-256 |
| --- | --- | --- | --- | ---: | ---: | ---: | --- |
| **E20-B** | **Unseen generalization** | `408a804` | Live standalone AI (same model) | 24 (12/arm) | 26 | 72,420 | `6bdeb26dc998fff1a12363ed3245b89dab638568fb4ffb4c2fc2ebeffd3e22c8` |
| **E23** | **Post-correction regression** *(not unseen generalization)* | `9ff27e4` | Retained E20-B Arm A (freshly graded) | 12 (Arm B only) | 12 | 41,468 | `81f253503e7eb2a180c5c1bd5340f33d8024386c6d317ebf65e43902cd239b23` |

Both evaluations use `openai/gpt-oss-120b` and the frozen **v6** corpus (6 synthetic projects, 12 cumulative turns per arm, 118/118 exact evidence quotation occurrences) under [`SCORING_RUBRIC.v4.md`](e20b/SCORING_RUBRIC.v4.md). The final integrated commit on `main` (`35867f1`) matches `9ff27e4` byte-for-byte.

## E20-B — Unseen Generalization (`e20b/`)

- Summary: [`RESULTS_SUMMARY.e20b.md`](e20b/RESULTS_SUMMARY.e20b.md)
- Metrics: [`metrics.e20b.json`](e20b/metrics.e20b.json)
- Corpus, ground truth & checksums (shared with E23):
  - [`corpus.v6.json`](e20b/corpus.v6.json)
  - [`ground_truth.v6.json`](e20b/ground_truth.v6.json)
  - [`CHECKSUMS.v6.sha256`](e20b/CHECKSUMS.v6.sha256)
- Methodology & grading:
  - [`SCORING_RUBRIC.v4.md`](e20b/SCORING_RUBRIC.v4.md)
  - [`scoring_packet.md`](e20b/scoring_packet.md)
  - [`COMPILED_ARTIFACTS_SUPPLEMENT.e20b.md`](e20b/COMPILED_ARTIFACTS_SUPPLEMENT.e20b.md)
  - [`reconciled_ledger.e20b.json`](e20b/reconciled_ledger.e20b.json)
  - [`unblinding_key_e20b_24.json`](e20b/unblinding_key_e20b_24.json)
- Raw outputs & telemetry:
  - [`provider_captures.jsonl`](e20b/provider_captures.jsonl)
  - [`events.jsonl`](e20b/events.jsonl)
  - [`shared_budget.jsonl`](e20b/shared_budget.jsonl)
  - [`telemetry.json`](e20b/telemetry.json)

## E23 — Final Post-Correction Regression (`e23/`)

Evaluated against the **shared frozen v6 corpus and ground truth** in [`e20b/corpus.v6.json`](e20b/corpus.v6.json), [`e20b/ground_truth.v6.json`](e20b/ground_truth.v6.json), and [`e20b/CHECKSUMS.v6.sha256`](e20b/CHECKSUMS.v6.sha256).

- Summary: [`RESULTS_SUMMARY.e23.md`](e23/RESULTS_SUMMARY.e23.md)
- Metrics: [`metrics.e23.json`](e23/metrics.e23.json)
- Methodology & grading:
  - [`SCORING_RUBRIC.v4.md`](e23/SCORING_RUBRIC.v4.md)
  - [`scoring_packet.md`](e23/scoring_packet.md)
  - [`reconciled_ledger.e23.json`](e23/reconciled_ledger.e23.json)
  - [`unblinding_key_e23_24.json`](e23/unblinding_key_e23_24.json)
- Raw outputs & telemetry:
  - [`provider_captures.jsonl`](e23/provider_captures.jsonl)
  - [`events.jsonl`](e23/events.jsonl)
  - [`shared_budget.jsonl`](e23/shared_budget.jsonl)
  - [`telemetry.json`](e23/telemetry.json)

## Methodological Disclosures & Remaining Weaknesses

- **Regression vs generalization:** E23 re-evaluates the same frozen `corpus.v6.json` after targeted corrections (E22) and reuses retained E20-B standalone AI outputs as its historical comparator. It is **not** an unseen generalization result.
- **Small sample size & sampling variance:** Both evaluations cover 6 synthetic, independently AI-audited projects (12 turns per arm) with single-run `openai/gpt-oss-120b` inference. Differences cannot be attributed exclusively to code changes.
- **AI-assisted grading & partial blinding:** Ledgers were graded and adjudicated with AI assistance (15 disputed cells in E20-B; 40 in E23 across three AI-assisted evaluators). Structural differences between standalone JSON and BriefReady state limited full blinding.
- **E20-B artifact projection bug:** `scoring_packet.md` in E20-B displayed `compiledBrief` / `compiledChecklist` as `null` because the packet builder queried `briefMarkdown` / `checklistMarkdown` instead of `brief` / `checklist`. E20-B `ArtCons` is therefore provisional; the actual compiled outputs are documented in [`COMPILED_ARTIFACTS_SUPPLEMENT.e20b.md`](e20b/COMPILED_ARTIFACTS_SUPPLEMENT.e20b.md). E23 fixed this projection across all 12 Arm B samples.
- **Freshly graded comparator:** E23 freshly graded the retained Arm A outputs, so individual baseline scores differ slightly from E20-B.
- **Remaining weaknesses:**
  - Essential clarification recall remained low (`3/86` in both E20-B and E23 vs `16/86` baseline).
  - Redundant questions increased (`16/60` in E23 vs `11/61` in E20-B and `0/25` baseline).
  - Multi-turn transitions lagged the standalone comparator (`55/62` vs `60/62`).
  - Conflict isolation was `1/2` for both systems.
  - Ambiguous stakeholder authorization remains a known coverage limitation.
  - BriefReady did **not** demonstrate overall superiority to standalone AI.

## Historical Evaluation Files

Earlier v3 benchmark files remain preserved untouched in this directory (`BENCHMARK_SPEC.v3.md`, `RESULTS_SUMMARY.md`, `SCORING_RUBRIC.v3.md`, `TECHNICAL_EVALUATION.md`, `baseline_prompt.v3.md`, `corpus.v3.json`, `metrics.json`, and `harness/`).
