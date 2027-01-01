"""Small deterministic parity check against the existing TypeScript implementation."""

from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import shutil
import subprocess

import pytest

from metroinduct_ml.evaluation.baseline import evaluate_hour_of_week_baseline
from metroinduct_ml.evaluation.splitting import split_chronologically
from metroinduct_ml.features.pipeline import generate_features
from metroinduct_ml.data.contracts import CanonicalDemandRecord


ROOT = Path(__file__).resolve().parents[2]
NODE = shutil.which("node")
TSX = ROOT / "node_modules" / ".bin" / "tsx.cmd"


@pytest.mark.skipif(not NODE or not TSX.exists(), reason="Node.js and installed tsx are required for TypeScript parity")
def test_chronological_split_and_baseline_match_typescript_on_fixed_fixture() -> None:
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    records = []
    ts_rows = []
    for hour in range(24 * 28):
        instant = start + timedelta(hours=hour)
        actual = float((hour * 17) % 211)
        stamp = instant.isoformat(timespec="milliseconds").replace("+00:00", "Z")
        source_row = hour + 2
        records.append(CanonicalDemandRecord(
            source_row=source_row,
            timestamp_utc=stamp,
            passenger_count=actual,
            station_id="Central",
            route_id="Blue",
            data_source="fixture",
            raw_timestamp=stamp,
            raw_date="",
            raw_hour="",
            raw_values={},
        ))
        ts_rows.append({
            "recordId": f"fixture-{source_row}",
            "timestamp": stamp,
            "passengerCount": actual,
            "stationId": "Central",
            "routeId": "Blue",
            "dataSource": "fixture",
            "dataProvenance": "OBSERVED",
            "dataQualityStatus": "VALID",
            "sourceRow": source_row,
            "rawValues": {},
        })

    feature_records = generate_features(records, timezone_offset_minutes=330).records
    split = split_chronologically(feature_records)
    python_eval = evaluate_hour_of_week_baseline(
        split.train + split.validation,
        split.test,
        timezone_offset_minutes=330,
    )

    script = r"""
      import { analyzeDemandDataset } from './src/services/demandDatasetAnalysis.ts';
      let input = '';
      for await (const chunk of process.stdin) input += chunk;
      const records = JSON.parse(input);
      const analysis = analyzeDemandDataset(records, undefined, { timeZoneOffsetMinutes: 330 });
      process.stdout.write(JSON.stringify({ baseline: analysis.baselineEvaluation }));
    """
    completed = subprocess.run(
        [NODE, "--import", "tsx", "--input-type=module", "-e", script],
        cwd=ROOT,
        input=json.dumps(ts_rows),
        text=True,
        capture_output=True,
        check=True,
        timeout=90,
    )
    baseline = json.loads(completed.stdout)["baseline"]

    assert baseline["trainRecordCount"] == len(split.train)
    assert baseline["validationRecordCount"] == len(split.validation)
    assert baseline["testRecordCount"] == len(split.test)
    assert baseline["trainEnd"] == split.metadata.train.end_timestamp
    assert baseline["validationEnd"] == split.metadata.validation.end_timestamp
    assert baseline["testStart"] == split.metadata.test.start_timestamp
    ts_predictions = {int(row["recordId"].split("-")[1]): row for row in baseline["predictions"]}
    python_predictions = {row.source_row: row for row in python_eval.predictions if row.prediction is not None}
    assert ts_predictions.keys() == python_predictions.keys()
    for source_row, ts_row in ts_predictions.items():
        py_row = python_predictions[source_row]
        assert py_row.timestamp_utc == ts_row["timestamp"]
        assert py_row.actual == pytest.approx(ts_row["actual"])
        assert py_row.prediction == pytest.approx(ts_row["predicted"])
        assert py_row.training_samples_for_pattern == ts_row["trainingSamplesForPattern"]
    assert python_eval.summary.metrics.mae == pytest.approx(baseline["mae"])
    assert python_eval.summary.metrics.rmse == pytest.approx(baseline["rmse"])
    assert python_eval.summary.metrics.wape_percent == pytest.approx(baseline["wapePercent"])
    assert python_eval.summary.metrics.mape_percent == pytest.approx(baseline["mapePercent"])
