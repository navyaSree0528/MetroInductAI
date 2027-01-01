"""Run a local chronological XGBoost experiment against the existing baseline."""

import argparse
import csv
from dataclasses import asdict
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import platform
import sys
import time
from typing import Literal, Sequence
from uuid import uuid4

import numpy as np
import xgboost

from metroinduct_ml.api.schemas import DatasetColumnMapping
from metroinduct_ml.data.quality_gate import evaluate_dataset_quality_gate
from metroinduct_ml.data.loader import load_csv_text
from metroinduct_ml.data.validation import validate_dataset
from metroinduct_ml.evaluation.baseline import evaluate_hour_of_week_baseline, summarize_predictions
from metroinduct_ml.evaluation.metrics import compare_shared_predictions
from metroinduct_ml.evaluation.schema import EvaluationPrediction, EvaluationResult
from metroinduct_ml.evaluation.splitting import split_chronologically
from metroinduct_ml.experiments.config import ExperimentConfig
from metroinduct_ml.experiments.encoding import NUMERIC_FEATURES, TrainingCategoryEncoder
from metroinduct_ml.features.pipeline import generate_features
from metroinduct_ml.features.schema import FEATURE_SCHEMA_VERSION, FeatureRecord
from metroinduct_ml.provenance import GeographicProvenance, GeographicProvenanceError, validate_geographic_provenance


class PrototypeTrainingBlockedError(ValueError):
    """Raised when the quality gate does not explicitly approve prototype training."""

    code = "PROTOTYPE_TRAINING_BLOCKED"

    def __init__(self, reasons: list[str], *, gate_status: str | None = None) -> None:
        self.reasons = reasons
        self.gate_status = gate_status
        reason_text = "; ".join(reasons) if reasons else "Prototype-training eligibility was not approved."
        super().__init__(f"Prototype training blocked: {reason_text}")


class SyntheticPipelineTrainingBlockedError(ValueError):
    """The separate Dataset 03 integrity policy did not approve a pipeline run."""

    code = "SYNTHETIC_PIPELINE_TRAINING_BLOCKED"

    def __init__(self, reasons: list[str]) -> None:
        self.reasons = reasons
        super().__init__("Synthetic pipeline experiment blocked: " + "; ".join(reasons))


def _require_prototype_training_eligibility(gate: object) -> dict[str, object]:
    """Fail closed unless the complete gate explicitly approves prototype training."""
    if not isinstance(gate, dict):
        raise PrototypeTrainingBlockedError(
            ["Quality-gate eligibility metadata is missing or malformed; training is blocked."]
        )
    raw_reasons = gate.get("reasons")
    if not isinstance(raw_reasons, list) or any(not isinstance(reason, str) for reason in raw_reasons):
        raise PrototypeTrainingBlockedError(
            ["Quality-gate blocking reasons are missing or malformed; training is blocked."],
            gate_status=gate.get("status") if isinstance(gate.get("status"), str) else None,
        )
    status = gate.get("status")
    eligible = gate.get("prototype_training_eligible")
    if status != "QUALITY_CHECKS_PASSED" or eligible is not True or raw_reasons:
        reasons = list(raw_reasons) or ["The quality gate did not explicitly approve prototype training."]
        raise PrototypeTrainingBlockedError(
            reasons,
            gate_status=status if isinstance(status, str) else None,
        )
    return gate


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _artifact_geographic_provenance(
    domain_metadata: dict[str, object] | None, *, source_sha256: str, run_id: str,
) -> dict[str, object]:
    """Attach explicit provenance to new runs; unscoped inputs remain UNKNOWN."""
    metadata = domain_metadata or {}
    geography_values = {"HYDERABAD", "BENGALURU", "NEW_YORK", "MULTI_REGION", "UNKNOWN"}
    system_values = {"HYDERABAD_MMTS", "HMRL", "BMRCL", "MTA_NYC_SUBWAY", "SYNTHETIC_SCENARIO", "UNKNOWN"}
    origin_values = {"OBSERVED", "HISTORICAL_DOCUMENT", "SYNTHETIC", "IMPORTED", "MODEL_OUTPUT", "UNKNOWN"}
    scope_values = {"MMTS_RESEARCH", "MMTS_OPERATIONAL", "HMRL_NETWORK_ONLY", "EXTERNAL_RESEARCH", "DEMONSTRATION_ONLY", "TEST_ONLY"}
    geography = metadata.get("geography")
    system = metadata.get("transport_system")
    origin = metadata.get("data_provenance", metadata.get("dataset_designation"))
    use_scope = metadata.get("use_scope")
    verification = metadata.get("source_verification_status")
    if geography not in geography_values or system not in system_values:
        geography = "UNKNOWN"
        system = "UNKNOWN"
    if origin not in origin_values:
        origin = "UNKNOWN"
    if use_scope not in scope_values:
        use_scope = "DEMONSTRATION_ONLY" if origin == "SYNTHETIC" else "EXTERNAL_RESEARCH"
    if verification not in {"VERIFIED", "UNVERIFIED", "NOT_APPLICABLE"}:
        verification = "NOT_APPLICABLE" if origin == "SYNTHETIC" else "UNVERIFIED"
    provenance = GeographicProvenance(
        dataset_id=str(metadata.get("dataset_id") or run_id),
        geography=geography,
        transport_system=system,
        origin=origin,
        verification_status=verification,
        use_scope=use_scope,
        source_reference=str(metadata.get("source_reference")) if metadata.get("source_reference") else None,
        source_sha256=source_sha256,
    )
    try:
        validate_geographic_provenance(provenance)
    except GeographicProvenanceError as error:
        raise ValueError(f"Experiment geographic provenance is invalid: {error}") from error
    return asdict(provenance)


def _row_metrics(result: EvaluationResult) -> dict[str, object]:
    return {
        "evaluation_rows": result.summary.evaluation_row_count,
        "prediction_rows": result.summary.prediction_row_count,
        "skipped_prediction_rows": result.summary.skipped_prediction_count,
        "skipped_by_reason": result.summary.skipped_by_reason,
        "zero_demand_rows_excluded_from_mape": result.summary.metrics.mape_zero_target_exclusion_count,
        "metrics": asdict(result.summary.metrics),
    }


def _metric_differences(baseline: dict[str, object], model: dict[str, object]) -> dict[str, object]:
    base_metrics = baseline["metrics"]
    model_metrics = model["metrics"]
    assert isinstance(base_metrics, dict) and isinstance(model_metrics, dict)
    differences: dict[str, object] = {}
    for name in ("mae", "rmse", "wape_percent", "mape_percent"):
        base_value, model_value = base_metrics[name], model_metrics[name]
        if base_value is None or model_value is None:
            differences[name] = {"model_minus_baseline": None, "percent_improvement": None}
        else:
            absolute = float(model_value) - float(base_value)
            pct_improvement = (float(base_value) - float(model_value)) / abs(float(base_value)) * 100 if base_value != 0 else None
            differences[name] = {"model_minus_baseline": absolute, "percent_improvement": pct_improvement}
    return differences


def _early_stopping_metadata(
    *, maximum_rounds: int, completed_rounds: int, best_iteration: int, patience: int,
) -> dict[str, object]:
    """Distinguish patience-based stopping from the configured round cap."""
    triggered = completed_rounds < maximum_rounds
    return {
        "maximum_boosting_rounds": maximum_rounds,
        "selection_rounds_completed": completed_rounds,
        "early_stopping_best_iteration": best_iteration,
        "early_stopping_patience": patience,
        "early_stopping_triggered": triggered,
        "stopping_reason": "EARLY_STOPPING_PATIENCE_EXHAUSTED" if triggered else "MAX_BOOSTING_ROUNDS_REACHED",
    }


def _encode_by_split(encoder: TrainingCategoryEncoder, records: Sequence[FeatureRecord]):
    return encoder.transform(records)


def select_feature_columns(feature_names: Sequence[str], feature_groups: frozenset[str]) -> list[int]:
    """Return numeric feature columns for ablation groups while retaining identity encodings."""
    valid_groups = {"calendar", "lag", "rolling"}
    if not feature_groups <= valid_groups:
        raise ValueError("feature_groups may contain only calendar, lag, and rolling.")
    if not feature_groups:
        raise ValueError("At least one feature group must remain for XGBoost.")
    numeric_groups = {
        "calendar": {"hour", "day_of_week", "is_weekend", "month"},
        "lag": {"lag_1", "lag_24", "lag_168"},
        "rolling": {"rolling_mean_3", "rolling_mean_24"},
    }
    included_numeric = set().union(*(numeric_groups[group] for group in feature_groups))
    return [index for index, name in enumerate(feature_names)
            if name not in set(NUMERIC_FEATURES) or name in included_numeric]


def run_experiment(
    csv_path: str | Path,
    mapping: DatasetColumnMapping,
    output_dir: str | Path = "ml/experiments",
    *,
    config: ExperimentConfig | None = None,
    feature_groups: frozenset[str] = frozenset({"calendar", "lag", "rolling"}),
    run_id_prefix: str = "run_",
    training_mode: str = "PROTOTYPE",
    domain_metadata: dict[str, object] | None = None,
    training_eligibility_policy: Literal["PROTOTYPE_QUALITY_GATE", "SYNTHETIC_PIPELINE_DEVELOPMENT"] = "PROTOTYPE_QUALITY_GATE",
) -> dict[str, object]:
    """Validate, split, train, evaluate, and write one unique local experiment run."""
    config = config or ExperimentConfig()
    config.validate()
    if not run_id_prefix or len(run_id_prefix) > 40 or not run_id_prefix.replace("_", "").replace("-", "").isalnum():
        raise ValueError("run_id_prefix must be a short alphanumeric prefix with optional underscores or hyphens.")
    if not training_mode.strip():
        raise ValueError("training_mode must not be blank.")
    if domain_metadata is not None and not isinstance(domain_metadata, dict):
        raise TypeError("domain_metadata must be a JSON-compatible object.")
    source_path = Path(csv_path).expanduser().resolve(strict=True)
    source_bytes = source_path.read_bytes()
    if len(source_bytes) > config.max_upload_bytes:
        raise ValueError(f"Input CSV exceeds the configured {config.max_upload_bytes}-byte limit.")
    csv_text = source_bytes.decode("utf-8-sig")
    document = load_csv_text(csv_text, max_rows=config.max_rows)
    validation, canonical_records, rejected_records = validate_dataset(
        document,
        mapping,
        timezone_offset_minutes=config.timezone_offset_minutes,
        interval_minutes=config.interval_minutes,
        dataset_name=source_path.name,
    )
    quality_gate = evaluate_dataset_quality_gate(validation)
    synthetic_pipeline_gate: dict[str, object] | None = None
    if training_eligibility_policy == "PROTOTYPE_QUALITY_GATE":
        quality_gate = _require_prototype_training_eligibility(quality_gate)
    elif training_eligibility_policy == "SYNTHETIC_PIPELINE_DEVELOPMENT":
        if training_mode != "MMTS_SYNTHETIC_STATION_ACTIVITY_EXPERIMENTAL" or not isinstance(domain_metadata, dict):
            raise ValueError("Synthetic pipeline policy is allowed only for the explicit MMTS synthetic experiment mode.")
        if domain_metadata.get("dataset_id") != "DATASET_03" or domain_metadata.get("dataset_designation") != "SYNTHETIC":
            raise ValueError("Synthetic pipeline policy requires Dataset 03 provenance metadata.")
        from metroinduct_ml.mmts_synthetic.quality_gate import evaluate_synthetic_pipeline_gate
        synthetic_manifest = domain_metadata.get("synthetic_manifest")
        manifest_files = synthetic_manifest.get("files") if isinstance(synthetic_manifest, dict) else None
        required_generated_tables = ("synthetic_station_demand.csv", "synthetic_od_demand.csv", "synthetic_section_loads.csv")
        generated_tables_hash_verified = bool(
            isinstance(manifest_files, dict)
            and manifest_files.get(source_path.name) == hashlib.sha256(source_bytes).hexdigest()
            and all(
                isinstance(manifest_files.get(name), str)
                and (source_path.parent / name).is_file()
                and _sha256_file(source_path.parent / name) == manifest_files.get(name)
                for name in required_generated_tables
            )
        )
        synthetic_result = evaluate_synthetic_pipeline_gate(
            validation,
            canonical_records,
            synthetic_manifest if isinstance(synthetic_manifest, dict) else {},
            source_sha256=hashlib.sha256(source_bytes).hexdigest(),
            expected_sha256=str(domain_metadata.get("source_sha256", "")),
            generated_tables_hash_verified=generated_tables_hash_verified,
        )
        synthetic_pipeline_gate = synthetic_result.to_dict()
        if not synthetic_result.synthetic_pipeline_training_eligible:
            raise SyntheticPipelineTrainingBlockedError(list(synthetic_result.reasons))
    else:
        raise ValueError("Unsupported training_eligibility_policy.")
    if not canonical_records:
        raise ValueError("Dataset validation accepted no observations; see validation report warnings/errors.")

    generated = generate_features(canonical_records, timezone_offset_minutes=config.timezone_offset_minutes)
    split = split_chronologically(
        generated.records,
        train_proportion=config.train_proportion,
        validation_proportion=config.validation_proportion,
        test_proportion=config.test_proportion,
    )
    if not split.train or not split.validation or not split.test:
        raise ValueError("Chronological split must contain train, validation, and test records.")

    # Identity vocabularies are fitted on training rows only. Unknown categories
    # in validation/test are represented by zeroes in that field's one-hot block.
    encoder = TrainingCategoryEncoder.fit(split.train)
    train_encoded = _encode_by_split(encoder, split.train)
    validation_encoded = _encode_by_split(encoder, split.validation)
    test_encoded = _encode_by_split(encoder, split.test)
    y_train = np.asarray([row.passenger_count for row in split.train], dtype=np.float32)
    y_validation = np.asarray([row.passenger_count for row in split.validation], dtype=np.float32)

    parameters = dict(config.xgboost_parameters)
    stopping_rounds = int(parameters.pop("early_stopping_rounds"))
    max_boosting_rounds = int(parameters.pop("n_estimators"))
    seed = config.random_seed
    parameters.pop("random_state", None)
    thread_count = int(parameters.pop("n_jobs", 1))
    training_parameters = {**parameters, "seed": seed, "nthread": thread_count}
    selected_columns = select_feature_columns(encoder.feature_names, feature_groups)
    feature_names = [encoder.feature_names[index] for index in selected_columns]
    def select(encoded):
        return encoded.matrix[:, selected_columns]
    dtrain = xgboost.DMatrix(select(train_encoded), label=y_train, feature_names=feature_names)
    dvalidation = xgboost.DMatrix(select(validation_encoded), label=y_validation, feature_names=feature_names)
    dtest = xgboost.DMatrix(select(test_encoded), feature_names=feature_names)
    training_started = time.perf_counter()
    selection_model = xgboost.train(
        training_parameters,
        dtrain,
        num_boost_round=max_boosting_rounds,
        evals=[(dvalidation, "validation")],
        early_stopping_rounds=stopping_rounds,
        verbose_eval=False,
    )
    best_iteration = int(selection_model.best_iteration)
    selection_rounds_completed = int(selection_model.num_boosted_rounds())
    selected_rounds = best_iteration + 1

    fit_records = split.train + split.validation
    fit_encoded = encoder.transform(fit_records)
    y_fit = np.concatenate((y_train, y_validation))
    dfit = xgboost.DMatrix(select(fit_encoded), label=y_fit, feature_names=feature_names)
    final_model = xgboost.train(training_parameters, dfit, num_boost_round=selected_rounds, verbose_eval=False)
    training_seconds = time.perf_counter() - training_started

    inference_started = time.perf_counter()
    model_values = final_model.predict(dtest)
    inference_seconds = time.perf_counter() - inference_started
    model_predictions = tuple(
        EvaluationPrediction(
            source_row=row.source_row,
            timestamp_utc=row.timestamp_utc,
            station_id=row.station_id,
            route_id=row.route_id,
            actual=row.passenger_count,
            prediction=float(prediction),
        )
        for row, prediction in zip(split.test, model_values)
    )
    model_result = EvaluationResult(
        model_predictions,
        summarize_predictions("xgboost_global_regressor", model_predictions),
    )
    baseline_started = time.perf_counter()
    baseline_result = evaluate_hour_of_week_baseline(
        fit_records,
        split.test,
        timezone_offset_minutes=config.timezone_offset_minutes,
        predictor_name="hour_of_week_mean",
    )
    baseline_seconds = time.perf_counter() - baseline_started
    # Keep comparator roles aligned with report naming: baseline is left, XGBoost is right.
    shared = compare_shared_predictions(baseline_result, model_result)
    baseline_rows = _row_metrics(baseline_result)
    model_rows = _row_metrics(model_result)
    shared_baseline = {"metrics": asdict(shared.left_metrics)}
    shared_model = {"metrics": asdict(shared.right_metrics)}

    run_root = Path(output_dir).expanduser().resolve()
    run_root.mkdir(parents=True, exist_ok=True)
    run_id = f"{run_id_prefix}{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}_{uuid4().hex[:8]}"
    run_dir = run_root / run_id
    run_dir.mkdir(exist_ok=False)
    model_path = run_dir / "xgboost_model.json"
    final_model.save_model(model_path)

    evaluation_predictions_artifact: str | None = None
    if training_mode == "MMTS_SYNTHETIC_STATION_ACTIVITY_EXPERIMENTAL":
        # Keep exact held-out targets and both predictor outputs so the
        # synthetic experiment can report station/time-group errors without
        # refitting or reconstructing predictions from rounded metrics.
        baseline_by_row = {row.source_row: row for row in baseline_result.predictions}
        model_by_row = {row.source_row: row for row in model_result.predictions}
        shared_rows = sorted(baseline_by_row.keys() & model_by_row.keys())
        evaluation_predictions_artifact = "evaluation_predictions.csv"
        with (run_dir / evaluation_predictions_artifact).open("w", newline="", encoding="utf-8") as stream:
            columns = ("source_row", "timestamp_utc", "station_id", "actual", "baseline_prediction", "xgboost_prediction")
            writer = csv.DictWriter(stream, fieldnames=columns)
            writer.writeheader()
            for source_row in shared_rows:
                baseline_prediction = baseline_by_row[source_row]
                model_prediction = model_by_row[source_row]
                if baseline_prediction.prediction is None or model_prediction.prediction is None:
                    continue
                writer.writerow({
                    "source_row": source_row,
                    "timestamp_utc": baseline_prediction.timestamp_utc,
                    "station_id": baseline_prediction.station_id or "",
                    "actual": baseline_prediction.actual,
                    "baseline_prediction": baseline_prediction.prediction,
                    "xgboost_prediction": model_prediction.prediction,
                })

    raw_gain = final_model.get_score(importance_type="gain")
    importance = [
        {"rank": 0, "feature_name": name, "importance_value": float(raw_gain.get(name, 0.0)), "method": "gain"}
        for index, name in enumerate(feature_names)
    ]
    importance.sort(key=lambda item: (-float(item["importance_value"]), str(item["feature_name"])))
    for rank, item in enumerate(importance, start=1):
        item["rank"] = rank
    with (run_dir / "feature_importance.csv").open("w", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=("rank", "feature_name", "importance_value", "method"))
        writer.writeheader()
        writer.writerows(importance)

    all_encoding = {
        "training": train_encoded,
        "validation": validation_encoded,
        "test": test_encoded,
    }
    missing_features = {
        name: {
            "missing_value_count": encoded.missing_feature_counts,
            "rows_with_any_missing_feature": encoded.rows_with_missing_features,
            "unknown_category_rows": encoded.unknown_category_rows,
        }
        for name, encoded in all_encoding.items()
    }
    try:
        from importlib.metadata import version
        python_version = version("metroinduct-ml")
    except Exception:
        python_version = "0.1.0"
    improvement = _metric_differences(shared_baseline, shared_model)
    report: dict[str, object] = {
        "experiment": {
            "run_id": run_id,
            "training_mode": training_mode,
            "training_eligibility_policy": training_eligibility_policy,
            "created_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "prediction_scope": "rolling one-hour-ahead; actual prior observations can be used once available",
            "python_package_version": python_version,
            "python_version": platform.python_version(),
            "numpy_version": np.__version__,
        },
        "geographic_provenance": _artifact_geographic_provenance(
            domain_metadata, source_sha256=hashlib.sha256(source_bytes).hexdigest(), run_id=run_id,
        ),
        "configuration": {
            "column_mapping": mapping.model_dump(),
            "timezone_offset_minutes": config.timezone_offset_minutes,
            "interval_minutes": config.interval_minutes,
            "split_proportions": {
                "train": config.train_proportion,
                "validation": config.validation_proportion,
                "test": config.test_proportion,
            },
            "random_seed": config.random_seed,
            "max_rows": config.max_rows,
            "max_upload_bytes": config.max_upload_bytes,
        },
        "dataset": {
            "source_filename": source_path.name,
            "sha256": hashlib.sha256(source_bytes).hexdigest(),
            "total_rows_read": validation.total_rows_read,
            "accepted_rows": validation.accepted_rows,
            "rejected_rows": validation.rejected_rows,
            "rejected_record_count_returned": len(rejected_records),
            "duplicate_count": validation.duplicate_count,
            "station_count": validation.station_count,
            "route_count": validation.route_count,
            "station_route_series_count": generated.summary.series_count,
            "date_range_local": {"start": validation.date_range_start, "end": validation.date_range_end},
            "timezone_offset_minutes": config.timezone_offset_minutes,
            "coverage_percent": validation.observed_hourly_coverage_percent,
            "observed_periods": validation.observed_periods,
            "expected_periods": validation.expected_periods,
            "validation_status": validation.validation_status,
            "quality_gate": quality_gate,
            "synthetic_pipeline_gate": synthetic_pipeline_gate,
            "validation_warnings": validation.validation_warnings,
            "validation_errors": validation.validation_errors,
            "suspicious_accepted_rows": validation.suspicious_count,
        },
        "features": {
            "feature_schema_version": FEATURE_SCHEMA_VERSION,
            "selected_numeric_features": [name for name in feature_names if name in NUMERIC_FEATURES],
            "included_feature_groups": sorted(feature_groups),
            "categorical_fields": ["station_id", "route_id"],
            "categorical_encoding": "training-only one-hot; unknown validation/test category activates no category column",
            "category_vocabularies": {
                "station_id": list(encoder.station_categories),
                "route_id": list(encoder.route_categories),
            },
            "missing_feature_counts_by_split": missing_features,
            "target": "passenger_count",
        },
        "split": asdict(split.metadata),
        "model": {
            "type": "XGBoost regression booster",
            "scope": "one global model across station/route series",
            "xgboost_version": xgboost.__version__,
            "selection_parameters": {**parameters, "n_estimators": max_boosting_rounds, "random_state": seed, "n_jobs": thread_count, "early_stopping_rounds": stopping_rounds},
            "effective_xgboost_parameters": training_parameters,
            "final_boosting_rounds": selected_rounds,
            "random_seed": seed,
            "feature_schema_version": FEATURE_SCHEMA_VERSION,
            **_early_stopping_metadata(
                maximum_rounds=max_boosting_rounds,
                completed_rounds=selection_rounds_completed,
                best_iteration=best_iteration,
                patience=stopping_rounds,
            ),
            "selected_boosting_rounds": selected_rounds,
            "training_duration_seconds": training_seconds,
            "inference_duration_seconds": inference_seconds,
            "baseline_evaluation_duration_seconds": baseline_seconds,
            "fit_rows": len(fit_records),
            "fit_source_rows": "train + validation only",
            "model_artifact": model_path.name,
        },
        "evaluation": {
            "baseline_available_rows": baseline_rows,
            "xgboost_available_rows": model_rows,
            "shared_subset": {
                "row_count": shared.shared_evaluation_row_count,
                "source_rows": list(shared.shared_source_rows),
                "baseline_metrics": asdict(shared.left_metrics),
                "xgboost_metrics": asdict(shared.right_metrics),
                "baseline_only_prediction_count": shared.left_only_prediction_count,
                "xgboost_only_prediction_count": shared.right_only_prediction_count,
                "neither_prediction_count": shared.neither_prediction_count,
                "baseline_skipped_count": shared.left_unavailable_prediction_count,
                "xgboost_skipped_count": shared.right_unavailable_prediction_count,
                "difference_xgboost_minus_baseline": improvement,
                "percent_improvement_positive_is_better": {
                    name: values["percent_improvement"] for name, values in improvement.items()
                },
            },
            "metric_guidance": "Lower MAE, RMSE, WAPE, and MAPE are generally better. MAPE excludes zero-demand actuals; its excluded count is reported.",
            **({"predictions_artifact": evaluation_predictions_artifact} if evaluation_predictions_artifact else {}),
        },
        "feature_importance": {
            "method": "gain",
            "causal_warning": "Importance is model-specific association, not causal evidence.",
            "ranked_features": importance,
        },
        "limitations": [
            "This is an experimental offline benchmark, not an operationally validated model.",
            "If using the Bengaluru BMRCL proxy dataset, it is not Hyderabad Metro data; the runner does not verify dataset identity.",
            "The dataset covers a short historical period; results may not generalize across seasons or service changes.",
            "Validation rejects are reported and excluded by the existing validation contract; accepted suspicious observations are retained and flagged.",
            "Coverage gaps remain in the dataset and can reduce representativeness.",
            "Evaluation is rolling one-hour-ahead, not a 24-hour or recursive forecast.",
            "Unknown station/route categories in validation or test encode as all-zero one-hot blocks.",
            "Feature importance does not establish that a feature causes demand.",
        ],
    }
    if domain_metadata is not None:
        report["domain_metadata"] = domain_metadata
    if training_mode == "HYDERABAD_STATION_ENTRIES_EXPERIMENTAL":
        if not isinstance(domain_metadata, dict) or domain_metadata.get("geography") != "HYDERABAD" or domain_metadata.get("transport_system") != "HYDERABAD_MMTS" or domain_metadata.get("target_measurement") != "STATION_ENTRIES":
            raise ValueError("Hyderabad evaluation requires Hyderabad MMTS provenance and station-entry domain metadata.")
        # Training/validation predictions come from the train-only model used for
        # early stopping. Test predictions come from the final train+validation
        # model, preserving the held-out test boundary.
        from metroinduct_ml.hyderabad.evaluation import evaluate_hyderabad_partitions
        selection_train_values = selection_model.predict(dtrain, iteration_range=(0, selected_rounds))
        selection_validation_values = selection_model.predict(dvalidation, iteration_range=(0, selected_rounds))
        validation_checks = {
            "source_provenance_verified": domain_metadata.get("source_verification_status") == "VERIFIED" and bool(domain_metadata.get("verification_reference")),
            "quality_gate_passed": quality_gate.get("prototype_training_eligible") is True and quality_gate.get("status") == "QUALITY_CHECKS_PASSED",
            "chronological_boundaries_valid": bool(split.metadata.train.end_timestamp and split.metadata.validation.start_timestamp and split.metadata.validation.end_timestamp and split.metadata.test.start_timestamp and split.metadata.train.end_timestamp < split.metadata.validation.start_timestamp and split.metadata.validation.end_timestamp < split.metadata.test.start_timestamp),
            "feature_schema_consistent": FEATURE_SCHEMA_VERSION == report["features"]["feature_schema_version"] and len(selection_train_values) == len(split.train) and len(selection_validation_values) == len(split.validation) and len(model_values) == len(split.test),
            "model_artifact_compatible": False,
            "gtfs_identifiers_consistent": bool(domain_metadata.get("network_snapshot_reference")) and bool(domain_metadata.get("canonical_station_ids")) and isinstance(domain_metadata.get("canonical_route_ids"), list),
            "predictions_finite": bool(np.isfinite(selection_train_values).all() and np.isfinite(selection_validation_values).all() and np.isfinite(model_values).all()),
            "predictions_nonnegative": bool((selection_train_values >= 0).all() and (selection_validation_values >= 0).all() and (model_values >= 0).all()),
            "unseen_categories_reported": all(hasattr(encoded, "unknown_category_rows") for encoded in (train_encoded, validation_encoded, test_encoded)),
            "missing_features_reported": all(hasattr(encoded, "missing_feature_counts") for encoded in (train_encoded, validation_encoded, test_encoded)),
        }
        evaluation_report, detailed_rows = evaluate_hyderabad_partitions(
            {
                "training": (split.train, selection_train_values),
                "validation": (split.validation, selection_validation_values),
                "test": (split.test, model_values),
            },
            validation_checks=validation_checks,
        )
        evaluation_report["evaluation_predictions_artifact"] = "evaluation_rows.csv"
        evaluation_report["feature_diagnostics"] = {
            "unknown_category_rows_by_split": {name: encoded.unknown_category_rows for name, encoded in all_encoding.items()},
            "missing_feature_counts_by_split": {name: encoded.missing_feature_counts for name, encoded in all_encoding.items()},
            "encoding_behavior": "train-only category vocabulary; unseen validation/test station or route values use all-zero category blocks",
            "missing_lag_behavior": "native missing features preserved; no zero filling or interpolation",
        }
        with (run_dir / "hyderabad_evaluation.json").open("w", encoding="utf-8") as stream:
            json.dump(evaluation_report, stream, indent=2, ensure_ascii=False, allow_nan=False)
            stream.write("\n")
        if detailed_rows:
            with (run_dir / "evaluation_rows.csv").open("w", newline="", encoding="utf-8") as stream:
                columns = tuple(detailed_rows[0])
                writer = csv.DictWriter(stream, fieldnames=columns)
                writer.writeheader()
                writer.writerows(detailed_rows)
        report["hyderabad_evaluation"] = evaluation_report
    with (run_dir / "report.json").open("w", encoding="utf-8") as stream:
        json.dump(report, stream, indent=2, ensure_ascii=False, allow_nan=False)
        stream.write("\n")
    return {"run_directory": str(run_dir), "report": report}


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Run a local chronological XGBoost demand experiment.")
    parser.add_argument("--csv", required=True, help="Path to the user-supplied CSV (read-only).")
    parser.add_argument("--passenger-column", required=True)
    parser.add_argument("--station-column", required=True)
    parser.add_argument("--timestamp-column")
    parser.add_argument("--date-column")
    parser.add_argument("--hour-column")
    parser.add_argument("--route-column")
    parser.add_argument("--timezone-offset-minutes", type=int, default=330)
    parser.add_argument("--interval-minutes", type=int, default=60)
    parser.add_argument("--output-dir", default="ml/experiments")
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
    try:
        result = run_experiment(
            args.csv,
            mapping,
            args.output_dir,
            config=ExperimentConfig(
                timezone_offset_minutes=args.timezone_offset_minutes,
                interval_minutes=args.interval_minutes,
            ),
        )
    except PrototypeTrainingBlockedError as error:
        print(json.dumps({
            "error": {
                "code": error.code,
                "status": error.gate_status or "NEEDS_REVIEW",
                "message": str(error),
                "reasons": error.reasons,
            }
        }), file=sys.stderr)
        return 2
    print(json.dumps({"run_directory": result["run_directory"], "report_path": str(Path(result["run_directory"]) / "report.json")}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
