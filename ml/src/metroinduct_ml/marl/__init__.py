"""Training and evaluation foundation backed by the authoritative TypeScript simulator."""

from metroinduct_ml.marl.bridge import TypeScriptMarlEnvironmentClient
from metroinduct_ml.marl.episode import CooperativeEpisodeRunner, EpisodeResult, PolicyPair

__all__ = ["TypeScriptMarlEnvironmentClient", "CooperativeEpisodeRunner", "EpisodeResult", "PolicyPair"]
