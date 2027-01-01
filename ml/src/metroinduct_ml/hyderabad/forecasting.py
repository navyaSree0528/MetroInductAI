"""Strict station-entry preparation and offline XGBoost experiment wrapper.

The module reuses the existing CSV validator, quality gate, features, split,
baseline and XGBoost runner. It does not convert station entries into OD or
train-load demand and it never changes the BMRCL experiment artifacts.
"""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
import tempfile
from typing import Literal, Sequence

from metroinduct_ml.api.schemas import DatasetColumnMapping
from metroinduct_ml.data.contracts import CanonicalDemandRecord, DatasetValidationReport
from metroinduct_ml.data.loader import load_csv_text
from metroinduct_ml.data.quality_gate import DatasetQualityGate, evaluate_dataset_quality_gate
from metroinduct_ml.data.validation import validate_dataset
from metroinduct_ml.experiments.config import ExperimentConfig
from metroinduct_ml.provenance import GeographicProvenance, GeographicProvenanceError, require_mmts_provenance

HYDERABAD_TIMEZONE_OFFSET_MINUTES = 330
HYDERABAD_INTERVAL_MINUTES = 60
HYDERABAD_TARGET_MEASUREMENT = "STATION_ENTRIES"


@dataclass(frozen=True)
class HyderabadStationEntryProvenance:
    dataset_id: str
    dataset_name: str
    provider: str
    source_reference: str
    license_reference: str
    network_snapshot_reference: str
    geography: Literal["HYDERABAD"]
    transport_system: Literal["HYDERABAD_MMTS"]
    network_snapshot_system: Literal["HYDERABAD_MMTS"]
    data_origin: Literal["OBSERVED"]
    use_scope: Literal["MMTS_RESEARCH"]
    source_verification_status: Literal["UNVERIFIED", "VERIFIED"]
    verification_reference: str | None = None


@dataclass(frozen=True)
class PreparedHyderabadStationEntryDataset:
    dataset_id: str
    target_measurement: Literal["STATION_ENTRIES"]
    source_filename: str
    source_sha256: str
    provenance: HyderabadStationEntryProvenance
    validation: DatasetValidationReport
    quality_gate: DatasetQualityGate
    accepted_records: tuple[CanonicalDemandRecord, ...]
    canonical_station_ids: tuple[str, ...]
    canonical_route_ids: tuple[str, ...]
    status: Literal["READY_FOR_PROTOTYPE_TRAINING", "INSUFFICIENT_DATA", "NEEDS_REVIEW"]


class HyderabadForecastDataError(ValueError):
    """A Hyderabad dataset does not satisfy the station-entry forecast contract."""


def _validate_provenance(provenance: HyderabadStationEntryProvenance, expected_snapshot: str) -> None:
    if not isinstance(provenance, HyderabadStationEntryProvenance):
        raise TypeError("Hyderabad forecast preparation requires typed source provenance.")
    if not provenance.dataset_id.strip() or not provenance.dataset_name.strip():
        raise HyderabadForecastDataError("Dataset identity and name are required.")
    if not provenance.provider.strip() or not provenance.source_reference.strip():
        raise HyderabadForecastDataError("Provider and source reference are required for provenance.")
    if not provenance.license_reference.strip():
        raise HyderabadForecastDataError("A documented reuse/license reference is required before training.")
    try:
        require_mmts_provenance(GeographicProvenance(
            dataset_id=provenance.dataset_id,
            geography=provenance.geography,
            transport_system=provenance.transport_system,
            origin=provenance.data_origin,
            verification_status=provenance.source_verification_status,
            use_scope=provenance.use_scope,
            source_reference=provenance.source_reference,
            source_sha256=None,
        ))
    except GeographicProvenanceError as error:
        raise HyderabadForecastDataError(str(error)) from error
    if provenance.network_snapshot_system != "HYDERABAD_MMTS":
        raise HyderabadForecastDataError("HMRL GTFS is a separate network and cannot be used as an MMTS compatibility registry without a validated cross-system mapping.")
    if provenance.network_snapshot_reference != expected_snapshot:
        raise HyderabadForecastDataError("Dataset network snapshot reference does not match the selected Hyderabad MMTS snapshot.")
    if provenance.source_verification_status != "VERIFIED" or not (provenance.verification_reference or "").strip():
        raise HyderabadForecastDataError("Training requires independently reviewed provenance with a verification reference; user-declared source labels remain unverified.")


def prepare_hyderabad_station_entry_dataset(
    csv_bytes: bytes,
    *,
    source_filename: str,
    mapping: DatasetColumnMapping,
    provenance: HyderabadStationEntryProvenance,
    canonical_station_ids: Sequence[str],
    expected_network_snapshot_reference: str,
    canonical_route_ids: Sequence[str] = (),
    measurement_type: Literal["STATION_ENTRIES"] = "STATION_ENTRIES",
    config: ExperimentConfig | None = None,
) -> PreparedHyderabadStationEntryDataset:
    """Validate canonical hourly station-entry observations without filling gaps.

    This contract intentionally accepts only hourly STATION_ENTRIES. It does not
    aggregate sub-hour observations or treat absent intervals as zero. Explicit
    zero values are retained by the existing validator.
    """
    settings = config or ExperimentConfig()
    settings.validate()
    if measurement_type != HYDERABAD_TARGET_MEASUREMENT:
        raise HyderabadForecastDataError("The Hyderabad XGBoost contract accepts STATION_ENTRIES only; exits, OD and segment counts require separate targets.")
    if not isinstance(csv_bytes, bytes) or not csv_bytes:
        raise HyderabadForecastDataError("A non-empty CSV byte sequence is required.")
    if len(csv_bytes) > settings.max_upload_bytes:
        raise HyderabadForecastDataError("Hyderabad CSV exceeds the configured upload limit.")
    if settings.timezone_offset_minutes != HYDERABAD_TIMEZONE_OFFSET_MINUTES:
        raise HyderabadForecastDataError("Hyderabad forecasting uses Asia/Kolkata (UTC+05:30).")
    if settings.interval_minutes != HYDERABAD_INTERVAL_MINUTES:
        raise HyderabadForecastDataError("This model contract requires one already-hourly observation per station series and does not aggregate sub-hour rows.")
    if not isinstance(mapping, DatasetColumnMapping) or mapping.station_id is None or not mapping.station_level:
        raise HyderabadForecastDataError("Station-entry forecasting requires a station-level station_id mapping.")
    _validate_provenance(provenance, expected_network_snapshot_reference)
    station_ids = tuple(sorted({value.strip() for value in canonical_station_ids if isinstance(value, str) and value.strip()}))
    if not station_ids:
        raise HyderabadForecastDataError("A canonical station-ID registry for the matching Hyderabad MMTS snapshot is required.")

    try:
        csv_text = csv_bytes.decode("utf-8-sig", errors="strict")
    except UnicodeDecodeError as error:
        raise HyderabadForecastDataError("Hyderabad demand CSV must be UTF-8 encoded.") from error
    document = load_csv_text(csv_text, max_rows=settings.max_rows)
    measurement_columns = [header for header in document.headers if header.strip().casefold() in {"measurement_type", "measure_type", "measurement"}]
    for column in measurement_columns:
        index = document.headers.index(column)
        incompatible = sorted({row[index].strip() for row in document.rows if index < len(row) and row[index].strip() and row[index].strip().upper() != HYDERABAD_TARGET_MEASUREMENT})
        if incompatible:
            raise HyderabadForecastDataError("CSV contains incompatible measurement types in " + column + ": " + ", ".join(incompatible[:10]))
    validation, accepted, _ = validate_dataset(
        document,
        mapping,
        dataset_id=provenance.dataset_id,
        timezone_offset_minutes=HYDERABAD_TIMEZONE_OFFSET_MINUTES,
        interval_minutes=HYDERABAD_INTERVAL_MINUTES,
        dataset_name=source_filename,
    )
    unknown_ids = sorted({record.station_id for record in accepted if record.station_id not in station_ids})
    if unknown_ids:
        raise HyderabadForecastDataError("Dataset contains identifiers outside the canonical MMTS station registry: " + ", ".join(str(value) for value in unknown_ids[:20]))
    route_ids = tuple(sorted({value.strip() for value in canonical_route_ids if isinstance(value, str) and value.strip()}))
    accepted_routes = {record.route_id for record in accepted if record.route_id is not None}
    if accepted_routes and not route_ids:
        raise HyderabadForecastDataError("Route-tagged station entries require a canonical MMTS route registry.")
    unknown_routes = sorted(accepted_routes - set(route_ids))
    if unknown_routes:
        raise HyderabadForecastDataError("Dataset contains route identifiers outside the canonical MMTS route registry: " + ", ".join(unknown_routes[:20]))
    quality_gate = evaluate_dataset_quality_gate(validation)
    if quality_gate["prototype_training_eligible"]:
        status: Literal["READY_FOR_PROTOTYPE_TRAINING", "INSUFFICIENT_DATA", "NEEDS_REVIEW"] = "READY_FOR_PROTOTYPE_TRAINING"
    elif validation.validation_status != "VALID" or validation.accepted_rows == 0:
        status = "NEEDS_REVIEW"
    else:
        status = "INSUFFICIENT_DATA"
    return PreparedHyderabadStationEntryDataset(
        dataset_id=provenance.dataset_id,
        target_measurement="STATION_ENTRIES",
        source_filename=Path(source_filename).name,
        source_sha256=hashlib.sha256(csv_bytes).hexdigest(),
        provenance=provenance,
        validation=validation,
        quality_gate=quality_gate,
        accepted_records=tuple(accepted),
        canonical_station_ids=station_ids,
        canonical_route_ids=route_ids,
        status=status,
    )


def run_hyderabad_station_entry_experiment(
    csv_path: str | Path,
    *,
    mapping: DatasetColumnMapping,
    provenance: HyderabadStationEntryProvenance,
    canonical_station_ids: Sequence[str],
    expected_network_snapshot_reference: str,
    canonical_route_ids: Sequence[str] = (),
    output_directory: str | Path = "ml/experiments/hyderabad",
    config: ExperimentConfig | None = None,
) -> dict[str, object]:
    """Run a separately versioned Hyderabad-only experiment when the existing gate passes.

    Training is intentionally not triggered by this module's imports or API
    startup. A caller must explicitly invoke this offline function.
    """
    source_path = Path(csv_path).expanduser().resolve(strict=True)
    raw_bytes = source_path.read_bytes()
    settings = config or ExperimentConfig()
    prepared = prepare_hyderabad_station_entry_dataset(
        raw_bytes,
        source_filename=source_path.name,
        mapping=mapping,
        provenance=provenance,
        canonical_station_ids=canonical_station_ids,
        expected_network_snapshot_reference=expected_network_snapshot_reference,
        canonical_route_ids=canonical_route_ids,
        config=settings,
    )
    if not prepared.quality_gate["prototype_training_eligible"]:
        from metroinduct_ml.experiments.runner import PrototypeTrainingBlockedError
        reasons = list(prepared.quality_gate["reasons"])
        raise PrototypeTrainingBlockedError(reasons, gate_status=prepared.quality_gate["status"])

    domain_metadata: dict[str, object] = {
        "geography": "HYDERABAD",
        "transport_system": "HYDERABAD_MMTS",
        "data_provenance": "OBSERVED",
        "use_scope": "MMTS_RESEARCH",
        "dataset_id": prepared.dataset_id,
        "target_measurement": "STATION_ENTRIES",
        "target_unit": "passenger entries per canonical station per hour",
        "source_filename": prepared.source_filename,
        "source_sha256": prepared.source_sha256,
        "provider": prepared.provenance.provider,
        "source_reference": prepared.provenance.source_reference,
        "license_reference": prepared.provenance.license_reference,
        "source_verification_status": prepared.provenance.source_verification_status,
        "verification_reference": prepared.provenance.verification_reference,
        "network_snapshot_reference": prepared.provenance.network_snapshot_reference,
        "network_snapshot_system": prepared.provenance.network_snapshot_system,
        "timezone": "Asia/Kolkata",
        "canonical_station_ids": list(prepared.canonical_station_ids),
        "canonical_route_ids": list(prepared.canonical_route_ids),
        "operational_use_eligible": False,
        "forecast_horizon": "one hour ahead per station/route series; no recursion",
    }
    # Train on the exact bytes validated above; this avoids a source-file race.
    with tempfile.TemporaryDirectory(prefix="metroinduct-hyderabad-train-") as temporary_directory:
        from metroinduct_ml.experiments.runner import run_experiment
        snapshot_path = Path(temporary_directory) / prepared.source_filename
        snapshot_path.write_bytes(raw_bytes)
        result = run_experiment(
            snapshot_path,
            mapping,
            output_directory,
            config=settings,
            run_id_prefix="hyderabad_run_",
            training_mode="HYDERABAD_STATION_ENTRIES_EXPERIMENTAL",
            domain_metadata=domain_metadata,
        )
    report = result.get("report")
    if not isinstance(report, dict) or not isinstance(report.get("dataset"), dict):
        raise RuntimeError("Existing XGBoost runner returned an incomplete Hyderabad experiment report.")
    if report["dataset"].get("sha256") != prepared.source_sha256:
        raise RuntimeError("Training input hash differs from the validated Hyderabad dataset snapshot.")
    run_directory = Path(str(result.get("run_directory", "")))
    evaluation = report.get("hyderabad_evaluation")
    if isinstance(evaluation, dict):
        checks = evaluation.get("validation_checks")
        if not isinstance(checks, dict):
            checks = {}
            evaluation["validation_checks"] = checks
        try:
            from metroinduct_ml.inference.artifacts import load_inference_model
            bundle = load_inference_model(run_directory)
            artifact_compatible = (
                bundle.run_id == report.get("experiment", {}).get("run_id")
                and bundle.timezone_offset_minutes == HYDERABAD_TIMEZONE_OFFSET_MINUTES
                and bundle.feature_schema_version == report.get("features", {}).get("feature_schema_version")
            )
            if not artifact_compatible:
                raise RuntimeError("Loaded Hyderabad artifact does not match its report contract.")
            checks["model_artifact_compatible"] = True
        except Exception as error:
            checks["model_artifact_compatible"] = False
            evaluation["limitations"] = [*evaluation.get("limitations", []), f"Saved model artifact compatibility review failed: {type(error).__name__}."]
        evaluation["evaluation_status"] = "VALIDATED" if all(value is True for value in checks.values()) else "NEEDS_REVIEW"
        report_path = run_directory / "report.json"
        with report_path.open("w", encoding="utf-8") as stream:
            json.dump(report, stream, indent=2, ensure_ascii=False, allow_nan=False)
            stream.write("\n")
        with (run_directory / "hyderabad_evaluation.json").open("w", encoding="utf-8") as stream:
            json.dump(evaluation, stream, indent=2, ensure_ascii=False, allow_nan=False)
            stream.write("\n")
    return result


def read_hyderabad_model_report(model_run_directory: str | Path) -> dict[str, object]:
    """Load the newest-run metadata without selecting an unrelated BMRCL model."""
    run_dir = Path(model_run_directory).expanduser().resolve(strict=True)
    report_path = run_dir / "report.json"
    if not run_dir.is_dir() or run_dir.is_symlink() or not report_path.is_file() or report_path.is_symlink():
        raise HyderabadForecastDataError("Hyderabad model run must contain a local report.json file.")
    try:
        report = json.loads(report_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise HyderabadForecastDataError("Hyderabad model report is unreadable.") from error
    if not isinstance(report, dict):
        raise HyderabadForecastDataError("Hyderabad model report must be a JSON object.")
    domain = report.get("domain_metadata")
    if not isinstance(domain, dict) or domain.get("geography") != "HYDERABAD" or domain.get("transport_system") != "HYDERABAD_MMTS" or domain.get("data_provenance") != "OBSERVED" or domain.get("target_measurement") != "STATION_ENTRIES":
        raise HyderabadForecastDataError("Model artifact does not have verified Hyderabad MMTS station-entry provenance.")
    if domain.get("source_verification_status") != "VERIFIED" or not str(domain.get("verification_reference") or "").strip() or domain.get("use_scope") != "MMTS_RESEARCH":
        raise HyderabadForecastDataError("Hyderabad model artifact provenance is not independently verified for MMTS research use.")
    if domain.get("network_snapshot_system") != "HYDERABAD_MMTS":
        raise HyderabadForecastDataError("Model registry is not an MMTS snapshot; HMRL is not an MMTS compatibility mapping.")
    artifact_provenance = report.get("geographic_provenance")
    dataset = report.get("dataset")
    source_hash = dataset.get("sha256") if isinstance(dataset, dict) else None
    if not isinstance(artifact_provenance, dict) or artifact_provenance.get("geography") != "HYDERABAD" or artifact_provenance.get("transport_system") != "HYDERABAD_MMTS" or artifact_provenance.get("origin") != "OBSERVED" or artifact_provenance.get("verification_status") != "VERIFIED" or artifact_provenance.get("use_scope") != "MMTS_RESEARCH" or not isinstance(source_hash, str) or len(source_hash) != 64 or any(character not in "0123456789abcdefABCDEF" for character in source_hash) or artifact_provenance.get("source_sha256") != source_hash:
        raise HyderabadForecastDataError("Model report is missing a matching, verified geographic provenance record for its dataset hash.")
    experiment = report.get("experiment")
    configuration = report.get("configuration")
    if not isinstance(experiment, dict) or not str(experiment.get("run_id", "")).startswith("hyderabad_run_"):
        raise HyderabadForecastDataError("Model run identity does not use the isolated Hyderabad namespace.")
    if experiment.get("training_mode") != "HYDERABAD_STATION_ENTRIES_EXPERIMENTAL":
        raise HyderabadForecastDataError("Model run is not marked as a Hyderabad station-entry experiment.")
    if not isinstance(configuration, dict) or configuration.get("timezone_offset_minutes") != HYDERABAD_TIMEZONE_OFFSET_MINUTES or configuration.get("interval_minutes") != HYDERABAD_INTERVAL_MINUTES:
        raise HyderabadForecastDataError("Model training configuration does not match Hyderabad hourly local-time semantics.")
    station_ids = domain.get("canonical_station_ids")
    if not isinstance(station_ids, list) or not station_ids or any(not isinstance(value, str) or not value.strip() for value in station_ids) or len(set(station_ids)) != len(station_ids):
        raise HyderabadForecastDataError("Model report must contain unique canonical MMTS station IDs.")
    route_ids = domain.get("canonical_route_ids")
    if not isinstance(route_ids, list) or any(not isinstance(value, str) or not value.strip() for value in route_ids) or len(set(route_ids)) != len(route_ids):
        raise HyderabadForecastDataError("Model report must contain a valid canonical MMTS route registry (empty is allowed when no route mapping is used).")
    return report
