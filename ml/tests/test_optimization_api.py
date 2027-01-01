from fastapi.testclient import TestClient

from metroinduct_ml.api.main import app


def _payload() -> dict:
    return {
        "planning_run_id": "synthetic-api-run",
        "snapshot_id": "synthetic-api-snapshot",
        "fleet_snapshot_reference": "synthetic-api-fleet-reference",
        "depot_id": "synthetic-depot",
        "period_start": "2026-12-01T02:30:00Z",
        "period_end": "2026-12-01T03:30:00Z",
        "demand": {
            "source_kind": "SYNTHETIC_SCENARIO",
            "source_label": "Synthetic API test fixture",
            "source_reference": "test://synthetic-only",
            "target_measurement": "PASSENGERS_PER_TRAIN_LOAD_WINDOW",
            "units": "passengers per train-load window",
            "provenance": "SYNTHETIC",
            "source_verification_status": "SYNTHETIC",
            "quality_status": "NOT_APPLICABLE",
            "compatible_with_train_planning": True,
            "passenger_count": 1000,
        },
        "effective_capacity_per_train": 1000,
        "required_deployment_count": 1,
        "required_standby_count": 1,
        "trains": [
            {"train_id": "T-1", "mileage_km": 10, "deployment_eligible": True, "standby_eligible": True},
            {"train_id": "T-2", "mileage_km": 20, "deployment_eligible": True, "standby_eligible": True},
            {"train_id": "T-X", "mileage_km": 1, "deployment_eligible": False, "standby_eligible": False},
        ],
        "solver": {"max_time_seconds": 1, "num_search_workers": 1, "random_seed": 42},
    }


def test_cp_sat_api_returns_typed_simulated_result() -> None:
    response = TestClient(app).post("/api/v1/optimization/cp-sat/allocate", json=_payload())
    assert response.status_code == 200
    result = response.json()
    assert result["status"] == "OPTIMAL"
    assert result["deployment_ids"] == ["T-1"]
    assert result["standby_ids"] == ["T-2"]
    assert result["unassigned_ids"] == ["T-X"]
    assert result["demand_provenance"] == "SYNTHETIC"
    assert result["source_verification_status"] == "SYNTHETIC"


def test_cp_sat_api_accepts_exact_canonical_fleet_snapshot_reference() -> None:
    payload = _payload()
    payload["fleet_snapshot_reference"] = "fleet-content-v1:" + ("x" * 500)
    response = TestClient(app).post("/api/v1/optimization/cp-sat/allocate", json=payload)
    assert response.status_code == 200
    assert response.json()["fleet_snapshot_reference"] == payload["fleet_snapshot_reference"]


def test_cp_sat_api_rejects_station_entry_forecast_without_running_solver() -> None:
    payload = _payload()
    payload["demand"]["target_measurement"] = "HOURLY_STATION_ENTRIES"
    payload["demand"]["units"] = "entries per station per hour"
    response = TestClient(app).post("/api/v1/optimization/cp-sat/allocate", json=payload)
    assert response.status_code == 422
    assert "not train loads" in response.json()["detail"]


def test_cp_sat_api_rejects_malformed_and_mismatched_snapshot_inputs() -> None:
    payload = _payload()
    payload["trains"].append(payload["trains"][0])
    response = TestClient(app).post("/api/v1/optimization/cp-sat/allocate", json=payload)
    assert response.status_code == 422
    assert "duplicate train IDs" in response.json()["detail"]

