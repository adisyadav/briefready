# BriefReady E20-B — Final Unseen Generalization Results

**Type:** Fresh unseen generalization benchmark (`corpus.v6.json`, independently AI-audited, 118/118 exact quote occurrences). **Strictly separate** from historical regression evaluations (v4, E18-A, E20-A).
**Commit:** `408a804` (E19.1 + E19.2 + E19.3 + E21) | **Model:** `openai/gpt-oss-120b`.
**Ledger SHA-256:** `6bdeb26dc998fff1a12363ed3245b89dab638568fb4ffb4c2fc2ebeffd3e22c8` (`24/24` unique samples, `264/264` cells, `15` adjudications, denominator parity OK).

> **Important artifact note:** `compiledBrief` and `compiledChecklist` appeared as `null` in `scoring_packet.md` because the packet script queried `briefMarkdown`/`checklistMarkdown` instead of `compileArtifacts` keys (`brief`, `checklist`, `questions`, `exclusions`). The actual compiled artifacts exist intact in `runs/e20b-408a804/states/*_artifacts.json`. **`ArtCons` is therefore labeled strictly as provisional visible-output consistency.**

## 1. All 12 Matched Turns (Unseen `corpus.v6.json`)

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

## 2. Operational & Integrity Accounting
- **Completion:** `24/24` turns (`12/12` Arm A, `12/12` Arm B, `0` failures, `26/26` HTTP `200`).
- **Provider calls:** `26` (`12` Arm A, `7` `extraction` incl. 1 schema retry, `6` `reply_changes`, `1` `quote_repair`).
- **Tokens:** `72,420` total (`46,551` prompt, `25,869` completion; max single call `4,132`).
- **Evidence integrity (Arm B):** **`113/113` (`100.00%`)** exact UTF-16 spans.
- **Authorization:** All 6 reply turns completed cleanly (`0` automatic authorizations).

## 3. Disclosures
- Synthetic, independently AI-audited corpus (`6` cases, `12` turns/arm); small sample size.
- AI-assisted grading & partial blinding (`15` adjudicated cells).
- Rendering asymmetry between Arm A standalone JSON and Arm B structured state (plus packet bug omitting `brief`/`checklist` keys).
- Non-deterministic `openai/gpt-oss-120b` sampling variance.
- Ambiguous stakeholder authorization remains a known coverage limitation.
