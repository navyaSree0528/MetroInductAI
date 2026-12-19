from fastapi.testclient import TestClient

from metroinduct_ml.api.main import app


def test_health_endpoint_returns_expected_structure_and_status_code() -> None:
    response = TestClient(app).get("/api/v1/health")

    assert response.status_code == 200
    assert response.json() == {
        "status": "healthy",
        "service": "MetroInductAI ML Service",
        "version": "0.1.0",
    }
