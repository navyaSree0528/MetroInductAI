"""One-shot developer smoke test for a real Gemini API call.

Run explicitly with: python -m metroinduct_ml.api.agent_smoke --confirm-live-call
"""

import argparse
import asyncio

from metroinduct_ml.api.agent_prompt import METROINDUCTAI_SYSTEM_INSTRUCTION
from metroinduct_ml.api.llm_provider import (
    LlmMalformedResponseError,
    LlmNotConfiguredError,
    LlmRateLimitError,
    LlmTimeoutError,
    LlmUnavailableError,
    create_llm_provider,
)
from metroinduct_ml.config import get_settings

SMOKE_TEST_MESSAGE = (
    "In a short answer, what is MetroInductAI designed to support, and what operational data/actions "
    "are unavailable to you in this conversation?"
)


def main() -> int:
    parser = argparse.ArgumentParser(description="Send one explicit, harmless Gemini smoke-test request.")
    parser.add_argument(
        "--confirm-live-call",
        action="store_true",
        help="Confirm that this command may send one real request to Gemini.",
    )
    arguments = parser.parse_args()
    if not arguments.confirm_live_call:
        print("No request sent. Re-run with --confirm-live-call to make one live Gemini request.")
        return 2

    try:
        settings = get_settings()
        provider = create_llm_provider(settings)
        answer = asyncio.run(
            provider.generate(
                system_instruction=METROINDUCTAI_SYSTEM_INSTRUCTION,
                user_message=SMOKE_TEST_MESSAGE,
            )
        )
    except LlmNotConfiguredError:
        print("Smoke test not run: METROINDUCT_LLM_API_KEY is not configured.")
        return 2
    except LlmTimeoutError:
        print("Smoke test failed: provider request timed out.")
        return 1
    except LlmRateLimitError:
        print("Smoke test failed: provider rate limit reached.")
        return 1
    except LlmMalformedResponseError:
        print("Smoke test failed: provider returned an unusable response.")
        return 1
    except (LlmUnavailableError, TypeError, ValueError):
        print("Smoke test failed: provider or configuration is unavailable.")
        return 1
    except Exception:
        print("Smoke test failed: an unexpected error occurred.")
        return 1

    if settings.llm_api_key and settings.llm_api_key in answer:
        print("Smoke test failed: response was suppressed by the secret-output check.")
        return 1
    print("Smoke test succeeded. Gemini response:")
    print(answer)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
