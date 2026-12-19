"""Command line entry point for local next-hour demand inference."""

import argparse
import json
from typing import Sequence

from metroinduct_ml.api.schemas import DatasetColumnMapping
from metroinduct_ml.inference.pipeline import run_prediction


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Predict the next hourly passenger demand per station/route series.")
    parser.add_argument("--csv", required=True, help="Historical CSV path (read-only).")
    parser.add_argument("--model-run-dir", required=True, help="Task 16 run directory with report.json and model artifact.")
    parser.add_argument("--passenger-column", required=True)
    parser.add_argument("--station-column", required=True)
    parser.add_argument("--timestamp-column")
    parser.add_argument("--date-column")
    parser.add_argument("--hour-column")
    parser.add_argument("--route-column")
    parser.add_argument("--timezone-offset-minutes", type=int, help="Must match the model training timezone; defaults to artifact metadata.")
    parser.add_argument("--output-dir", default="ml/predictions")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    mapping = DatasetColumnMapping(
        timestamp=args.timestamp_column,
        date=args.date_column,
        hour=args.hour_column,
        passenger_count=args.passenger_column,
        station_id=args.station_column,
        route_id=args.route_column,
        station_level=True,
    )
    result = run_prediction(
        csv_path=args.csv,
        mapping=mapping,
        model_run_directory=args.model_run_dir,
        output_directory=args.output_dir,
        timezone_offset_minutes=args.timezone_offset_minutes,
    )
    print(json.dumps({
        "run_directory": result["run_directory"],
        "prediction_csv": result["prediction_csv"],
        "summary_json": result["summary_json"],
    }))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
