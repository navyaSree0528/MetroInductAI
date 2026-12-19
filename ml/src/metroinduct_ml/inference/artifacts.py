"""Load and validate the model/report pair produced by the experiment runner."""

from dataclasses import dataclass
import json
from pathlib import Path
from typing import Any

import xgboost

from metroinduct_ml.experiments.encoding import NUMERIC_FEATURES, TrainingCategoryEncoder
from metroinduct_ml.features.schema import FEATURE_SCHEMA_VERSION


class InferenceArtifactError(ValueError):
    """Model files or metadata do not form a compatible inference bundle."""


@dataclass(frozen=True)
class InferenceModelBundle:
    run_directory: Path
    run_id: str
    model_filename: str
    feature_schema_version: str
    timezone_offset_minutes: int
    encoder: TrainingCategoryEncoder
    booster: Any
    model_metadata: dict[str, object]


def load_inference_model(run_directory: str | Path) -> InferenceModelBundle:
    """Load the native XGBoost model and its training report as a validated bundle."""
    run_dir = Path(run_directory).expanduser().resolve(strict=True)
    if not run_dir.is_dir():
        raise InferenceArtifactError(f"Model run path is not a directory: {run_dir}")
    report_path = run_dir / "report.json"
    if not report_path.is_file():
        raise InferenceArtifactError("Model run directory must contain report.json metadata.")
    try:
        report = json.loads(report_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise InferenceArtifactError(f"Could not read model report: {error}") from error

    try:
        if not isinstance(report, dict):
            raise InferenceArtifactError("Model report root must be a JSON object.")
        model_meta = report["model"]
        feature_meta = report["features"]
        schema_version = model_meta["feature_schema_version"]
        feature_schema_version = feature_meta["feature_schema_version"]
        timezone_offset = report["configuration"]["timezone_offset_minutes"]
        categories = feature_meta["category_vocabularies"]
        model_filename = model_meta["model_artifact"]
        run_id = report["experiment"]["run_id"]
        interval_minutes = report["configuration"]["interval_minutes"]
    except (KeyError, TypeError) as error:
        raise InferenceArtifactError(f"Model report is missing inference metadata: {error}") from error

    if not isinstance(model_meta, dict) or not isinstance(feature_meta, dict):
        raise InferenceArtifactError("Model and feature metadata must be JSON objects.")

    if schema_version != FEATURE_SCHEMA_VERSION or feature_schema_version != FEATURE_SCHEMA_VERSION:
        raise InferenceArtifactError(
            f"Unsupported feature schema: model={schema_version!r}, report={feature_schema_version!r}; "
            f"this service supports {FEATURE_SCHEMA_VERSION!r}."
        )
    if report.get("features", {}).get("selected_numeric_features") != list(NUMERIC_FEATURES):
        raise InferenceArtifactError("Model report numeric feature order does not match schema v1.")
    if type(timezone_offset) is not int or abs(timezone_offset) > 840:
        raise InferenceArtifactError("Model report has an invalid timezone offset.")
    if interval_minutes != 60:
        raise InferenceArtifactError("Next-hour inference requires a model trained with 60-minute observations.")
    if not isinstance(categories, dict) or not isinstance(categories.get("station_id"), list) or not isinstance(categories.get("route_id"), list):
        raise InferenceArtifactError("Model report must include station_id and route_id category vocabularies.")
    if any(not isinstance(category, (str, type(None))) for key in ("station_id", "route_id") for category in categories[key]):
        raise InferenceArtifactError("Category vocabularies may contain only strings and null values.")

    encoder = TrainingCategoryEncoder(
        station_categories=tuple(categories["station_id"]),
        route_categories=tuple(categories["route_id"]),
    )
    if len(set(encoder.station_categories)) != len(encoder.station_categories) or len(set(encoder.route_categories)) != len(encoder.route_categories):
        raise InferenceArtifactError("Category vocabularies contain duplicate identifiers.")
    expected_names = list(encoder.feature_names)

    if not isinstance(model_filename, str) or not model_filename:
        raise InferenceArtifactError("Model report does not identify a model artifact filename.")
    if not isinstance(run_id, str) or not run_id:
        raise InferenceArtifactError("Model report does not identify a model run.")
    model_path = (run_dir / model_filename).resolve()
    if model_path.parent != run_dir or not model_path.is_file():
        raise InferenceArtifactError("Model artifact must exist directly inside the model run directory.")
    booster = xgboost.Booster()
    try:
        booster.load_model(model_path)
    except xgboost.core.XGBoostError as error:
        raise InferenceArtifactError(f"Could not load XGBoost model artifact: {error}") from error

    actual_names = booster.feature_names
    if actual_names is None or list(actual_names) != expected_names:
        raise InferenceArtifactError("Saved XGBoost feature order does not match the training encoder metadata.")
    if booster.num_features() != len(expected_names):
        raise InferenceArtifactError("Saved XGBoost feature count does not match the training encoder metadata.")

    return InferenceModelBundle(
        run_directory=run_dir,
        run_id=str(run_id),
        model_filename=model_filename,
        feature_schema_version=FEATURE_SCHEMA_VERSION,
        timezone_offset_minutes=timezone_offset,
        encoder=encoder,
        booster=booster,
        model_metadata=model_meta,
    )
