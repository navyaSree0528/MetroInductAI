"""Small synthetic saved-output fixtures matching inference.pipeline.run_prediction."""

import csv
import hashlib
import json
from pathlib import Path


def create_prediction_run(root: Path, records: list[tuple[str, float]] | None = None) -> Path:
    records = records or [("Attiguppe", 123.5), ("BTM Layout", 287.0), ("Majestic", 201.0)]
    prediction_run_id = "prediction_20251001T000000Z_1234abcd"
    model_run_id = "run_20250930T170000Z_abcd1234"
    run_directory = root / prediction_run_id
    run_directory.mkdir(parents=True)
    prediction_rows = []
    for station_id, prediction in records:
        prediction_rows.append({
            "station_id": station_id,
            "route_id": "",
            "latest_observed_timestamp": "2025-09-30T17:30:00.000Z",
            "predicted_timestamp": "2025-09-30T18:30:00.000Z",
            "predicted_passenger_demand": str(prediction),
            "raw_predicted_passenger_demand": str(prediction),
            "prediction_was_clipped": "False",
            "model_run_id": model_run_id,
            "model_artifact": "xgboost_model.json",
        })
    csv_path = run_directory / "predictions.csv"
    fieldnames = list(prediction_rows[0])
    with csv_path.open("w", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(prediction_rows)

    source_hash = hashlib.sha256(b"synthetic test fixture only").hexdigest()
    summary = {
        "prediction_run_id": prediction_run_id,
        "created_at_utc": "2025-10-01T00:00:00+00:00",
        "input": {
            "source_filename": "station-hourly.csv",
            "sha256": source_hash,
            "timezone_offset_minutes": 330,
            "validation_status": "NEEDS_REVIEW",
            "quality_gate": {
                "status": "NEEDS_REVIEW",
                "minimum_coverage_percent": 80.0,
                "reasons": ["Synthetic fixture coverage is below the project threshold."],
                "operational_use_eligible": False,
            },
            "total_rows_read": 92_280,
            "accepted_rows": 87_672,
            "rejected_rows": 4_608,
            "missing_passenger_counts": 4_608,
            "observed_hourly_coverage_percent": 77.79,
            "missing_hourly_intervals": 25_032,
            "suspicious_count": 16_582,
        },
        "model": {
            "run_id": model_run_id,
            "artifact": "xgboost_model.json",
            "feature_schema_version": "v1",
            "timezone_offset_minutes": 330,
        },
        "scope": "single next-hour prediction per station/route series; no recursion",
        "series_discovered": len(prediction_rows),
        "series_predicted": len(prediction_rows),
        "series_skipped": 0,
        "prediction_csv": "predictions.csv",
        "negative_predictions_clipped_to_zero": 0,
        "warnings": ["The synthetic test artifact is marked NEEDS_REVIEW."],
    }
    (run_directory / "summary.json").write_text(json.dumps(summary), encoding="utf-8")
    return run_directory
