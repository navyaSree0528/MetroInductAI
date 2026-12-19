"""CSV validation and single next-hour prediction orchestration."""

import csv
from datetime import datetime, timedelta, timezone
import hashlib
import json
import math
from pathlib import Path
import time
from typing import Sequence
from uuid import uuid4

import xgboost

from metroinduct_ml.api.schemas import DatasetColumnMapping
from metroinduct_ml.data.contracts import CanonicalDemandRecord, RejectedDemandRow
from metroinduct_ml.data.loader import load_csv_text
from metroinduct_ml.data.quality_gate import evaluate_dataset_quality_gate
from metroinduct_ml.data.validation import parse_source_timestamp, validate_dataset
from metroinduct_ml.experiments.config import ExperimentConfig
from metroinduct_ml.features.lags import SeriesKey, series_key
from metroinduct_ml.features.pipeline import generate_next_hour_features
from metroinduct_ml.inference.artifacts import InferenceModelBundle, load_inference_model


def _rejected_series(
    rejected: Sequence[RejectedDemandRow],
    mapping: DatasetColumnMapping,
    timezone_offset_minutes: int,
) -> tuple[set[SeriesKey], dict[SeriesKey, tuple[str, tuple[str, ...]]], dict[SeriesKey, list[str]]]:
    discovered: set[SeriesKey] = set()
    latest_rejected: dict[SeriesKey, tuple[str, tuple[str, ...]]] = {}
    unresolved_timestamp_reasons: dict[SeriesKey, list[str]] = {}
    for row in rejected:
        station = (row.raw_values.get(mapping.station_id, "").strip() or None) if mapping.station_id else None
        route = (row.raw_values.get(mapping.route_id, "").strip() or None) if mapping.route_id else None
        if station is None:
            continue
        key = (station, route)
        discovered.add(key)
        raw_timestamp = row.raw_values.get(mapping.timestamp, "") if mapping.timestamp else ""
        raw_date = row.raw_values.get(mapping.date, "") if mapping.date else ""
        raw_hour = row.raw_values.get(mapping.hour, "") if mapping.hour else ""
        timestamp, issue = parse_source_timestamp(
            raw_timestamp, raw_date, raw_hour, timezone_offset_minutes, interval_minutes=60
        )
        if timestamp is None:
            unresolved_timestamp_reasons.setdefault(key, []).extend(row.reasons)
        elif key not in latest_rejected or timestamp > latest_rejected[key][0]:
            latest_rejected[key] = (timestamp, row.reasons)
        elif timestamp == latest_rejected[key][0]:
            previous = latest_rejected[key][1]
            latest_rejected[key] = (timestamp, tuple(dict.fromkeys((*previous, *row.reasons))))
    return discovered, latest_rejected, unresolved_timestamp_reasons


def _metrics_for_features(bundle: InferenceModelBundle, features):
    encoded = bundle.encoder.transform(features)
    if len(features) == 0:
        return encoded, []
    matrix = xgboost.DMatrix(encoded.matrix, feature_names=list(encoded.feature_names))
    values = bundle.booster.predict(matrix)
    return encoded, [float(value) for value in values]


def run_prediction(
    csv_path: str | Path,
    mapping: DatasetColumnMapping,
    model_run_directory: str | Path,
    output_directory: str | Path = "ml/predictions",
    *,
    timezone_offset_minutes: int | None = None,
    max_rows: int = 150_000,
    max_bytes: int = 25 * 1024 * 1024,
) -> dict[str, object]:
    """Predict the next hour for eligible station/route series and save unique local outputs."""
    bundle = load_inference_model(model_run_directory)
    timezone_offset = bundle.timezone_offset_minutes if timezone_offset_minutes is None else timezone_offset_minutes
    if type(timezone_offset) is not int or abs(timezone_offset) > 840:
        raise ValueError("timezone_offset_minutes must be a whole-minute UTC offset within 14 hours.")
    if timezone_offset != bundle.timezone_offset_minutes:
        raise ValueError(
            f"Input timezone offset ({timezone_offset}) differs from the model training offset "
            f"({bundle.timezone_offset_minutes}); use the model's offset."
        )
    if max_rows < 1 or max_bytes < 1:
        raise ValueError("CSV size limits must be positive.")

    source_path = Path(csv_path).expanduser().resolve(strict=True)
    source_bytes = source_path.read_bytes()
    if len(source_bytes) > max_bytes:
        raise ValueError(f"Input CSV exceeds the configured {max_bytes}-byte limit.")
    document = load_csv_text(source_bytes.decode("utf-8-sig"), max_rows=max_rows)
    validation, canonical_records, rejected_rows = validate_dataset(
        document,
        mapping,
        timezone_offset_minutes=timezone_offset,
        interval_minutes=60,
        dataset_name=source_path.name,
    )
    quality_gate = evaluate_dataset_quality_gate(validation)

    accepted_series = {series_key(record) for record in canonical_records}
    rejected_series, latest_rejected, unresolved_rejected = _rejected_series(
        rejected_rows, mapping, timezone_offset
    )
    discovered_series = accepted_series | rejected_series
    latest_valid: dict[SeriesKey, str] = {}
    for record in canonical_records:
        current = latest_valid.get(series_key(record))
        if current is None or record.timestamp_utc > current:
            latest_valid[series_key(record)] = record.timestamp_utc

    skipped: list[dict[str, object]] = []
    eligible_series: set[SeriesKey] = set()
    for key in sorted(discovered_series, key=lambda value: (value[0] or "", value[1] or "")):
        latest = latest_valid.get(key)
        if latest is None:
            skipped.append({
                "station_id": key[0],
                "route_id": key[1],
                "reason": "INSUFFICIENT_HISTORY",
                "detail": "NO_VALID_HISTORY",
                "latest_candidate_timestamp": latest_rejected.get(key, (None, ()))[0],
                "source_rejection_reasons": list(dict.fromkeys(
                    [*latest_rejected.get(key, ("", ()))[1], *unresolved_rejected.get(key, [])]
                )),
            })
            continue
        candidate = latest_rejected.get(key)
        if candidate is not None and candidate[0] > latest:
            reason = "LATEST_PASSENGER_COUNT_MISSING" if "MISSING_PASSENGER_COUNT" in candidate[1] else "LATEST_OBSERVATION_REJECTED"
            skipped.append({
                "station_id": key[0],
                "route_id": key[1],
                "reason": reason,
                "latest_valid_timestamp": latest,
                "latest_candidate_timestamp": candidate[0],
                "source_rejection_reasons": list(candidate[1]),
            })
            continue
        if unresolved_rejected.get(key):
            skipped.append({
                "station_id": key[0],
                "route_id": key[1],
                "reason": "REJECTED_TIMESTAMP_UNRESOLVED",
                "latest_valid_timestamp": latest,
                "source_rejection_reasons": list(dict.fromkeys(unresolved_rejected[key])),
            })
            continue
        eligible_series.add(key)

    next_features = generate_next_hour_features(canonical_records, timezone_offset)
    encoded, all_values = _metrics_for_features(bundle, next_features)
    feature_by_series = {(row.station_id, row.route_id): (index, row) for index, row in enumerate(next_features)}
    predictions: list[dict[str, object]] = []
    clipped_count = 0
    for key in sorted(eligible_series, key=lambda value: (value[0] or "", value[1] or "")):
        candidate = feature_by_series.get(key)
        if candidate is None:
            skipped.append({"station_id": key[0], "route_id": key[1], "reason": "INSUFFICIENT_HISTORY"})
            continue
        index, feature = candidate
        latest_instant = datetime.fromisoformat(latest_valid[key].replace("Z", "+00:00"))
        predicted_instant = datetime.fromisoformat(feature.timestamp_utc.replace("Z", "+00:00"))
        if predicted_instant <= latest_instant or predicted_instant - latest_instant != timedelta(hours=1):
            skipped.append({"station_id": key[0], "route_id": key[1], "reason": "INVALID_NEXT_HOUR_TIMESTAMP"})
            continue
        raw_prediction = all_values[index]
        if not math.isfinite(raw_prediction):
            skipped.append({"station_id": key[0], "route_id": key[1], "reason": "NONFINITE_MODEL_PREDICTION"})
            continue
        predicted = max(0.0, raw_prediction)
        was_clipped = raw_prediction < 0
        clipped_count += int(was_clipped)
        predictions.append({
            "station_id": feature.station_id or "",
            "route_id": feature.route_id or "",
            "latest_observed_timestamp": latest_valid[key],
            "predicted_timestamp": feature.timestamp_utc,
            "predicted_passenger_demand": predicted,
            "raw_predicted_passenger_demand": raw_prediction,
            "prediction_was_clipped": was_clipped,
            "model_run_id": bundle.run_id,
            "model_artifact": bundle.model_filename,
        })

    unknown_station_ids = sorted({
        row.station_id for row in next_features
        if row.station_id not in bundle.encoder.station_categories and row.station_id is not None
    })
    unknown_route_ids = sorted({
        row.route_id for row in next_features
        if row.route_id not in bundle.encoder.route_categories and row.route_id is not None
    })
    warning_list = list(validation.validation_warnings)
    if skipped:
        warning_list.append(f"{len(skipped)} series were skipped; see skipped_series for reasons.")
    if encoded.unknown_category_rows:
        warning_list.append("Some station/route identities were unseen during training and encoded with all-zero category blocks.")
    if clipped_count:
        warning_list.append(f"{clipped_count} negative model output(s) were clipped to zero passenger demand.")
    if not predictions:
        warning_list.append("No series received a prediction.")

    output_root = Path(output_directory).expanduser().resolve()
    output_root.mkdir(parents=True, exist_ok=True)
    run_id = f"prediction_{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}_{uuid4().hex[:8]}"
    run_dir = output_root / run_id
    run_dir.mkdir(exist_ok=False)
    prediction_csv = run_dir / "predictions.csv"
    fields = (
        "station_id", "route_id", "latest_observed_timestamp", "predicted_timestamp",
        "predicted_passenger_demand", "raw_predicted_passenger_demand", "prediction_was_clipped",
        "model_run_id", "model_artifact",
    )
    with prediction_csv.open("w", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(predictions)

    summary: dict[str, object] = {
        "prediction_run_id": run_id,
        "created_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "input": {
            "source_filename": source_path.name,
            "sha256": hashlib.sha256(source_bytes).hexdigest(),
            "column_mapping": mapping.model_dump(),
            "timezone_offset_minutes": timezone_offset,
            "sampling_interval_minutes": 60,
            "validation_status": validation.validation_status,
            "quality_gate": quality_gate,
            "observed_hourly_coverage_percent": validation.observed_hourly_coverage_percent,
            "missing_hourly_intervals": validation.missing_hourly_intervals,
            "suspicious_count": validation.suspicious_count,
            "total_rows_read": validation.total_rows_read,
            "accepted_rows": validation.accepted_rows,
            "rejected_rows": validation.rejected_rows,
            "missing_passenger_counts": validation.missing_passenger_counts,
            "validation_warnings": validation.validation_warnings,
            "validation_errors": validation.validation_errors,
        },
        "model": {
            "run_id": bundle.run_id,
            "artifact": bundle.model_filename,
            "feature_schema_version": bundle.feature_schema_version,
            "feature_count": bundle.booster.num_features(),
            "timezone_offset_minutes": bundle.timezone_offset_minutes,
        },
        "scope": "single next-hour prediction per station/route series; no recursion",
        "demand_measure": "PREDICTED_PASSENGER_ENTRIES_PER_STATION_ROUTE_SERIES_PER_HOUR",
        "demand_scope": "STATION_ROUTE_SERIES",
        "series_discovered": len(discovered_series),
        "series_predicted": len(predictions),
        "series_skipped": len(skipped),
        "skipped_series": skipped,
        "unknown_categories": {
            "series_count": encoded.unknown_category_rows,
            "series_with_valid_history": len(next_features),
            "station_ids": unknown_station_ids,
            "route_ids": unknown_route_ids,
            "encoding_behavior": "unknown category activates no one-hot category column",
        },
        "missing_feature_counts": {
            "feature_values": encoded.missing_feature_counts,
            "series_with_any_missing_feature": encoded.rows_with_missing_features,
            "series_with_valid_history": len(next_features),
        },
        "negative_predictions_clipped_to_zero": clipped_count,
        "prediction_csv": prediction_csv.name,
        "warnings": warning_list,
    }
    summary_path = run_dir / "summary.json"
    with summary_path.open("w", encoding="utf-8") as stream:
        json.dump(summary, stream, indent=2, ensure_ascii=False, allow_nan=False)
        stream.write("\n")
    return {
        "run_directory": str(run_dir),
        "prediction_csv": str(prediction_csv),
        "summary_json": str(summary_path),
        "summary": summary,
        # The API can present a bounded view of these already-computed rows without
        # rereading the artifact or rerunning inference. The CLI ignores this field.
        "predictions": predictions,
    }
