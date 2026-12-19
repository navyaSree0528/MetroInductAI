"""Read-only retrieval of saved evaluation and ablation artifacts."""

import json
import math
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from metroinduct_ml.api.routes.benchmarks import get_ablation_benchmarks

TOOL_ID = "get_model_evaluation_benchmarks"
MAX_OUTPUT_BYTES = 32 * 1024


class StrictArguments(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    scope: Literal["latest_saved"]


class BenchmarkToolError(Exception):
    def __init__(self, code: str, safe_message: str):
        super().__init__(safe_message)
        self.code = code
        self.safe_message = safe_message


def _metric_summary(value: object, test_rows: int) -> dict[str, object]:
    if not isinstance(value, dict) or value.get("evaluation_row_count") != test_rows:
        raise ValueError("Saved evaluation metrics do not match the test row count.")
    result: dict[str, object] = {"evaluation_row_count": test_rows}
    for key in ("mae", "rmse", "wape_percent", "mape_percent"):
        item = value.get(key)
        if item is not None and (not isinstance(item, (int, float)) or isinstance(item, bool) or not math.isfinite(item) or item < 0):
            raise ValueError("Saved evaluation metrics contain an invalid value.")
        result[key] = item
    for key in ("mape_zero_target_exclusion_count", "mape_evaluation_row_count"):
        item = value.get(key)
        if type(item) is not int or item < 0:
            raise ValueError("Saved evaluation metrics have invalid MAPE counts.")
        result[key] = item
    if result["mape_zero_target_exclusion_count"] + result["mape_evaluation_row_count"] != test_rows:
        raise ValueError("Saved MAPE counts do not match the test row count.")
    return result


class BenchmarkMetrics(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    evaluation_row_count: int = Field(ge=1)
    mae: float | None = Field(ge=0)
    rmse: float | None = Field(ge=0)
    wape_percent: float | None = Field(ge=0)
    mape_percent: float | None = Field(ge=0)
    mape_zero_target_exclusion_count: int = Field(ge=0)
    mape_evaluation_row_count: int = Field(ge=0)

    @field_validator("mae", "rmse", "wape_percent", "mape_percent")
    @classmethod
    def finite_metric(cls, value: float | None) -> float | None:
        if value is not None and not math.isfinite(value):
            raise ValueError("metric must be finite")
        return value


def _tool_declaration() -> dict[str, object]:
    return {
        "name": TOOL_ID,
        "description": (
            "Retrieve saved historical model evaluation and reproducible ablation-study statuses from local artifacts. "
            "This does not train a model or create a forecast. Identify historical results as saved, preserve NEEDS_REVIEW "
            "and BLOCKED statuses, and explain the Bengaluru station-entry proxy scope."
        ),
        "parameters_json_schema": {
            "type": "object",
            "properties": {"scope": {"type": "string", "enum": ["latest_saved"]}},
            "required": ["scope"],
            "additionalProperties": False,
        },
    }


class ModelEvaluationBenchmarkTool:
    """Expose only validated summary fields from local saved benchmark artifacts."""

    tool_id = TOOL_ID
    declaration = _tool_declaration()

    def execute(self, raw_arguments: object) -> dict[str, object]:
        try:
            StrictArguments.model_validate(raw_arguments)
            artifacts = get_ablation_benchmarks()
        except ValidationError as error:
            raise BenchmarkToolError("INVALID_ARGUMENTS", "Benchmark retrieval arguments were invalid. No artifact was read.") from error
        except Exception as error:
            raise BenchmarkToolError("BENCHMARK_STORAGE_UNAVAILABLE", "Saved model evaluation artifacts could not be read.") from error

        historical_raw = artifacts.get("historical_run")
        historical: dict[str, object] | None = None
        if historical_raw is not None:
            if not isinstance(historical_raw, dict):
                raise BenchmarkToolError("BENCHMARK_ARTIFACT_INVALID", "Saved model evaluation metadata is invalid.")
            try:
                rows = historical_raw["test_row_count"]
                if type(rows) is not int or rows <= 0:
                    raise ValueError("Invalid test row count.")
                baseline = _metric_summary(historical_raw["baseline_metrics"], rows)
                xgboost = _metric_summary(historical_raw["xgboost_metrics"], rows)
                source_hash = historical_raw["source_sha256"]
                if not isinstance(source_hash, str) or len(source_hash) != 64 or any(ch not in "0123456789abcdef" for ch in source_hash):
                    raise ValueError("Invalid source hash.")
                coverage = historical_raw["coverage_percent"]
                if not isinstance(coverage, (int, float)) or isinstance(coverage, bool) or not math.isfinite(coverage) or not 0 <= coverage <= 100:
                    raise ValueError("Invalid coverage.")
                if historical_raw["validation_status"] not in {"VALID", "NEEDS_REVIEW"}:
                    raise ValueError("Invalid validation status.")
                for key in ("run_id", "created_at_utc", "source_filename", "model_version", "test_start", "test_end"):
                    if not isinstance(historical_raw[key], str) or not historical_raw[key]:
                        raise ValueError("Missing evaluation provenance.")
                historical = {
                    "run_id": historical_raw["run_id"],
                    "created_at_utc": historical_raw["created_at_utc"],
                    "source": {
                        "filename": historical_raw["source_filename"],
                        "sha256": source_hash,
                        "dataset_designation": "Bengaluru BMRCL station-wise ridership proxy (project designation)",
                        "identity_verified_by_pipeline": False,
                        "validation_status": historical_raw["validation_status"],
                        "coverage_percent": float(coverage),
                    },
                    "model_version": historical_raw["model_version"],
                    "test_period": {"start_utc": historical_raw["test_start"], "end_utc": historical_raw["test_end"], "row_count": rows},
                    "baseline_method": "station_route_specific_hour_of_week_mean",
                    "baseline_metrics": baseline,
                    "xgboost_metrics": xgboost,
                    "same_test_rows": True,
                }
            except (KeyError, TypeError, ValueError) as error:
                raise BenchmarkToolError("BENCHMARK_ARTIFACT_INVALID", "Saved model evaluation metadata is incomplete or invalid.") from error

        study_raw = artifacts.get("study")
        study: dict[str, object] | None = None
        if isinstance(study_raw, dict):
            study_meta = study_raw.get("study")
            dataset = study_raw.get("dataset")
            rows = study_raw.get("experiments")
            split = study_raw.get("split")
            test_split = split.get("test") if isinstance(split, dict) else None
            test_rows = test_split.get("row_count") if isinstance(test_split, dict) else None
            if isinstance(study_meta, dict) and isinstance(dataset, dict) and isinstance(rows, list):
                if study_meta.get("status") not in {"BLOCKED", "COMPLETED"}:
                    raise BenchmarkToolError("BENCHMARK_ARTIFACT_INVALID", "Saved ablation status is invalid.")
                dataset_hash = dataset.get("sha256")
                if dataset_hash is not None and (not isinstance(dataset_hash, str) or len(dataset_hash) != 64 or any(ch not in "0123456789abcdef" for ch in dataset_hash)):
                    raise BenchmarkToolError("BENCHMARK_ARTIFACT_INVALID", "Saved ablation source fingerprint is invalid.")
                experiment_rows: list[dict[str, object]] = []
                allowed_names = {"baseline", "xgboost_without_lag", "xgboost_without_rolling", "xgboost_without_calendar", "xgboost_full"}
                for row in rows:
                    if not isinstance(row, dict) or row.get("name") not in allowed_names or row.get("status") not in {"BLOCKED", "COMPLETED"}:
                        raise BenchmarkToolError("BENCHMARK_ARTIFACT_INVALID", "Saved ablation experiment metadata is invalid.")
                    groups = row.get("feature_groups", [])
                    if not isinstance(groups, list) or any(group not in {"calendar", "lag", "rolling"} for group in groups):
                        raise BenchmarkToolError("BENCHMARK_ARTIFACT_INVALID", "Saved ablation feature metadata is invalid.")
                    row_metrics = row.get("metrics")
                    if row["status"] == "COMPLETED":
                        if type(test_rows) is not int or test_rows < 1:
                            raise BenchmarkToolError("BENCHMARK_ARTIFACT_INVALID", "Saved ablation test split metadata is missing.")
                        try:
                            row_metrics = _metric_summary(row_metrics, test_rows)
                        except (KeyError, TypeError, ValueError) as error:
                            raise BenchmarkToolError("BENCHMARK_ARTIFACT_INVALID", "Saved ablation metrics are incomplete or invalid.") from error
                    elif row_metrics is not None:
                        raise BenchmarkToolError("BENCHMARK_ARTIFACT_INVALID", "Blocked ablations must not contain metrics.")
                    experiment_rows.append({
                        "name": row["name"], "status": row["status"],
                        "feature_groups": groups, "metrics": row_metrics,
                        "training_duration_seconds": row.get("training_duration_seconds"),
                        "inference_duration_seconds": row.get("inference_duration_seconds"),
                    })
                study = {
                    "study_id": study_meta.get("study_id"),
                    "created_at_utc": study_meta.get("created_at_utc"),
                    "status": study_meta.get("status"),
                    "dataset_quality_gate_status": dataset.get("quality_gate_status"),
                    "dataset_source_filename": dataset.get("source_filename"),
                    "dataset_sha256": dataset_hash,
                    "test_row_count": test_rows,
                    "reason_count": len(study_raw.get("reasons", [])) if isinstance(study_raw.get("reasons"), list) else 0,
                    "experiments": experiment_rows,
                }

        result: dict[str, object] = {
            "status": "AVAILABLE" if historical is not None or study is not None else "NOT_AVAILABLE",
            "historical_evaluation": historical,
            "latest_ablation_study": study,
            "limitations": [
                "Saved historical evaluation is not a newly run experiment or a current forecast.",
                "The source is designated Bengaluru station-level passenger entries, not Hyderabad demand or train onboard occupancy.",
                "The evaluation dataset is not operationally ready when its metadata reports NEEDS_REVIEW; results do not establish operational fitness.",
                "No actual-versus-predicted test pairs are stored in the historical report.",
            ],
        }
        try:
            if len(json.dumps(result, ensure_ascii=False, allow_nan=False).encode("utf-8")) > MAX_OUTPUT_BYTES:
                raise BenchmarkToolError("BENCHMARK_RESULT_TOO_LARGE", "Saved benchmark summary exceeds the supported response size.")
            if historical is not None:
                for key in ("baseline_metrics", "xgboost_metrics"):
                    BenchmarkMetrics.model_validate(historical[key])
        except (TypeError, ValueError, ValidationError) as error:
            raise BenchmarkToolError("BENCHMARK_ARTIFACT_INVALID", "Saved benchmark summary failed response validation.") from error
        return result
