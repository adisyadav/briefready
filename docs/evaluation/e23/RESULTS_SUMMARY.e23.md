# BriefReady E23 — Final Post-Correction Regression Results

**Type:** Post-correction regression on frozen `corpus.v6.json` with retained E20-B standalone AI outputs as historical comparator *(NOT unseen generalization)*.
**Commit:** `9ff27e4` (E22) vs `408a804` (E20-B) | **Model:** `openai/gpt-oss-120b`.
**Ledger SHA-256:** `81f253503e7eb2a180c5c1bd5340f33d8024386c6d317ebf65e43902cd239b23` (`24/24` unique samples, `264/264` cells, `40` adjudications, denominator parity OK).

## 1. E23 BriefReady (`9ff27e4`) vs Retained Standalone AI (E20-B Arm A)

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

## 2. E23 BriefReady (`9ff27e4`) vs E20-B BriefReady (`408a804`)

| Metric | E23 (`9ff27e4`) | E20-B (`408a804`) | Delta |
|---|---:|---:|---:|
| `ReqRecall` | 86/88 (97.73%) | 75/88 (85.23%) | +12.50 pp |
| `Unsupported` | 1/76 (1.32%) | 1/77 (1.30%) | +0.02 pp |
| `ExclLeak` | 0/15 (0.00%) | 0/15 (0.00%) | +0.00 pp |
| `Uncert` | 5/5 (100.00%) | 5/5 (100.00%) | +0.00 pp |
| `MTTrans` | 55/62 (88.71%) | 53/62 (85.48%) | +3.23 pp |
| `EvidRel` | 108/108 (100.00%) | 113/113 (100.00%) | +0.00 pp |
| `ClarRecall` | 3/86 (3.49%) | 3/86 (3.49%) | +0.00 pp |
| `RedundQ` | 16/60 (26.67%) | 11/61 (18.03%) | +8.64 pp |
| `CompQ` | 3/60 (5.00%) | 5/61 (8.20%) | -3.20 pp |
| `ArtCons` | 8/12 (66.67%) | 6/12 (50.00%) | +16.67 pp |
| `ConfIso` | 1/2 (50.00%) | 1/2 (50.00%) | +0.00 pp |

## 3. Operational & Integrity Summary
- **Completion:** `12/12` turns (`0` failures, `0` retries, `12/12` HTTP `200`, `0` `quote_repair` calls needed).
- **Tokens:** `41,468` total (`29,033` prompt, `12,435` completion; max single call `3,939`).
- **Evidence integrity:** **`108/108` (`100.00%`)** exact UTF-16 spans; **`0` quarantine warnings**.
- **Open questions:** `12` AI-extracted (doubled from `6` in E20-B) + `48` template (down from `55`) = `60` total.

## 4. Disclosures
- **Post-correction regression** on frozen `corpus.v6.json` — NOT unseen generalization.
- **Historical comparator reuse:** Arm A outputs retained from E20-B (`408a804`).
- **Three AI-assisted evaluators & partial blinding:** `40` adjudicated cells; structural JSON asymmetry between Arm A and Arm B (with corrected `compiledArtifacts` projection exposing `brief`, `checklist`, `questions`, `exclusions` on all 12 Arm B samples).
- **Small sample size & model variability:** Single-run `openai/gpt-oss-120b` inference over `6` cases (`12` turns/arm).
