"""Typed geographic and transport-system provenance for datasets and artifacts."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

GeographicRegion = Literal["HYDERABAD", "BENGALURU", "NEW_YORK", "MULTI_REGION", "UNKNOWN"]
TransportSystem = Literal["HYDERABAD_MMTS", "HMRL", "BMRCL", "MTA_NYC_SUBWAY", "SYNTHETIC_SCENARIO", "UNKNOWN"]
DataOrigin = Literal["OBSERVED", "HISTORICAL_DOCUMENT", "SYNTHETIC", "IMPORTED", "MODEL_OUTPUT", "UNKNOWN"]
UseScope = Literal["MMTS_RESEARCH", "MMTS_OPERATIONAL", "HMRL_NETWORK_ONLY", "EXTERNAL_RESEARCH", "DEMONSTRATION_ONLY", "TEST_ONLY"]


@dataclass(frozen=True)
class GeographicProvenance:
    dataset_id: str
    geography: GeographicRegion
    transport_system: TransportSystem
    origin: DataOrigin
    verification_status: Literal["VERIFIED", "UNVERIFIED", "NOT_APPLICABLE"]
    use_scope: UseScope
    source_reference: str | None
    source_sha256: str | None


class GeographicProvenanceError(ValueError):
    """A source or artifact provenance declaration is missing or incompatible."""


_SYSTEM_GEOGRAPHY: dict[str, str] = {
    "HYDERABAD_MMTS": "HYDERABAD",
    "HMRL": "HYDERABAD",
    "BMRCL": "BENGALURU",
    "MTA_NYC_SUBWAY": "NEW_YORK",
}


def validate_geographic_provenance(provenance: GeographicProvenance) -> None:
    if not provenance.dataset_id.strip():
        raise GeographicProvenanceError("A dataset or artifact identity is required.")
    expected = _SYSTEM_GEOGRAPHY.get(provenance.transport_system)
    if expected and provenance.geography != expected:
        raise GeographicProvenanceError(f"{provenance.transport_system} requires {expected} geographic scope.")
    if provenance.source_sha256 is not None and (
        len(provenance.source_sha256) != 64
        or any(character not in "0123456789abcdefABCDEF" for character in provenance.source_sha256)
    ):
        raise GeographicProvenanceError("Source SHA-256 must be 64 hexadecimal characters.")
    if provenance.origin == "SYNTHETIC" and provenance.use_scope not in {"DEMONSTRATION_ONLY", "TEST_ONLY"}:
        raise GeographicProvenanceError("Synthetic data is restricted to demonstration or test scope.")


def require_mmts_provenance(provenance: GeographicProvenance, *, operational: bool = False) -> None:
    validate_geographic_provenance(provenance)
    if provenance.transport_system != "HYDERABAD_MMTS" or provenance.geography != "HYDERABAD":
        raise GeographicProvenanceError("Hyderabad MMTS is required; HMRL, BMRCL, MTA and unknown sources are excluded.")
    allowed = {"MMTS_RESEARCH", "MMTS_OPERATIONAL"} if operational else {"MMTS_RESEARCH"}
    if provenance.use_scope not in allowed:
        raise GeographicProvenanceError("The dataset use scope is not allowed in this MMTS workflow.")
    if operational and (provenance.origin != "OBSERVED" or provenance.verification_status != "VERIFIED"):
        raise GeographicProvenanceError("Operational MMTS use requires independently verified observed data.")
