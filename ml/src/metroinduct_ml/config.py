"""Small environment-backed configuration for local service metadata."""

from dataclasses import dataclass, field
import os
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[3]


@dataclass(frozen=True)
class Settings:
    service_name: str = "MetroInductAI ML Service"
    api_version: str = "0.1.0"
    max_upload_bytes: int = 25 * 1024 * 1024
    max_csv_rows: int = 150_000
    max_agent_request_bytes: int = 16 * 1024
    llm_provider: str = "gemini"
    llm_api_key: str | None = field(default=None, repr=False)
    llm_model: str = "gemini-3.8-flash"
    llm_timeout_seconds: float = 30.0
    forecast_predictions_directory: Path = PROJECT_ROOT / "ml" / "predictions"
    model_runs_directory: Path = PROJECT_ROOT / "ml" / "experiments"
    hyderabad_model_runs_directory: Path = PROJECT_ROOT / "ml" / "experiments" / "hyderabad"
    hyderabad_forecast_predictions_directory: Path = PROJECT_ROOT / "ml" / "predictions" / "hyderabad"
    mappo_checkpoint_path: Path = PROJECT_ROOT / "ml" / "experiments" / "marl_task5_v1" / "training" / "marl-task5-12ep-seed-41001-v1" / "episode-000001.json"


def get_settings() -> Settings:
    """Read optional metadata overrides without requiring a settings dependency."""
    max_upload_bytes = int(os.getenv("METROINDUCT_ML_MAX_UPLOAD_BYTES", str(25 * 1024 * 1024)))
    max_csv_rows = int(os.getenv("METROINDUCT_ML_MAX_CSV_ROWS", "150000"))
    max_agent_request_bytes = int(os.getenv("METROINDUCT_AGENT_MAX_REQUEST_BYTES", "16384"))
    if max_upload_bytes <= 0 or max_csv_rows <= 0 or max_agent_request_bytes <= 0:
        raise ValueError("Upload and agent request limits must be positive integers.")
    llm_timeout_seconds = float(os.getenv("METROINDUCT_LLM_TIMEOUT", "30"))
    if not 0 < llm_timeout_seconds <= 120:
        raise ValueError("LLM timeout must be greater than zero and no more than 120 seconds.")
    llm_provider = os.getenv("METROINDUCT_LLM_PROVIDER", "gemini").strip().lower()
    if llm_provider != "gemini":
        raise ValueError("METROINDUCT_LLM_PROVIDER must be 'gemini'.")
    llm_model = os.getenv("METROINDUCT_LLM_MODEL", "gemini-3.8-flash").strip()
    if not llm_model:
        raise ValueError("METROINDUCT_LLM_MODEL must not be blank.")
    llm_api_key = os.getenv("METROINDUCT_LLM_API_KEY", "").strip() or None
    predictions_directory = Path(os.getenv(
        "METROINDUCT_FORECAST_PREDICTIONS_DIR",
        str(PROJECT_ROOT / "ml" / "predictions"),
    )).expanduser()
    if not predictions_directory.is_absolute():
        predictions_directory = PROJECT_ROOT / predictions_directory
    model_runs_directory = Path(os.getenv(
        "METROINDUCT_ML_MODEL_RUNS_DIR",
        str(PROJECT_ROOT / "ml" / "experiments"),
    )).expanduser()
    if not model_runs_directory.is_absolute():
        model_runs_directory = PROJECT_ROOT / model_runs_directory
    hyderabad_model_runs_directory = Path(os.getenv(
        "METROINDUCT_HYDERABAD_MODEL_RUNS_DIR",
        str(PROJECT_ROOT / "ml" / "experiments" / "hyderabad"),
    )).expanduser()
    if not hyderabad_model_runs_directory.is_absolute():
        hyderabad_model_runs_directory = PROJECT_ROOT / hyderabad_model_runs_directory
    hyderabad_forecast_predictions_directory = Path(os.getenv(
        "METROINDUCT_HYDERABAD_PREDICTIONS_DIR",
        str(PROJECT_ROOT / "ml" / "predictions" / "hyderabad"),
    )).expanduser()
    if not hyderabad_forecast_predictions_directory.is_absolute():
        hyderabad_forecast_predictions_directory = PROJECT_ROOT / hyderabad_forecast_predictions_directory
    mappo_checkpoint_path = Path(os.getenv(
        "RAILSYNC_MAPPO_CHECKPOINT_PATH",
        str(PROJECT_ROOT / "ml" / "experiments" / "marl_task5_v1" / "training" / "marl-task5-12ep-seed-41001-v1" / "episode-000001.json"),
    )).expanduser()
    if not mappo_checkpoint_path.is_absolute():
        mappo_checkpoint_path = PROJECT_ROOT / mappo_checkpoint_path
    return Settings(
        service_name=os.getenv("METROINDUCT_ML_SERVICE_NAME", "MetroInductAI ML Service"),
        api_version=os.getenv("METROINDUCT_ML_API_VERSION", "0.1.0"),
        max_upload_bytes=max_upload_bytes,
        max_csv_rows=max_csv_rows,
        max_agent_request_bytes=max_agent_request_bytes,
        llm_provider=llm_provider,
        llm_api_key=llm_api_key,
        llm_model=llm_model,
        llm_timeout_seconds=llm_timeout_seconds,
        forecast_predictions_directory=predictions_directory.resolve(),
        model_runs_directory=model_runs_directory.resolve(),
        hyderabad_model_runs_directory=hyderabad_model_runs_directory.resolve(),
        hyderabad_forecast_predictions_directory=hyderabad_forecast_predictions_directory.resolve(),
        mappo_checkpoint_path=mappo_checkpoint_path.resolve(),
    )
