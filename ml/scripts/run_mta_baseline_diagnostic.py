r"""Run the isolated MTA January–August 2024 weekly baseline diagnostic.

Example (PowerShell, from repository root):
  ml\.venv\Scripts\python.exe ml\scripts\run_mta_baseline_diagnostic.py `
    --archive <path-to-official_aggregated_api_pages.zip> `
    --manifest <path-to-manifest.json>

The default artifact path is MTA-specific and refuses to overwrite an existing run.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys

ML_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ML_ROOT / "src"))

from metroinduct_ml.evaluation.mta_baseline import build_experiment_report, load_verified_mta_archive  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, required=True, help="Verified Task 6.32/6.33 MTA API-page archive")
    parser.add_argument("--manifest", type=Path, required=True, help="Matching MTA manifest.json")
    parser.add_argument(
        "--output",
        type=Path,
        default=ML_ROOT / "experiments" / "mta_baseline_2024_jan_aug",
        help="New MTA-specific artifact directory; existing directories are never overwritten",
    )
    args = parser.parse_args()
    observations, manifest = load_verified_mta_archive(args.archive, args.manifest)
    report = build_experiment_report(observations, manifest)
    args.output.mkdir(parents=True, exist_ok=False)
    report_path = args.output / "report.json"
    with report_path.open("x", encoding="utf-8", newline="\n") as handle:
        json.dump(report, handle, indent=2, ensure_ascii=False, allow_nan=False)
        handle.write("\n")
    print(f"MTA baseline diagnostic saved: {report_path}")
    print(f"Dataset: {manifest['dataset_id']} | observations: {len(observations):,}")
    for split_name, split in report["splits"].items():
        print(
            f"{split_name}: evaluated={split['eligible_forecasts']:,}, "
            f"excluded={split['excluded_forecasts']:,}, MAE={split['metrics']['mae']}"
        )
    print("Diagnostic only; prototype training and operational use remain ineligible.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
