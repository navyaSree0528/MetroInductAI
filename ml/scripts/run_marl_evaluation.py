"""Compare held-out MAPPO, deterministic, rule-based, and CP-SAT proposals on the TS simulator."""

from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path
import shutil
import sys
from typing import Any

ML_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ML_ROOT / "src"))

from metroinduct_ml.marl.bridge import TypeScriptMarlEnvironmentClient  # noqa: E402
from metroinduct_ml.marl.checkpoints import CheckpointStore  # noqa: E402
from metroinduct_ml.marl.evaluation import (aggregate_episode_metrics, evaluate_deterministic_episode,
                                            evaluate_cp_sat_episode, evaluate_learned_episode,
                                            paired_algorithm_comparison, paired_policy_seed_comparison)  # noqa: E402
from metroinduct_ml.marl.mappo import MAPPONetworks, load_mappo_checkpoint, make_mappo_policies  # noqa: E402
from metroinduct_ml.marl.episode import PolicyPair  # noqa: E402
from metroinduct_ml.marl.scenarios import FLEET_PROFILES, apply_fleet_profile  # noqa: E402


def read_json(path: Path) -> Any:
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def write_svg_lines(path: Path, title: str, series: dict[str, list[float]]) -> None:
    width, height = 900, 420
    colors = ["#1d4ed8", "#0f766e", "#c2410c", "#7c3aed"]
    pieces = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">',
              '<rect width="100%" height="100%" fill="#fff"/>',
              f'<text x="38" y="36" font-size="20" font-family="Arial" fill="#172554">{title}</text>']
    names = list(series)
    panel_height = 320 / max(1, len(names))
    for row, name in enumerate(names):
        values = series[name]
        top = 65 + row * panel_height
        pieces.append(f'<text x="38" y="{top + 18:.1f}" font-size="13" font-family="Arial" fill="#334155">{name}</text>')
        pieces.append(f'<line x1="230" y1="{top + 28:.1f}" x2="850" y2="{top + 28:.1f}" stroke="#cbd5e1"/>')
        if values:
            low, high = min(values), max(values)
            span = high - low or 1.0
            points = []
            for index, value in enumerate(values):
                x = 230 + (620 * index / max(1, len(values) - 1))
                y = top + 25 - 38 * (value - low) / span
                points.append(f"{x:.1f},{y:.1f}")
            pieces.append(f'<polyline fill="none" stroke="{colors[row % len(colors)]}" stroke-width="2.5" points="{" ".join(points)}"/>')
            pieces.append(f'<text x="855" y="{top + 16:.1f}" font-size="12" font-family="Arial" fill="#475569">{values[-1]:.4g}</text>')
    pieces.append('<text x="230" y="405" font-size="12" font-family="Arial" fill="#64748b">Training episode</text></svg>')
    path.write_text("".join(pieces), encoding="utf-8")


def write_comparison_svg(path: Path, summaries: dict[str, dict[str, Any]]) -> None:
    metrics = ["demand_coverage_mean_compatible_periods", "mean_demand_shortfall_passengers_per_load_window",
               "deployment_shortage_total", "standby_shortage_total",
               "mean_deployment_utilization", "mean_standby_utilization",
               "mean_total_selected_fleet_utilization", "mean_shared_reward", "eligibility_violations"]
    width, height = 960, 500
    pieces = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">',
              '<rect width="100%" height="100%" fill="#fff"/>',
              '<text x="32" y="35" font-size="20" font-family="Arial" fill="#172554">Held-out episode means by approach (each metric panel has its own scale)</text>']
    names = list(summaries)
    colors = ["#64748b", "#2563eb", "#0f766e"]
    row_height = 60
    for row, metric in enumerate(metrics):
        top = 64 + row * row_height
        values = [summaries[name].get(metric) for name in names]
        nums = [float(v) for v in values if isinstance(v, (int, float))]
        maximum = max(nums, default=0) or 1.0
        label = metric.replace("_", " ")
        pieces.append(f'<text x="32" y="{top + 16}" font-size="12" font-family="Arial" fill="#334155">{label}</text>')
        for index, (name, value) in enumerate(zip(names, values, strict=True)):
            x = 345 + index * 195
            bar_width = 130 * (float(value) / maximum) if isinstance(value, (int, float)) else 0
            pieces.append(f'<rect x="{x}" y="{top + 22}" width="{bar_width:.2f}" height="15" rx="3" fill="{colors[index % len(colors)]}"/>')
            shown = f"{float(value):.4g}" if isinstance(value, (int, float)) else "n/a"
            pieces.append(f'<text x="{x}" y="{top + 54}" font-size="11" font-family="Arial" fill="#475569">{name}: {shown}</text>')
    pieces.append('</svg>')
    path.write_text("".join(pieces), encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--episode-template", type=Path, required=True)
    parser.add_argument("--checkpoint", type=Path, action="append", required=True,
                        help="Validation-selected checkpoint for a training seed; provide one per independent run")
    parser.add_argument("--evaluation-config", type=Path, required=True,
                        help="JSON: scenarios, seeds and evaluation run ID")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.output.exists():
        parser.error(f"Refusing to overwrite evaluation output: {args.output}")
    template = read_json(args.episode_template)
    eval_config = read_json(args.evaluation_config)
    if not isinstance(template, dict) or not isinstance(eval_config, dict):
        parser.error("Template and evaluation config must contain JSON objects.")
    checkpoint_runs: list[dict[str, Any]] = []
    for checkpoint_path in args.checkpoint:
        checkpoint_path = checkpoint_path.resolve()
        training = read_json(checkpoint_path.parent / "training_metrics.json")
        if not isinstance(training, dict) or not isinstance(training.get("episodes"), list) or not training["episodes"]:
            parser.error(f"Training metrics are missing or malformed beside checkpoint: {checkpoint_path.name}")
        best_checkpoint = training.get("best_checkpoint")
        if isinstance(best_checkpoint, dict) and isinstance(best_checkpoint.get("path"), str):
            if Path(best_checkpoint["path"]).resolve() != checkpoint_path.resolve():
                parser.error(f"Checkpoint is not the validation-selected best checkpoint for run: {checkpoint_path.name}")
        checkpoint_file = read_json(checkpoint_path)
        checkpoint_sha256 = checkpoint_file.get("sha256") if isinstance(checkpoint_file, dict) else None
        checkpoint_store = CheckpointStore(checkpoint_path.parents[1])
        checkpoint_document = checkpoint_store.load(checkpoint_path)
        checkpoint_config = checkpoint_document.get("configuration", {})
        networks = MAPPONetworks(int(checkpoint_config.get("base_seed", 0)))
        load_mappo_checkpoint(checkpoint_store, checkpoint_path,
                              expected_environment_version=str(training["environment_version"]), networks=networks)
        learned = make_mappo_policies(networks, deterministic=True)
        policy_pair = PolicyPair(learned.service, learned.fleet)
        checkpoint_runs.append({"document": checkpoint_document, "sha256": checkpoint_sha256,
                                "training": training, "policies": policy_pair,
                                "base_seed": checkpoint_config["base_seed"]})
    if len({run["training"]["episode_template_sha256"] for run in checkpoint_runs}) != 1:
        parser.error("Training runs do not share one exact episode-template hash.")
    scenarios = eval_config.get("scenarios")
    seeds = eval_config.get("seeds")
    fleet_profiles = eval_config.get("fleet_profiles", ["FULL_FLEET"])
    if (not isinstance(scenarios, list) or not scenarios or any(s not in {"BASELINE", "SURGE"} for s in scenarios)
            or not isinstance(seeds, list) or not seeds or any(type(s) is not int or s < 0 for s in seeds)
            or not isinstance(fleet_profiles, list) or not fleet_profiles
            or any(profile not in FLEET_PROFILES for profile in fleet_profiles)):
        parser.error("Evaluation config must declare supported demand scenarios, fleet profiles, and non-negative integer seeds.")

    node = shutil.which("node")
    repository_root = Path(__file__).resolve().parents[2]
    bridge = repository_root / "src" / "services" / "marlTrainingBridge.ts"
    if not node or not (repository_root / "node_modules" / "tsx").exists():
        parser.error("Node.js and repository-local tsx are required for the existing TypeScript simulator.")
    reward_weights = checkpoint_runs[0]["document"]["configuration"]["reward_weights"]
    if any(run["document"]["configuration"]["reward_weights"] != reward_weights for run in checkpoint_runs):
        parser.error("Training runs do not use identical reward weights.")
    results: dict[str, list[dict[str, Any]]] = {
        "rule_based_allocator": [], "deterministic_agents": [], "cp_sat": [], "trained_mappo": [],
    }
    command = [node, "--import", "tsx", str(bridge)]
    with TypeScriptMarlEnvironmentClient(command, cwd=str(repository_root), timeout_seconds=45) as environment:
        for scenario in scenarios:
            for fleet_profile in fleet_profiles:
                for seed_value in seeds:
                    episode_input = apply_fleet_profile(template, fleet_profile)
                    episode_input.update({"scenario": scenario, "randomSeed": seed_value})
                    deterministic, baseline_rows = evaluate_deterministic_episode(environment, episode_input, reward_weights)
                    baseline = baseline_rows[0]
                    results["deterministic_agents"].append(deterministic)
                    results["rule_based_allocator"].append(baseline)
                    results["cp_sat"].append(evaluate_cp_sat_episode(
                        environment, episode_input, reward_weights, random_seed=seed_value,
                    ))
                    for run in checkpoint_runs:
                        learned_result = evaluate_learned_episode(environment, episode_input, reward_weights, run["policies"])
                        learned_result["training_run_id"] = run["document"]["run_id"]
                        learned_result["training_base_seed"] = run["base_seed"]
                        learned_result["checkpoint_sha256"] = run["sha256"]
                        results["trained_mappo"].append(learned_result)

    summaries = {name: aggregate_episode_metrics(episodes) for name, episodes in results.items()}
    scenario_summaries = {
        name: {scenario: aggregate_episode_metrics([episode for episode in episodes if episode["scenario"] == scenario])
               for scenario in scenarios}
        for name, episodes in results.items()
    }
    fleet_profile_summaries = {
        name: {profile: aggregate_episode_metrics([episode for episode in episodes
                                                    if episode.get("fleet_profile", "FULL_FLEET") == profile])
               for profile in fleet_profiles}
        for name, episodes in results.items()
    }
    training_run_summaries = {
        run["document"]["run_id"]: aggregate_episode_metrics([episode for episode in results["trained_mappo"]
                                                               if episode["training_run_id"] == run["document"]["run_id"]])
        for run in checkpoint_runs
    }
    paired_comparison = paired_policy_seed_comparison(
        results["rule_based_allocator"], results["trained_mappo"])
    cp_sat_paired_comparison = paired_algorithm_comparison(
        results["rule_based_allocator"], results["cp_sat"])
    baseline_summary = summaries["rule_based_allocator"]
    comparison_fields = ["demand_coverage_mean_compatible_periods", "mean_demand_shortfall_passengers_per_load_window",
                        "deployment_shortage_total", "standby_shortage_total",
                        "mean_deployment_utilization", "mean_standby_utilization",
                        "mean_total_selected_fleet_utilization", "feasible_period_rate",
                        "eligibility_violations", "mean_shared_reward", "mean_service_reward", "mean_fleet_reward"]
    deltas_vs_rule = {approach: {field: (summaries[approach].get(field) - baseline_summary.get(field)
                                         if isinstance(summaries[approach].get(field), (int, float))
                                         and isinstance(baseline_summary.get(field), (int, float)) else None)
                       for field in comparison_fields}
                      for approach in ("deterministic_agents", "cp_sat", "trained_mappo")}
    args.output.mkdir(parents=True, exist_ok=False)
    artifact = {"status": "HELD_OUT_EVALUATION_COMPLETED", "scope": "OFFLINE_SYNTHETIC_SIMULATOR",
                "operational_validation": False, "evaluation_config": eval_config,
                "training_runs": [{"run_id": run["document"]["run_id"], "base_seed": run["base_seed"],
                                   "checkpoint_episode": run["document"]["episode"], "checkpoint_sha256": run["sha256"]}
                                  for run in checkpoint_runs],
                "episode_template_sha256": checkpoint_runs[0]["training"]["episode_template_sha256"],
                "scenario_seed_independence_note": "Task 14 uses no random draws; seeds affect run identity only. Repeated seeds within a scenario are reproducibility checks, not independent stochastic samples.",
                "approaches": {name: {"episodes": episodes, "aggregate": summaries[name]} for name, episodes in results.items()},
                "scenario_aggregates": scenario_summaries,
                "fleet_profile_aggregates": fleet_profile_summaries,
                "mappo_training_seed_aggregates": training_run_summaries,
                "deltas_vs_rule_based_allocator": deltas_vs_rule,
                "paired_comparison": paired_comparison,
                "cp_sat_paired_comparison": cp_sat_paired_comparison,
                "definitions": {"deployment_utilization": "mean per-period unique eligible deployed selections divided by eligible deployment candidates; periods with zero eligible deployment candidates are excluded",
                                "standby_utilization": "mean per-period unique eligible standby selections divided by eligible standby candidates; periods with zero eligible standby candidates are excluded",
                                "total_selected_fleet_utilization": "mean per-period unique eligible deployment and standby selections divided by the union of eligible deployment and standby candidates; periods with zero eligible candidates are excluded",
                                "eligible_fleet_counts": "mean eligible candidate counts per period; periods with no candidates are included as zero",
                                "feasibility": "period has zero deployment and zero standby train-count shortage",
                                "decision_stability": "mean adjacent-period Jaccard similarity of deployed train ID sets",
                                "demand_coverage": "only periods with PASSENGERS_PER_TRAIN_LOAD_WINDOW and VALID/NOT_APPLICABLE quality; synthetic simulator measure, not real passenger performance"}}
    (args.output / "evaluation_results.json").write_text(json.dumps(artifact, indent=2, sort_keys=True, allow_nan=False) + "\n", encoding="utf-8")
    with (args.output / "evaluation_summary.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(["approach", *summaries[next(iter(summaries))].keys()])
        for name, summary in summaries.items():
            writer.writerow([name, *[summary.get(key) for key in summaries[next(iter(summaries))].keys()]])
    paired_metrics = ["demand_coverage_mean_compatible_periods", "mean_demand_shortfall_passengers_per_load_window",
                      "deployment_shortage_total", "standby_shortage_total", "mean_deployment_utilization",
                      "mean_standby_utilization", "mean_total_selected_fleet_utilization", "feasible_period_rate",
                      "eligibility_violations", "mean_shared_reward", "mean_service_reward", "mean_fleet_reward"]
    with (args.output / "paired_case_differences.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(["training_base_seed", "training_run_id", "checkpoint_sha256", "scenario", "fleet_profile", "simulator_seed",
                         *[f"baseline_{metric}" for metric in paired_metrics],
                         *[f"mappo_{metric}" for metric in paired_metrics],
                         *[f"delta_{metric}" for metric in paired_metrics]])
        for row in paired_comparison["case_level_performance_differences"]:
            writer.writerow([row["training_base_seed"], row["training_run_id"], row["checkpoint_sha256"],
                             row["scenario"], row["fleet_profile"], row["simulator_seed"],
                             *[row["baseline_episode_metrics"].get(metric) for metric in paired_metrics],
                             *[row["mappo_episode_metrics"].get(metric) for metric in paired_metrics],
                             *[row["deltas_vs_deterministic_baseline"].get(metric) for metric in paired_metrics]])
    with (args.output / "policy_seed_comparison.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(["training_base_seed", "training_run_id", "checkpoint_sha256", "case_count",
                         *[f"mappo_{metric}" for metric in paired_metrics],
                         *[f"mean_paired_delta_{metric}" for metric in paired_metrics]])
        for row in paired_comparison["policy_seed_results"]:
            writer.writerow([row["training_base_seed"], row["training_run_id"], row["checkpoint_sha256"],
                             row["case_count"], *[row["metrics"].get(metric) for metric in paired_metrics],
                             *[row["mean_paired_deltas_vs_deterministic_baseline"].get(metric)
                               for metric in paired_metrics]])
    with (args.output / "cp_sat_case_differences.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(["scenario", "fleet_profile", "simulator_seed", "metric", "rule_based_allocator",
                         "cp_sat", "cp_sat_minus_rule_based"])
        for case in cp_sat_paired_comparison["case_level_differences"]:
            for metric, difference in case["candidate_minus_reference"].items():
                writer.writerow([case["scenario"], case["fleet_profile"], case["seed"], metric,
                                 case["reference_metrics"].get(metric), case["candidate_metrics"].get(metric), difference])
    training_curves: dict[str, list[float]] = {}
    for run in checkpoint_runs:
        seed_label = str(run["base_seed"])
        training_curves[f"shared reward · seed {seed_label}"] = [float(row["shared_reward_mean"]) for row in run["training"]["episodes"]]
    metric_names = ["service_actor_loss", "fleet_actor_loss", "centralized_critic_loss", "mean_policy_entropy",
                    "approximate_kl", "clip_fraction", "value_prediction_mae", "mean_preclip_gradient_norm"]
    for metric_name in metric_names:
        training_curves[metric_name.replace("_", " ") + " · mean across seeds"] = [
            sum(float(run["training"]["episodes"][episode][metric_name]) for run in checkpoint_runs) / len(checkpoint_runs)
            for episode in range(min(len(run["training"]["episodes"]) for run in checkpoint_runs))]
    write_svg_lines(args.output / "training_curves.svg", "MAPPO training diagnostics", training_curves)
    write_comparison_svg(args.output / "held_out_comparison.svg", summaries)
    episode_counts = sorted({len(run["training"]["episodes"]) for run in checkpoint_runs})
    lines = ["# MAPPO held-out evaluation", "", "Offline synthetic simulator results only. No operational performance claim.", "",
             f"Independent MAPPO training seeds: {', '.join(str(run['base_seed']) for run in checkpoint_runs)}; episode counts: {episode_counts}.",
             f"Evaluation cases: {len(scenarios)} demand scenarios × {len(fleet_profiles)} fleet profiles × {len(seeds)} simulator seeds per trained checkpoint × 24 periods.",
             "Task 14 is deterministic and uses no random draws; seed variation is identity/repeatability checking, not stochastic diversity.", "",
             "| Approach | coverage | demand shortfall / window | deployment shortage | standby shortage | deployment utilization | standby utilization | total selected fleet utilization | feasible rate | violations | shared reward | service reward | fleet reward |",
             "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|"]
    fields = ["demand_coverage_mean_compatible_periods", "mean_demand_shortfall_passengers_per_load_window",
              "deployment_shortage_total", "standby_shortage_total",
              "mean_deployment_utilization", "mean_standby_utilization", "mean_total_selected_fleet_utilization",
              "feasible_period_rate", "eligibility_violations",
              "mean_shared_reward", "mean_service_reward", "mean_fleet_reward"]
    for name, summary in summaries.items():
        vals = [summary.get(key) for key in fields]
        lines.append("| " + name.replace("_", " ") + " | " + " | ".join("n/a" if v is None else f"{v:.4f}" if isinstance(v, float) else str(v) for v in vals) + " |")
    lines += ["", "Demand coverage and mean demand shortfall are evaluated only for compatible `PASSENGERS_PER_TRAIN_LOAD_WINDOW` simulator observations. Shortfall is passenger entries per train-load window, not train count and not real passenger occupancy.",
              "Deployment and standby shortages are separate train-count shortages.",
              "Eligibility violations are counted against the TypeScript simulator's candidate masks; all approaches must report zero.",
              "MAPPO checkpoint selection, when configured, uses the separate validation shared reward recorded during training; test evaluation outcomes do not select checkpoints.",
              "CP-SAT receives the exact TypeScript simulator period demand, effective capacity, and existing eligibility candidates. Its shared reward is not reported because no CP-SAT policy reward was optimized.",
              "The Task 14 environment has static fleet conditions and no random draws. Fleet stress profiles are fixed synthetic fixture transformations, not MMTS records or operational distributions. This evaluation does not establish operational suitability.", ""]
    lines += ["MAPPO deltas versus the rule-based allocator (positive/negative values are raw metric differences; interpret according to metric direction):", ""]
    lines += ["| Metric | Deterministic agents Δ | MAPPO Δ |", "|---|---:|---:|"]
    for field in fields:
        left, right = deltas_vs_rule["deterministic_agents"][field], deltas_vs_rule["trained_mappo"][field]
        lines.append(f"| {field.replace('_', ' ')} | {'n/a' if left is None else f'{left:+.4f}'} | {'n/a' if right is None else f'{right:+.4f}'} |")
    lines += ["", "## Paired policy-seed variation", "",
              "Each learned checkpoint is paired with the deterministic baseline for the same scenario and simulator seed. Standard deviation and range below are across MAPPO training policy seeds, not environment randomness.", "",
              "| Metric delta vs deterministic baseline | Mean paired Δ | Population SD | Min Δ | Max Δ | Policy seeds |",
              "|---|---:|---:|---:|---:|---:|"]
    for metric, stats in paired_comparison["policy_seed_variation"].items():
        shown = ["n/a" if stats[key] is None else f"{stats[key]:.4f}" for key in
                 ("mean_paired_delta", "population_standard_deviation", "minimum_paired_delta", "maximum_paired_delta")]
        lines.append(f"| {metric.replace('_', ' ')} | " + " | ".join(shown) + f" | {stats['policy_seed_count']} |")
    lines += ["", "### Absolute metric variation across policy seeds", "",
              "| Metric | Mean | Population SD | Min | Max | Policy seeds |", "|---|---:|---:|---:|---:|---:|"]
    for metric, stats in paired_comparison["policy_seed_metric_variation"].items():
        shown = ["n/a" if stats[key] is None else f"{stats[key]:.4f}" for key in
                 ("mean_metric", "population_standard_deviation", "minimum_metric", "maximum_metric")]
        lines.append(f"| {metric.replace('_', ' ')} | " + " | ".join(shown) + f" | {stats['policy_seed_count']} |")
    lines += ["", "## Per-policy-seed paired results", "",
              "| Policy seed | Run | Checkpoint SHA-256 | Cases | Mean coverage Δ | Mean deployment shortage Δ | Mean standby shortage Δ | Mean shared reward Δ |",
              "|---:|---|---|---:|---:|---:|---:|---:|"]
    for row in paired_comparison["policy_seed_results"]:
        delta = row["mean_paired_deltas_vs_deterministic_baseline"]
        lines.append(f"| {row['training_base_seed']} | {row['training_run_id']} | `{row['checkpoint_sha256']}` | {row['case_count']} | "
                     f"{delta['demand_coverage_mean_compatible_periods']:+.4f} | {delta['deployment_shortage_total']:+.4f} | "
                     f"{delta['standby_shortage_total']:+.4f} | {delta['mean_shared_reward']:+.4f} |")
    lines += ["", "## Case-level paired differences", "",
              "See `paired_case_differences.csv` for every policy-seed × scenario × simulator-seed pair, including baseline, MAPPO, and metric deltas.",
              "See `policy_seed_comparison.csv` for per-policy-seed metrics and mean paired deltas."]
    lines.append("")
    lines += ["## MAPPO training-seed results", "", "| Training run | Mean shared reward | Mean deploy shortage | Mean standby shortage | Mean demand coverage | Mean service reward | Mean fleet reward |", "|---|---:|---:|---:|---:|---:|---:|"]
    for run_id, metric in training_run_summaries.items():
        lines.append(f"| {run_id} | {metric['mean_shared_reward']:.4f} | {metric['deployment_shortage_total']:.4f} | {metric['standby_shortage_total']:.4f} | {metric['demand_coverage_mean_compatible_periods']:.4f} | {metric['mean_service_reward']:.4f} | {metric['mean_fleet_reward']:.4f} |")
    lines.append("")
    lines += ["## Scenario-specific episode means", "", "| Scenario | Approach | coverage | demand shortfall/window | deploy shortage | standby shortage | shared reward |", "|---|---|---:|---:|---:|---:|---:|"]
    for scenario in scenarios:
        for approach in results:
            metric = scenario_summaries[approach][scenario]
            coverage = metric.get("demand_coverage_mean_compatible_periods")
            demand_shortfall = metric.get("mean_demand_shortfall_passengers_per_load_window")
            shared_reward = metric.get("mean_shared_reward")
            lines.append(f"| {scenario} | {approach.replace('_', ' ')} | {'n/a' if coverage is None else f'{coverage:.4f}'} | {'n/a' if demand_shortfall is None else f'{demand_shortfall:.2f}'} | {metric['deployment_shortage_total']:.4f} | {metric['standby_shortage_total']:.4f} | {'n/a' if shared_reward is None else f'{shared_reward:.4f}'} |")
    lines.append("")
    (args.output / "report.md").write_text("\n".join(lines), encoding="utf-8")
    print(json.dumps({"status": artifact["status"], "output": str(args.output.resolve()), "approaches": summaries}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
