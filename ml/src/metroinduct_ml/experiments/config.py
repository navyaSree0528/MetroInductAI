"""Conservative, deterministic first-experiment defaults."""

from dataclasses import dataclass, field


@dataclass(frozen=True)
class ExperimentConfig:
    timezone_offset_minutes: int = 330
    interval_minutes: int = 60
    train_proportion: float = 0.70
    validation_proportion: float = 0.15
    test_proportion: float = 0.15
    random_seed: int = 42
    max_rows: int = 150_000
    max_upload_bytes: int = 25 * 1024 * 1024
    xgboost_parameters: dict[str, object] = field(default_factory=lambda: {
        "objective": "reg:squarederror",
        "eval_metric": "rmse",
        "n_estimators": 500,
        "learning_rate": 0.05,
        "max_depth": 6,
        "min_child_weight": 5,
        "subsample": 0.8,
        "colsample_bytree": 0.8,
        "reg_lambda": 1.0,
        "tree_method": "hist",
        "random_state": 42,
        "n_jobs": 1,
        "early_stopping_rounds": 30,
    })

    def validate(self) -> None:
        if type(self.timezone_offset_minutes) is not int or abs(self.timezone_offset_minutes) > 840:
            raise ValueError("timezone_offset_minutes must be a whole-minute offset within 14 hours.")
        if type(self.interval_minutes) is not int or not 1 <= self.interval_minutes <= 1440:
            raise ValueError("interval_minutes must be an integer from 1 to 1440.")
        if self.max_rows < 1 or self.max_upload_bytes < 1:
            raise ValueError("CSV size limits must be positive.")
