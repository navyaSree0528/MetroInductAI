import pytest

from metroinduct_ml.provenance import GeographicProvenance, GeographicProvenanceError, require_mmts_provenance, validate_geographic_provenance
from metroinduct_ml.experiments.runner import _artifact_geographic_provenance


def provenance(**overrides):
    values = {
        "dataset_id": "fixture", "geography": "HYDERABAD", "transport_system": "HYDERABAD_MMTS",
        "origin": "OBSERVED", "verification_status": "VERIFIED", "use_scope": "MMTS_RESEARCH",
        "source_reference": "test fixture", "source_sha256": None,
    }
    values.update(overrides)
    return GeographicProvenance(**values)


def test_bmrcl_mta_hmrl_and_mismatched_geographies_do_not_enter_mmts_scope():
    for value in (
        provenance(transport_system="BMRCL", geography="BENGALURU"),
        provenance(transport_system="MTA_NYC_SUBWAY", geography="NEW_YORK"),
        provenance(transport_system="HMRL", use_scope="HMRL_NETWORK_ONLY"),
    ):
        with pytest.raises(GeographicProvenanceError):
            require_mmts_provenance(value)
    with pytest.raises(GeographicProvenanceError, match="requires BENGALURU"):
        validate_geographic_provenance(provenance(transport_system="BMRCL", geography="HYDERABAD"))


def test_synthetic_is_allowed_only_for_demonstration_or_test_and_not_operational():
    synthetic = provenance(transport_system="SYNTHETIC_SCENARIO", origin="SYNTHETIC", verification_status="NOT_APPLICABLE", use_scope="DEMONSTRATION_ONLY")
    validate_geographic_provenance(synthetic)
    with pytest.raises(GeographicProvenanceError):
        require_mmts_provenance(synthetic)
    with pytest.raises(GeographicProvenanceError, match="restricted"):
        validate_geographic_provenance(provenance(origin="SYNTHETIC", use_scope="MMTS_RESEARCH"))


def test_operational_mmts_requires_verified_observed_records_and_valid_hash():
    require_mmts_provenance(provenance(use_scope="MMTS_OPERATIONAL"), operational=True)
    with pytest.raises(GeographicProvenanceError, match="independently verified"):
        require_mmts_provenance(provenance(use_scope="MMTS_OPERATIONAL", verification_status="UNVERIFIED"), operational=True)
    with pytest.raises(GeographicProvenanceError, match="SHA-256"):
        validate_geographic_provenance(provenance(source_sha256="bad"))


def test_new_model_artifact_provenance_is_explicit_and_synthetic_stays_labelled():
    digest = "a" * 64
    synthetic = _artifact_geographic_provenance({
        "dataset_id": "DATASET_03", "geography": "HYDERABAD", "transport_system": "SYNTHETIC_SCENARIO",
        "data_provenance": "SYNTHETIC", "use_scope": "DEMONSTRATION_ONLY",
    }, source_sha256=digest, run_id="synthetic-test")
    assert synthetic["geography"] == "HYDERABAD"
    assert synthetic["transport_system"] == "SYNTHETIC_SCENARIO"
    assert synthetic["origin"] == "SYNTHETIC"
    assert synthetic["use_scope"] == "DEMONSTRATION_ONLY"
    assert synthetic["source_sha256"] == digest
    unscoped = _artifact_geographic_provenance(None, source_sha256=digest, run_id="unknown-test")
    assert unscoped["geography"] == "UNKNOWN"
    assert unscoped["transport_system"] == "UNKNOWN"
