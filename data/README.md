# Data Directory

This folder holds local datasets for the frozen offline study. The final Amazon Reviews 2023 benchmark and its global-time protocol are documented in [Final Study](../research/FINAL_STUDY.md). The earlier MovieLens 100K setup remains in [research/README.md](../research/README.md).

- `raw/amazon2023/`: source rating archives; exact categories, URLs and hashes are recorded in the frozen research manifests
- `raw/`: other local sources, including the historical MovieLens baseline
- `processed/`: normalized files ready for training/evaluation

The expected processed interaction shape is:

```json
{
  "userId": "user-1",
  "itemId": "food:recipe-1",
  "domain": "food",
  "action": "selected",
  "timestamp": "2026-01-01T12:00:00.000Z",
  "context": {}
}
```

Large dataset files stay out of Git. Inspect saved results without downloading data or running a fit. Reproduction requires the exact source versions and protocol for the chosen artifact; hypothetical Food.com/activity integrations are not completed datasets in this study.

The NCF experiment keeps its normalized interactions, chronological splits, and ID maps with each local run under `research/runs/`. This keeps the exact input beside its model checkpoint; it does not require a second processed copy here.

## Availability

The web application needs none of these offline inputs. A clone contains application assets, dependency lockfiles, environment templates, research source, tests, protocols and frozen result tables. Large inputs, processed databases and exact trained checkpoints are preserved in the maintainer's local research archive, not in GitHub or a public checkpoint download service.

| Local artifact | Size or scope | Restoration |
| --- | --- | --- |
| `data/raw/amazon2023/*.csv.gz` | Five public rating-only category archives, listed below | Download the exact sources and verify hashes |
| `data/processed/amazon2023/audit.sqlite` | 1,207,820,288 bytes | Restore the preserved database or rebuild ingestion into a separate output path |
| `data/processed/amazon2023/pilot/` and `amazon_shared_coverage_v2/` | Historical cohort configurations and JSONL inputs | Restore the matching archive; do not substitute them for the final 7,016-user cohort |
| `research/runs/` | Approximately 1.56 GB of prepared inputs, mappings, histories and weights | Restore the matching run directories, preserving their relative paths and recorded hashes |
| `data/raw/ml-100k.zip` and `data/raw/ml-100k/` | Historical MovieLens 100K foundation | Use the GroupLens retrieval/preparation instructions in [research/README.md](../research/README.md) |

For exact-checkpoint evaluation, obtain the matching preserved run bundle from the maintainer and restore it beneath `research/runs/`. There is currently no public checkpoint download URL. The [controlled-extension checkpoint freeze](../research/results/controlled_extension/checkpoint_freeze.json) identifies all nine selected checkpoints, hashes and validation-selected steps. Compare each restored file's SHA-256 with that record. Original-study checkpoint provenance is in [Final Study](../research/FINAL_STUDY.md) and its result artifacts. Do not load untrusted checkpoint files.

If the exact bundle is unavailable, the committed tables and diagnostics remain inspectable, but exact-checkpoint rescoring is not possible from a clone alone. Independent retraining follows the saved protocol and requires substantial compute; it is not guaranteed to recreate the existing checkpoint bytes. No weights are replaced with placeholders.

## Amazon Source Identity

Official base URL: `https://mcauleylab.ucsd.edu/public_datasets/data/amazon_2023/benchmark/0core/rating_only/`. Append the filename below and store it at `data/raw/amazon2023/<filename>`. The root README provides the download commands. These are public research data, not live-user records.

| Filename | Bytes | SHA-256 |
| --- | ---: | --- |
| `Grocery_and_Gourmet_Food.csv.gz` | 336419853 | `4cb2da7f57dfe210eecf348ee16514d11460022f0ce4ed141aa66e3eb5410135` |
| `Sports_and_Outdoors.csv.gz` | 478045121 | `110617511c7303ca34d157b7d62fd20a02e412c3639b4c6e307a951fadf0414c` |
| `Movies_and_TV.csv.gz` | 349225764 | `aa927ae5a4fc5262bfa6152ce522349f828760035242fd7e02b1dc139e867156` |
| `CDs_and_Vinyl.csv.gz` | 94386995 | `1bade4e428efcffb549b6b7cb1f62a8cde9644e19a981a210b11a4c9c1561e75` |
| `Health_and_Household.csv.gz` | 602047991 | `0a8982f9915bd18ea61caf4341db95c3fe1478abee907e6a61fec838374d2dca` |

The hashes identify the exact historical compressed inputs, including their compression representation. A successful download is not sufficient if the hash differs. Remote availability and current upstream bytes were not rechecked during documentation maintenance; use the preserved originals if upstream changes.

## Preparation and Evaluation

Create the optional Python environment and install `research/requirements.txt` as described in the root README. Inspect the saved evidence before running any experiment. For an independent ingestion rebuild of the three primary domains, use new paths:

```sh
research/.venv/bin/python research/amazon_data.py --audit --raw-dir data/raw/amazon2023 --database data/processed/amazon2023/rebuilt/audit.sqlite --results-dir data/processed/amazon2023/rebuilt/audit-results
```

This creates a research database and audit outputs, not the final trained models. The default 1,000-user pilot preparation is not the final 7,016-user benchmark. Follow [Final Study](../research/FINAL_STUDY.md) and [Controlled Extension](../research/CONTROLLED_EXTENSION.md) for exact cohort, global-time cutoffs, sampling, validation selection and evaluator contracts. Secondary screening rules and source provenance remain in the [frozen screening record](../research/results/final_study/secondary_benchmark_screening_plan.json).

The canonical `final_study.evaluate` function requires the matching prepared data and selected model; there is no generic command that reproduces every historical protocol. Completed-output guards intentionally prevent overwrites. Run independent reproduction only in a disposable copy with separate outputs; never overwrite published results. Historical ingestion and experiments produced the retained artifacts, but were not repeated for this documentation update. Regenerated SQLite containers or model weights need not be byte-identical across environments.
