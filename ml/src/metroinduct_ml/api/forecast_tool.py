"""Read-only retrieval of completed next-hour prediction artifacts."""

import csv
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import io
import json
import math
from pathlib import Path
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from metroinduct_ml.config import Settings

TOOL_ID = "get_available_demand_forecast"
MAX_FORECAST_ROWS = 150_000
MAX_CSV_BYTES = 25 * 1024 * 1024
MAX_SUMMARY_BYTES = 1 * 1024 * 1024
MAX_RETURNED_SERIES = 10
_PREDICTION_RUN_ID = re.compile(r"^prediction_\d{8}T\d{6}Z_[0-9a-f]{8}$")
_MODEL_RUN_ID = re.compile(r"^run_\d{8}T\d{6}Z_[0-9a-f]{8}$")
_SHA256 = re.compile(r"^[0-9a-f]{64}$")


class ForecastToolError(Exception):
    """Safe, user-facing forecast retrieval error."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.safe_message = message


class ForecastToolArguments(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    view: Literal["overview", "station", "top_stations"] = "overview"
    station_id: str | None = Field(default=None, min_length=1, max_length=120)
    forecast_timestamp: str | None = Field(default=None, min_length=1, max_length=40)
    limit: int = Field(default=5, ge=1, le=MAX_RETURNED_SERIES)

    @field_validator("station_id")
    @classmethod
    def trim_station(cls, value: str | None) -> str | None:
        return value.strip() if value is not None else None

    @field_validator("forecast_timestamp")
    @classmethod
    def require_timezone_aware_timestamp(cls, value: str | None) -> str | None:
        if value is not None:
            _parse_timestamp(value, "forecast_timestamp")
        return value

    @model_validator(mode="after")
    def validate_view_arguments(self) -> "ForecastToolArguments":
        if self.view == "station" and not self.station_id:
            raise ValueError("station_id is required for station view")
        if self.view != "station" and self.station_id is not None:
            raise ValueError("station_id is supported only for station view")
        return self


@dataclass(frozen=True)
class ForecastSeries:
    station_id: str
    route_id: str | None
    latest_observed_timestamp_utc: str
    predicted_timestamp_utc: str
    predicted_timestamp_local: str
    predicted_passenger_demand: float
    raw_predicted_passenger_demand: float
    prediction_was_clipped: bool
    model_run_id: str
    model_artifact: str


@dataclass(frozen=True)
class ForecastSnapshot:
    prediction_run_id: str
    created_at_utc: str
    scope: str
    source_filename: str
    source_sha256: str
    prediction_csv_sha256: str
    validation_status: str
    total_rows_read: int
    accepted_rows: int
    rejected_rows: int
    missing_passenger_counts: int
    quality_gate_status: str
    quality_gate_metadata_available: bool
    quality_gate_minimum_coverage_percent: float | None
    observed_hourly_coverage_percent: float | None
    missing_hourly_intervals: int | None
    suspicious_count: int | None
    quality_gate_reasons: tuple[str, ...]
    timezone_offset_minutes: int
    model_run_id: str
    model_artifact: str
    feature_schema_version: str
    series_discovered: int
    series_predicted: int
    series_skipped: int
    negative_predictions_clipped_to_zero: int
    warnings: tuple[str, ...]
    series: tuple[ForecastSeries, ...]


TOOL_DECLARATION = {
    "name": TOOL_ID,
    "description": (
        "Retrieve only saved, completed next-hour passenger-demand predictions from the latest local inference run. "
        "Use overview for a summary, station for an exact station ID, or top_stations for highest predicted station/route series. "
        "Never infer unsupported stations or timestamps."
    ),
    "parameters_json_schema": {
        "type": "object",
        "properties": {
            "view": {
                "type": "string",
                "enum": ["overview", "station", "top_stations"],
                "description": "Which saved forecast view to retrieve.",
            },
            "station_id": {
                "type": "string",
                "description": "Exact station identifier from the saved forecast; required for station view.",
            },
            "forecast_timestamp": {
                "type": "string",
                "description": "Optional exact timezone-aware ISO timestamp filter; no other time is generated.",
            },
            "limit": {
                "type": "integer",
                "minimum": 1,
                "maximum": MAX_RETURNED_SERIES,
                "description": "Maximum number of station/route series to return (1–10).",
            },
        },
        "additionalProperties": False,
    },
}


def _parse_timestamp(value: str, field_name: str) -> datetime:
    try:
        parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except (AttributeError, TypeError, ValueError) as error:
        raise ValueError(f"{field_name} must be a timezone-aware ISO timestamp") from error
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        raise ValueError(f"{field_name} must include a timezone")
    return parsed.astimezone(timezone.utc)


def _timestamp_z(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _local_timestamp(value: datetime, offset_minutes: int) -> str:
    fixed_offset = timezone(timedelta(minutes=offset_minutes))
    return value.astimezone(fixed_offset).isoformat(timespec="seconds")


def _reject_json_constant(value: str) -> None:
    raise ValueError(f"Invalid JSON constant: {value}")


def _read_json(path: Path, *, maximum_bytes: int) -> dict[str, object]:
    if path.is_symlink() or path.resolve().parent != path.parent.resolve():
        raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast artifact is not a safe local file.")
    try:
        if path.stat().st_size > maximum_bytes:
            raise ForecastToolError("FORECAST_ARTIFACT_TOO_LARGE", "The saved forecast metadata exceeds the supported size limit.")
        value = json.loads(path.read_text(encoding="utf-8"), parse_constant=_reject_json_constant)
    except ForecastToolError:
        raise
    except (OSError, UnicodeDecodeError, json.JSONDecodeError, ValueError) as error:
        raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast metadata could not be read safely.") from error
    if not isinstance(value, dict):
        raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast metadata has an unsupported structure.")
    return value


def _required_mapping(value: object, name: str) -> dict[str, object]:
    if not isinstance(value, dict):
        raise ForecastToolError("FORECAST_ARTIFACT_INVALID", f"The saved forecast is missing valid {name} metadata.")
    return value


def _required_nonempty_string(value: object, name: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ForecastToolError("FORECAST_ARTIFACT_INVALID", f"The saved forecast is missing {name} metadata.")
    return value


def _required_nonnegative_int(value: object, name: str) -> int:
    if type(value) is not int or value < 0:
        raise ForecastToolError("FORECAST_ARTIFACT_INVALID", f"The saved forecast has invalid {name} metadata.")
    return value


class AvailableDemandForecastTool:
    """Select and filter the latest completed prediction run without writing files."""

    tool_id = TOOL_ID
    declaration = TOOL_DECLARATION

    def __init__(self, settings: Settings):
        self.predictions_directory = settings.forecast_predictions_directory.resolve()

    def execute(self, raw_arguments: object) -> dict[str, object]:
        try:
            arguments = ForecastToolArguments.model_validate(raw_arguments)
        except ValidationError as error:
            raise ForecastToolError("INVALID_ARGUMENTS", "The forecast request has invalid filters. No forecast was retrieved.") from error

        snapshot = self._load_latest_snapshot()
        series = list(snapshot.series)
        if arguments.forecast_timestamp is not None:
            requested_time = _timestamp_z(_parse_timestamp(arguments.forecast_timestamp, "forecast_timestamp"))
            series = [row for row in series if row.predicted_timestamp_utc == requested_time]
            if not series:
                raise ForecastToolError("FORECAST_TIMESTAMP_UNAVAILABLE", "No saved forecast is available for that timestamp.")

        if arguments.view == "station":
            requested_station = (arguments.station_id or "").casefold()
            matches = [row for row in series if row.station_id.casefold() == requested_station]
            if not matches:
                raise ForecastToolError("UNKNOWN_STATION", "No saved forecast is available for that station and timestamp.")
            matches.sort(key=lambda row: row.route_id or "")
            return self._station_result(snapshot, arguments, matches)

        if arguments.view == "top_stations":
            ranked = sorted(series, key=lambda row: (-row.predicted_passenger_demand, row.station_id.casefold(), row.route_id or ""))
            return self._top_result(snapshot, arguments, ranked)

        return self._overview_result(snapshot, arguments, series)

    def _load_latest_snapshot(self) -> ForecastSnapshot:
        root = self.predictions_directory
        if not root.exists() or not root.is_dir():
            raise ForecastToolError("NO_FORECAST_AVAILABLE", "No saved demand forecast is available.")
        try:
            directories = sorted(
                (entry for entry in root.iterdir() if _PREDICTION_RUN_ID.fullmatch(entry.name) and entry.is_dir()),
                key=lambda entry: entry.name,
                reverse=True,
            )
        except OSError as error:
            raise ForecastToolError("FORECAST_STORAGE_UNAVAILABLE", "Saved demand forecasts could not be accessed.") from error
        if not directories:
            raise ForecastToolError("NO_FORECAST_AVAILABLE", "No saved demand forecast is available.")

        # A process interruption can leave a timestamped directory before its
        # summary/CSV has been written. Such a directory is not a completed run.
        completed_directories = [
            entry for entry in directories
            if (entry / "summary.json").is_file()
            and not (entry / "summary.json").is_symlink()
            and (entry / "predictions.csv").is_file()
            and not (entry / "predictions.csv").is_symlink()
        ]
        if not completed_directories:
            raise ForecastToolError("NO_FORECAST_AVAILABLE", "No completed saved demand forecast is available.")
        run_directory = completed_directories[0]
        resolved_root = root.resolve()
        resolved_run = run_directory.resolve()
        if resolved_run.parent != resolved_root or run_directory.is_symlink():
            raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The latest saved forecast run is not a safe local directory.")
        summary_path = run_directory / "summary.json"
        summary = _read_json(summary_path, maximum_bytes=MAX_SUMMARY_BYTES)
        return self._parse_snapshot(run_directory, summary)

    def _parse_snapshot(self, run_directory: Path, summary: dict[str, object]) -> ForecastSnapshot:
        prediction_run_id = _required_nonempty_string(summary.get("prediction_run_id"), "prediction run ID")
        if prediction_run_id != run_directory.name:
            raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The prediction run ID does not match its saved folder.")
        created_at = _required_nonempty_string(summary.get("created_at_utc"), "creation timestamp")
        try:
            created_dt = _parse_timestamp(created_at, "created_at_utc")
        except ValueError as error:
            raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast has an invalid creation timestamp.") from error

        input_metadata = _required_mapping(summary.get("input"), "input")
        model_metadata = _required_mapping(summary.get("model"), "model")
        source_filename = _required_nonempty_string(input_metadata.get("source_filename"), "source filename")
        source_hash = _required_nonempty_string(input_metadata.get("sha256"), "source fingerprint")
        if Path(source_filename).name != source_filename or not _SHA256.fullmatch(source_hash):
            raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast source provenance is invalid.")
        validation_status = _required_nonempty_string(input_metadata.get("validation_status"), "source validation status")
        if validation_status not in {"VALID", "NEEDS_REVIEW"}:
            raise ForecastToolError("SOURCE_DATA_INVALID", "The saved forecast source did not pass dataset validation.")

        gate_value = input_metadata.get("quality_gate")
        if gate_value is None:
            quality_gate_status = "NEEDS_REVIEW"
            quality_gate_metadata_available = False
            quality_gate_minimum_coverage = None
            quality_gate_reasons = ("Quality-gate metadata is unavailable; dataset readiness cannot be established.",)
        elif isinstance(gate_value, dict):
            quality_gate_status = gate_value.get("status")
            quality_gate_minimum_coverage = gate_value.get("minimum_coverage_percent")
            raw_gate_reasons = gate_value.get("reasons")
            if (
                quality_gate_status not in {"BLOCKED", "NEEDS_REVIEW", "QUALITY_CHECKS_PASSED"}
                or gate_value.get("operational_use_eligible") is not False
                or type(quality_gate_minimum_coverage) not in (int, float)
                or not math.isfinite(float(quality_gate_minimum_coverage))
                or not 0 <= float(quality_gate_minimum_coverage) <= 100
                or not isinstance(raw_gate_reasons, list)
                or not all(isinstance(reason, str) for reason in raw_gate_reasons)
            ):
                raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast quality-gate metadata is invalid.")
            quality_gate_minimum_coverage = float(quality_gate_minimum_coverage)
            quality_gate_metadata_available = True
            quality_gate_reasons = tuple(raw_gate_reasons[:20])
            if validation_status == "NEEDS_REVIEW" and quality_gate_status == "QUALITY_CHECKS_PASSED":
                quality_gate_status = "NEEDS_REVIEW"
                quality_gate_reasons = (*quality_gate_reasons, "Validation and quality-gate statuses disagree; readiness remains under review.")
        else:
            raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast quality-gate metadata is invalid.")

        observed_coverage = input_metadata.get("observed_hourly_coverage_percent")
        if observed_coverage is not None and (
            type(observed_coverage) not in (int, float)
            or not math.isfinite(float(observed_coverage))
            or not 0 <= float(observed_coverage) <= 100
        ):
            raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast coverage metadata is invalid.")
        missing_intervals = input_metadata.get("missing_hourly_intervals")
        suspicious_count = input_metadata.get("suspicious_count")
        if missing_intervals is not None and (type(missing_intervals) is not int or missing_intervals < 0):
            raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast missing-interval metadata is invalid.")
        if suspicious_count is not None and (type(suspicious_count) is not int or suspicious_count < 0):
            raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast suspicious-count metadata is invalid.")

        timezone_offset = input_metadata.get("timezone_offset_minutes")
        if type(timezone_offset) is not int or abs(timezone_offset) > 840:
            raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast timezone metadata is invalid.")
        if model_metadata.get("timezone_offset_minutes") != timezone_offset:
            raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "Model and forecast timezone metadata do not match.")

        model_run_id = _required_nonempty_string(model_metadata.get("run_id"), "model run ID")
        model_artifact = _required_nonempty_string(model_metadata.get("artifact"), "model artifact")
        if not _MODEL_RUN_ID.fullmatch(model_run_id) or Path(model_artifact).name != model_artifact:
            raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved model provenance is invalid.")
        feature_schema_version = _required_nonempty_string(model_metadata.get("feature_schema_version"), "feature schema version")
        if feature_schema_version != "v1":
            raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The forecast uses an unsupported feature schema.")

        scope = _required_nonempty_string(summary.get("scope"), "prediction scope")
        if "single next-hour" not in scope or "no recursion" not in scope:
            raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast has an unsupported prediction horizon.")
        series_discovered = _required_nonnegative_int(summary.get("series_discovered"), "discovered-series count")
        series_predicted = _required_nonnegative_int(summary.get("series_predicted"), "predicted-series count")
        series_skipped = _required_nonnegative_int(summary.get("series_skipped"), "skipped-series count")
        clipped_count = _required_nonnegative_int(
            summary.get("negative_predictions_clipped_to_zero"), "clipped-prediction count"
        )
        if series_predicted + series_skipped != series_discovered or series_predicted == 0:
            raise ForecastToolError("NO_FORECAST_AVAILABLE", "The latest inference run contains no usable forecast results.")
        total_rows = _required_nonnegative_int(input_metadata.get("total_rows_read"), "source row count")
        accepted_rows = _required_nonnegative_int(input_metadata.get("accepted_rows"), "accepted row count")
        rejected_rows = _required_nonnegative_int(input_metadata.get("rejected_rows"), "rejected row count")
        missing_counts = _required_nonnegative_int(input_metadata.get("missing_passenger_counts"), "missing-count total")

        csv_name = _required_nonempty_string(summary.get("prediction_csv"), "prediction CSV filename")
        if Path(csv_name).name != csv_name:
            raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast CSV reference is invalid.")
        csv_path = run_directory / csv_name
        if csv_path.is_symlink() or csv_path.resolve().parent != run_directory.resolve():
            raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast CSV is not a safe local file.")
        try:
            prediction_bytes = csv_path.read_bytes()
        except OSError as error:
            raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The latest saved forecast data could not be read.") from error
        if len(prediction_bytes) > MAX_CSV_BYTES:
            raise ForecastToolError("FORECAST_ARTIFACT_TOO_LARGE", "The latest saved forecast exceeds the supported size limit.")
        try:
            csv_text = prediction_bytes.decode("utf-8-sig", errors="strict")
            reader = csv.DictReader(io.StringIO(csv_text, newline=""), strict=True)
            required_columns = {
                "station_id", "route_id", "latest_observed_timestamp", "predicted_timestamp",
                "predicted_passenger_demand", "raw_predicted_passenger_demand", "prediction_was_clipped",
                "model_run_id", "model_artifact",
            }
            if reader.fieldnames is None or set(reader.fieldnames) != required_columns:
                raise ValueError("unsupported forecast CSV columns")
            rows = list(reader)
        except (UnicodeDecodeError, csv.Error, ValueError) as error:
            raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast rows are malformed.") from error
        if len(rows) > MAX_FORECAST_ROWS or len(rows) != series_predicted:
            raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast row count does not match its summary.")

        forecast_series: list[ForecastSeries] = []
        identities: set[tuple[str, str | None, str]] = set()
        local_offset = timezone(timedelta(minutes=timezone_offset))
        for row in rows:
            if None in row or any(row.get(column) is None for column in required_columns):
                raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast contains incomplete rows.")
            station_id = row["station_id"].strip()
            route_id = row["route_id"].strip() or None
            if not station_id:
                raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast contains a blank station identifier.")
            try:
                observed = _parse_timestamp(row["latest_observed_timestamp"], "latest_observed_timestamp")
                predicted = _parse_timestamp(row["predicted_timestamp"], "predicted_timestamp")
                predicted_value = float(row["predicted_passenger_demand"])
                raw_value = float(row["raw_predicted_passenger_demand"])
            except (ValueError, TypeError) as error:
                raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast contains invalid timestamps or values.") from error
            if not math.isfinite(predicted_value) or not math.isfinite(raw_value) or predicted_value < 0:
                raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast contains a non-finite or negative demand value.")
            if predicted != observed + timedelta(hours=1):
                raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast timestamp does not match the one-hour inference horizon.")
            clipped_raw = row["prediction_was_clipped"].lower()
            if clipped_raw not in {"true", "false"}:
                raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast has an invalid clipping flag.")
            was_clipped = clipped_raw == "true"
            if was_clipped != (raw_value < 0) or not math.isclose(predicted_value, max(0.0, raw_value), rel_tol=1e-6, abs_tol=1e-6):
                raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast post-processing metadata is inconsistent.")
            if row["model_run_id"] != model_run_id or row["model_artifact"] != model_artifact:
                raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "A forecast row does not match its model provenance.")
            identity = (station_id.casefold(), route_id.casefold() if route_id else None, _timestamp_z(predicted))
            if identity in identities:
                raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast contains duplicate station/time results.")
            identities.add(identity)
            forecast_series.append(ForecastSeries(
                station_id=station_id,
                route_id=route_id,
                latest_observed_timestamp_utc=row["latest_observed_timestamp"],
                predicted_timestamp_utc=row["predicted_timestamp"],
                predicted_timestamp_local=predicted.astimezone(local_offset).isoformat(timespec="seconds"),
                predicted_passenger_demand=predicted_value,
                raw_predicted_passenger_demand=raw_value,
                prediction_was_clipped=was_clipped,
                model_run_id=model_run_id,
                model_artifact=model_artifact,
            ))

        warnings = summary.get("warnings", [])
        if not isinstance(warnings, list) or not all(isinstance(item, str) for item in warnings):
            raise ForecastToolError("FORECAST_ARTIFACT_INVALID", "The saved forecast warning metadata is invalid.")
        if validation_status == "NEEDS_REVIEW" and not warnings:
            warnings = ["The input dataset was marked NEEDS_REVIEW by the inference pipeline."]
        if not quality_gate_metadata_available:
            warnings = [*warnings, *quality_gate_reasons]
        if clipped_count:
            warnings = [*warnings, f"{clipped_count} negative raw model predictions were clipped to zero by the inference pipeline."]
        return ForecastSnapshot(
            prediction_run_id=prediction_run_id,
            created_at_utc=_timestamp_z(created_dt),
            scope=scope,
            source_filename=source_filename,
            source_sha256=source_hash,
            prediction_csv_sha256=hashlib.sha256(prediction_bytes).hexdigest(),
            validation_status=validation_status,
            total_rows_read=total_rows,
            accepted_rows=accepted_rows,
            rejected_rows=rejected_rows,
            missing_passenger_counts=missing_counts,
            quality_gate_status=quality_gate_status,
            quality_gate_metadata_available=quality_gate_metadata_available,
            quality_gate_minimum_coverage_percent=quality_gate_minimum_coverage,
            observed_hourly_coverage_percent=(float(observed_coverage) if observed_coverage is not None else None),
            missing_hourly_intervals=missing_intervals,
            suspicious_count=suspicious_count,
            quality_gate_reasons=quality_gate_reasons,
            timezone_offset_minutes=timezone_offset,
            model_run_id=model_run_id,
            model_artifact=model_artifact,
            feature_schema_version=feature_schema_version,
            series_discovered=series_discovered,
            series_predicted=series_predicted,
            series_skipped=series_skipped,
            negative_predictions_clipped_to_zero=clipped_count,
            warnings=tuple(warnings[:10]),
            series=tuple(forecast_series),
        )

    @staticmethod
    def _provenance(snapshot: ForecastSnapshot) -> dict[str, object]:
        return {
            "prediction_run_id": snapshot.prediction_run_id,
            "created_at_utc": snapshot.created_at_utc,
            "prediction_scope": snapshot.scope,
            "source_filename": snapshot.source_filename,
            "source_sha256": snapshot.source_sha256,
            "prediction_csv_sha256": snapshot.prediction_csv_sha256,
            "source_validation_status": snapshot.validation_status,
            "source_rows_read": snapshot.total_rows_read,
            "source_rows_accepted": snapshot.accepted_rows,
            "source_rows_rejected": snapshot.rejected_rows,
            "source_rows_missing_passenger_count": snapshot.missing_passenger_counts,
            "source_quality_gate_status": snapshot.quality_gate_status,
            "source_quality_gate_metadata_available": snapshot.quality_gate_metadata_available,
            "source_quality_gate_minimum_coverage_percent": snapshot.quality_gate_minimum_coverage_percent,
            "source_observed_hourly_coverage_percent": snapshot.observed_hourly_coverage_percent,
            "source_missing_hourly_intervals": snapshot.missing_hourly_intervals,
            "source_suspicious_count": snapshot.suspicious_count,
            "source_quality_gate_reasons": list(snapshot.quality_gate_reasons),
            "timezone_offset_minutes": snapshot.timezone_offset_minutes,
            "timezone_label": _offset_label(snapshot.timezone_offset_minutes),
            "model_run_id": snapshot.model_run_id,
            "model_artifact": snapshot.model_artifact,
            "feature_schema_version": snapshot.feature_schema_version,
            "negative_predictions_clipped_to_zero": snapshot.negative_predictions_clipped_to_zero,
            "dataset_designation": "Bengaluru BMRCL station-wise ridership proxy (project designation)",
            "dataset_identity_verified_by_pipeline": False,
        }

    @classmethod
    def _limitations(cls, snapshot: ForecastSnapshot) -> list[str]:
        limitations = [
            "Values are model predictions, not measured actual ridership.",
            "Predictions describe station-level passenger entries/demand, not train onboard occupancy, route-segment loads, or train requirements.",
            "Only this completed one-hour-ahead inference run is available; no arbitrary timestamp or multi-hour forecast is generated.",
            "The project designates this source as Bengaluru BMRCL proxy data, not Hyderabad Metro; the inference metadata records source filename and hash but does not independently verify dataset identity.",
            "Prediction artifacts are local files and are not cryptographically signed by the inference pipeline.",
        ]
        if snapshot.validation_status == "NEEDS_REVIEW":
            limitations.append("The source dataset was marked NEEDS_REVIEW; its recorded data-quality warnings are included.")
        return limitations

    @staticmethod
    def _series_payload(row: ForecastSeries) -> dict[str, object]:
        return {
            "station_id": row.station_id,
            "route_id": row.route_id,
            "latest_observed_timestamp_utc": row.latest_observed_timestamp_utc,
            "predicted_timestamp_utc": row.predicted_timestamp_utc,
            "predicted_timestamp_local": row.predicted_timestamp_local,
            "predicted_passenger_demand": row.predicted_passenger_demand,
            "raw_predicted_passenger_demand": row.raw_predicted_passenger_demand,
            "prediction_was_clipped": row.prediction_was_clipped,
        }

    def _station_result(
        self, snapshot: ForecastSnapshot, arguments: ForecastToolArguments, matches: list[ForecastSeries]
    ) -> dict[str, object]:
        limited = matches[:arguments.limit]
        return {
            "view": "station",
            "provenance": self._provenance(snapshot),
            "station_id": limited[0].station_id,
            "matching_series_count": len(matches),
            "forecasts": [self._series_payload(row) for row in limited],
            "truncated": len(matches) > len(limited),
            "warnings": list(snapshot.warnings),
            "limitations": self._limitations(snapshot),
        }

    def _top_result(
        self, snapshot: ForecastSnapshot, arguments: ForecastToolArguments, ranked: list[ForecastSeries]
    ) -> dict[str, object]:
        limited = ranked[:arguments.limit]
        return {
            "view": "top_stations",
            "provenance": self._provenance(snapshot),
            "available_series_count": len(ranked),
            "returned_series_count": len(limited),
            "ranking_unit": "station/route series; no route aggregation is performed",
            "forecasts": [self._series_payload(row) for row in limited],
            "truncated": len(ranked) > len(limited),
            "warnings": list(snapshot.warnings),
            "limitations": self._limitations(snapshot),
        }

    def _overview_result(
        self, snapshot: ForecastSnapshot, arguments: ForecastToolArguments, series: list[ForecastSeries]
    ) -> dict[str, object]:
        if not series:
            raise ForecastToolError("NO_FORECAST_AVAILABLE", "No saved forecast rows are available for that filter.")
        values = [row.predicted_passenger_demand for row in series]
        forecast_times = sorted({row.predicted_timestamp_utc for row in series})
        ranked = sorted(series, key=lambda row: (-row.predicted_passenger_demand, row.station_id.casefold(), row.route_id or ""))
        top = ranked[:min(arguments.limit, 5)]
        return {
            "view": "overview",
            "provenance": self._provenance(snapshot),
            "summary": {
                "station_route_series_count": len(series),
                "unique_station_count": len({row.station_id.casefold() for row in series}),
                "forecast_timestamp_count": len(forecast_times),
                "forecast_timestamps_utc": forecast_times[:MAX_RETURNED_SERIES],
                "station_series_prediction_min": min(values),
                "station_series_prediction_mean": sum(values) / len(values),
                "station_series_prediction_max": max(values),
                "unit": "predicted passenger entries per station/route series for one hour",
                "sum_as_system_demand": False,
            },
            "highest_predicted_series": [self._series_payload(row) for row in top],
            "truncated_timestamps": len(forecast_times) > MAX_RETURNED_SERIES,
            "warnings": list(snapshot.warnings),
            "limitations": self._limitations(snapshot),
        }


def _offset_label(offset_minutes: int) -> str:
    sign = "+" if offset_minutes >= 0 else "-"
    absolute = abs(offset_minutes)
    return f"UTC{sign}{absolute // 60:02d}:{absolute % 60:02d}"
