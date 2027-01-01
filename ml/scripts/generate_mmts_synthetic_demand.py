"""Generate and validate the three Dataset 03 synthetic MMTS tables."""

from pathlib import Path
import argparse

from metroinduct_ml.mmts_synthetic.dataset import generate_dataset


ROOT = Path(__file__).resolve().parents[2]
DEFAULT_CONFIG = ROOT / "ml" / "config" / "mmts_synthetic_demand_v1.json"
DEFAULT_OUTPUT = ROOT / "data" / "processed" / "passenger_demand" / "synthetic"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()
    summary = generate_dataset(ROOT, args.config.resolve(), args.output.resolve())
    print(f"Dataset 03 generated: {summary['station_hour_records']} station-hour, {summary['od_records']} OD, {summary['section_load_records']} section-load records")
    print(f"Output: {args.output.resolve()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

