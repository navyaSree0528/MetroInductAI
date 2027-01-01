# Reproducible ablation studies

Run from the repository root using the existing ML virtual environment:

```powershell
ml/.venv/Scripts/python.exe -m metroinduct_ml.experiments.ablation `
  --csv "C:\data\station-hourly.csv" `
  --date-column Date --hour-column Hour --passenger-column Ridership `
  --station-column Station --timezone-offset-minutes 330
```

The source CSV is read only. A new unique directory under `ml/ablation_studies/` stores `report.json`; successful runs also retain each model variant's run report, feature importance and model under `model_runs/`. Missing or invalid data, or a quality gate other than `QUALITY_CHECKS_PASSED`, creates a versioned `BLOCKED` report without model training or metrics.

The study evaluates the station/route-specific hour-of-week mean, XGBoost without lag, without rolling, without calendar, and full XGBoost. Each XGBoost variant invokes the same validator and timestamp-grouped chronological split with the same config and seed. The runner checks split metadata equality. Identity one-hot features remain in each ablation; only the named numeric feature group is removed. Category encoding remains fit on training rows only. Model training and test inference durations are recorded separately. The baseline is a deterministic reference and has no XGBoost training or inference duration.

The read-only endpoint `GET /api/v1/benchmarks/ablation` returns the newest study artifact and the newest saved historical XGBoost report. Historical metrics are labeled separately and are not promoted to a newly executed study. No test targets or prediction pairs are fabricated. These are station-level Bengaluru proxy-demand experiments; they are not train-load forecasting or operational validation.
