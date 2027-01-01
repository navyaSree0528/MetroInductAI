import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  CircleHelp,
  LoaderCircle,
  RefreshCw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  AgentApiError,
  AgentApiResponse,
  AgentHealthResponse,
  AgentToolResult,
  agentErrorMessage,
  createAgentSessionId,
  getAgentHealth,
  sendAgentMessage,
} from '../services/agentApi';
import {
  buildAgentConversationMessage,
  getAgentToolActivities,
} from '../services/agentChatPresentation';

interface OperationalChatbotProps {
  isOpen: boolean;
  onClose: () => void;
  onOpen: () => void;
  initialQuery?: string | null;
  onClearInitialQuery?: () => void;
}

interface ChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  createdAt: string;
  response?: AgentApiResponse;
  failed?: boolean;
  retryUserMessageId?: string;
}

const SUGGESTED_PROMPTS = [
  'What is RailSync?',
  'What forecast data is currently available?',
  'Show me the highest predicted station demand in the available forecast.',
  'Compare the saved baseline and XGBoost evaluation metrics.',
  'Explain the limitations of the current ridership data.',
  'Calculate train equivalents for a comparable passenger load of 1600, capacity 1000, load factor 0.8, and 2 service cycles.',
];

const timeLabel = (date: Date) => date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function formatNumber(value: unknown): string {
  return typeof value === 'number' && Number.isFinite(value)
    ? value.toLocaleString(undefined, { maximumFractionDigits: 2 })
    : '—';
}

function responseBlocks(text: string): React.ReactNode[] {
  return text.trim().split(/\n\s*\n/).filter(Boolean).map((block, index) => {
    const lines = block.split('\n');
    if (lines.every((line) => /^\s*[-*]\s+/.test(line))) {
      return (
        <ul key={index} className="my-1 list-disc space-y-1 pl-5">
          {lines.map((line, itemIndex) => <li key={itemIndex}>{line.replace(/^\s*[-*]\s+/, '')}</li>)}
        </ul>
      );
    }
    if (lines.every((line) => /^\s*\d+[.)]\s+/.test(line))) {
      return (
        <ol key={index} className="my-1 list-decimal space-y-1 pl-5">
          {lines.map((line, itemIndex) => <li key={itemIndex}>{line.replace(/^\s*\d+[.)]\s+/, '')}</li>)}
        </ol>
      );
    }
    return (
      <p key={index} className="my-1 whitespace-pre-wrap">
        {lines.map((line, lineIndex) => <React.Fragment key={lineIndex}>{lineIndex > 0 && <br />}{line}</React.Fragment>)}
      </p>
    );
  });
}

function WarningList({ items }: { items: unknown[] }) {
  const warnings = items.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).slice(0, 5);
  if (!warnings.length) return null;
  return (
    <ul className="mt-2 space-y-1 border-t border-amber-100 pt-2 text-[11px] text-amber-900">
      {warnings.map((warning, index) => <li key={index}>• {warning}</li>)}
    </ul>
  );
}

function ForecastResultCard({ value }: { value: unknown }) {
  if (!isRecord(value)) return null;
  const provenance = isRecord(value.provenance) ? value.provenance : {};
  const summary = isRecord(value.summary) ? value.summary : {};
  const forecastRows = Array.isArray(value.forecasts)
    ? value.forecasts
    : Array.isArray(value.highest_predicted_series)
      ? value.highest_predicted_series
      : [];
  const timestamp = Array.isArray(summary.forecast_timestamps_utc)
    ? summary.forecast_timestamps_utc.filter((item): item is string => typeof item === 'string').join(', ')
    : undefined;
  const warnings = Array.isArray(value.warnings) ? value.warnings : [];
  const limitations = Array.isArray(value.limitations) ? value.limitations : [];

  return (
    <section className="mt-2 rounded-xl border border-sky-200 bg-white p-3 text-slate-700">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-bold text-sky-950">Saved forecast result</h4>
        {provenance.source_validation_status === 'NEEDS_REVIEW' && (
          <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
            Source needs review
          </span>
        )}
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
        <dt className="text-slate-500">Prediction run</dt><dd className="break-all font-mono">{String(provenance.prediction_run_id ?? '—')}</dd>
        <dt className="text-slate-500">Model run</dt><dd className="break-all font-mono">{String(provenance.model_run_id ?? '—')}</dd>
        <dt className="text-slate-500">Source file label</dt><dd>{String(provenance.source_filename ?? 'Not provided')}</dd>
        <dt className="text-slate-500">Source fingerprint</dt><dd className="font-mono">{typeof provenance.source_sha256 === 'string' ? provenance.source_sha256.slice(0, 12) + '…' : 'Not provided'}</dd>
        <dt className="text-slate-500">Dataset label</dt><dd>{String(provenance.dataset_designation ?? 'Not provided')}</dd>
        <dt className="text-slate-500">Timezone</dt><dd>{String(provenance.timezone_label ?? 'Not provided')}</dd>
        <dt className="text-slate-500">Forecast time</dt><dd className="col-span-2 break-all">{timestamp || 'Shown per station below'}</dd>
      </dl>
      {forecastRows.length > 0 && (
        <div className="mt-2 overflow-x-auto rounded-lg border border-slate-100">
          <table className="w-full min-w-[340px] text-left text-[11px]">
            <thead className="bg-slate-50 text-slate-500">
              <tr><th className="px-2 py-1.5 font-semibold">Station</th><th className="px-2 py-1.5 font-semibold">Forecast time</th><th className="px-2 py-1.5 text-right font-semibold">Predicted entries</th></tr>
            </thead>
            <tbody>
              {forecastRows.slice(0, 10).map((row, index) => {
                if (!isRecord(row)) return null;
                return (
                  <tr key={index} className="border-t border-slate-100">
                    <td className="px-2 py-1.5">{String(row.station_id ?? '—')}</td>
                    <td className="px-2 py-1.5">{String(row.predicted_timestamp_local ?? row.predicted_timestamp_utc ?? '—')}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{formatNumber(row.predicted_passenger_demand)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {typeof summary.station_route_series_count === 'number' && (
        <p className="mt-2 text-[11px] text-slate-600">
          {summary.station_route_series_count} station/route series; these values are not a system total or train load.
        </p>
      )}
      <WarningList items={[...warnings, ...limitations]} />
    </section>
  );
}

function PlanningResultCard({ value }: { value: unknown }) {
  if (!isRecord(value) || !isRecord(value.planner_result)) return null;
  const planner = value.planner_result;
  const demand = isRecord(planner.demand) ? planner.demand : {};
  const assumptions = isRecord(planner.assumptions) ? planner.assumptions : {};
  const fleetAssessment = isRecord(value.fleet_assessment) ? value.fleet_assessment : {};
  const operatingPeriod = isRecord(demand.operatingPeriod) ? demand.operatingPeriod : {};
  const warnings = [
    ...(Array.isArray(planner.warnings) ? planner.warnings : []),
    ...(Array.isArray(planner.constraintViolations) ? planner.constraintViolations : []),
    ...(Array.isArray(value.limitations) ? value.limitations : []),
  ];
  const eligibleDeployment = Array.isArray(planner.eligibleDeploymentTrainIds)
    ? planner.eligibleDeploymentTrainIds.length
    : null;
  const eligibleStandby = Array.isArray(planner.eligibleStandbyTrainIds)
    ? planner.eligibleStandbyTrainIds.length
    : null;

  return (
    <section className="mt-2 rounded-xl border border-violet-200 bg-white p-3 text-slate-700">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-bold text-violet-950">Illustrative planning calculation</h4>
        <span className="rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10px] font-semibold text-violet-900">
          {String(planner.status ?? 'Status unavailable')}
        </span>
      </div>
      <p className="mt-1 text-[11px] text-slate-500">User-supplied passenger load • not an operational decision</p>
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
        <dt className="text-slate-500">Comparable passenger load</dt><dd>{formatNumber(demand.predictedPassengerCount)}</dd>
        <dt className="text-slate-500">Demand measure</dt><dd>{String(demand.measure ?? 'Not provided')}</dd>
        <dt className="text-slate-500">Operating window</dt><dd className="col-span-2 break-all">{String(operatingPeriod.start ?? '—')} to {String(operatingPeriod.end ?? '—')} ({String(operatingPeriod.timeZone ?? 'fixed offset')})</dd>
        <dt className="text-slate-500">Effective capacity per train/window</dt><dd>{formatNumber(planner.effectivePassengerCapacityPerTrainPerWindow)}</dd>
        <dt className="text-slate-500">Train equivalents</dt><dd className="font-semibold">{formatNumber(planner.requiredTrainEquivalents)}</dd>
        <dt className="text-slate-500">Fleet assessment</dt><dd>{String(fleetAssessment.status ?? 'Not available')}</dd>
        {eligibleDeployment !== null && <><dt className="text-slate-500">Eligible for deployment</dt><dd>{eligibleDeployment}</dd></>}
        {eligibleStandby !== null && <><dt className="text-slate-500">Eligible for standby</dt><dd>{eligibleStandby}</dd></>}
      </dl>
      <p className="mt-2 border-t border-violet-100 pt-2 text-[10px] text-slate-600">
        Assumptions: capacity {formatNumber(assumptions.nominalPassengerCapacityPerTrain)}, load factor {formatNumber(assumptions.targetLoadFactor)}, cycles {formatNumber(assumptions.serviceCyclesPerTrainPerWindow)}, standby target {formatNumber(assumptions.standbyTarget)}.
      </p>
      <WarningList items={warnings} />
    </section>
  );
}

function ModelEvaluationCard({ value }: { value: unknown }) {
  if (!isRecord(value)) return null;
  const historical = isRecord(value.historical_evaluation) ? value.historical_evaluation : null;
  const source = historical && isRecord(historical.source) ? historical.source : {};
  const baseline = historical && isRecord(historical.baseline_metrics) ? historical.baseline_metrics : {};
  const xgboost = historical && isRecord(historical.xgboost_metrics) ? historical.xgboost_metrics : {};
  const rows = isRecord(value.latest_ablation_study) && Array.isArray(value.latest_ablation_study.experiments)
    ? value.latest_ablation_study.experiments.filter(isRecord)
    : [];
  const study = isRecord(value.latest_ablation_study) ? value.latest_ablation_study : {};
  const metric = (metrics: Record<string, unknown>, key: string, suffix = '') => {
    const current = metrics[key];
    return typeof current === 'number' && Number.isFinite(current) ? `${current.toFixed(2)}${suffix}` : '—';
  };

  return (
    <section className="mt-2 rounded-xl border border-indigo-200 bg-white p-3 text-slate-700">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-bold text-indigo-950">Saved model evaluation</h4>
        <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold">{String(value.status ?? 'Status unavailable')}</span>
      </div>
      {historical ? <>
        <p className="mt-1 text-[10px] text-slate-500">Historical test results · {String(historical.run_id ?? 'run unavailable')} · {String(historical.model_version ?? 'model version unavailable')}</p>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[10px]">
          <dt className="text-slate-500">Source</dt><dd>{String(source.filename ?? 'Not available')} · {String(source.validation_status ?? 'unknown')} · {formatNumber(source.coverage_percent)}% coverage</dd>
          <dt className="text-slate-500">Test period</dt><dd>{String((isRecord(historical.test_period) && historical.test_period.start_utc) ?? '—')} to {String((isRecord(historical.test_period) && historical.test_period.end_utc) ?? '—')}</dd>
          <dt className="text-slate-500">Rows</dt><dd>{formatNumber(isRecord(historical.test_period) ? historical.test_period.row_count : null)} · same targets for both models</dd>
        </dl>
        <div className="mt-2 overflow-x-auto rounded-lg border border-slate-100"><table className="w-full min-w-[360px] text-[10px]"><thead className="bg-slate-50 text-slate-500"><tr><th className="px-2 py-1 text-left">Model</th><th className="px-2 py-1 text-right">MAE</th><th className="px-2 py-1 text-right">RMSE</th><th className="px-2 py-1 text-right">WAPE</th><th className="px-2 py-1 text-right">MAPE</th></tr></thead><tbody className="divide-y divide-slate-100"><tr><td className="px-2 py-1">Hour-of-week baseline</td><td className="px-2 py-1 text-right">{metric(baseline, 'mae')}</td><td className="px-2 py-1 text-right">{metric(baseline, 'rmse')}</td><td className="px-2 py-1 text-right">{metric(baseline, 'wape_percent', '%')}</td><td className="px-2 py-1 text-right">{metric(baseline, 'mape_percent', '%')}</td></tr><tr><td className="px-2 py-1">XGBoost</td><td className="px-2 py-1 text-right">{metric(xgboost, 'mae')}</td><td className="px-2 py-1 text-right">{metric(xgboost, 'rmse')}</td><td className="px-2 py-1 text-right">{metric(xgboost, 'wape_percent', '%')}</td><td className="px-2 py-1 text-right">{metric(xgboost, 'mape_percent', '%')}</td></tr></tbody></table></div>
        <p className="mt-1 text-[9px] text-slate-500">MAPE excludes {formatNumber(xgboost.mape_zero_target_exclusion_count)} zero targets. Saved metrics are not a current forecast.</p>
      </> : <p className="mt-1 text-[10px] text-slate-600">No saved historical evaluation is available.</p>}
      <div className="mt-2 rounded-lg bg-amber-50 px-2.5 py-2 text-[10px] text-amber-900">Historical saved evaluation artifact · use its recorded dataset provenance. Legacy BMRCL proxy results are not Hyderabad MMTS results.</div>
      {rows.length > 0 && <div className="mt-2 border-t border-slate-100 pt-2"><p className="text-[10px] font-semibold text-slate-700">Latest ablation study · {String(study.status ?? 'unknown')}</p><ul className="mt-1 space-y-1 text-[10px]">{rows.map((row, index) => <li key={index} className="flex justify-between gap-2"><span>{String(row.name ?? 'Experiment')}</span><strong>{String(row.status ?? 'unknown')}{isRecord(row.metrics) ? ` · MAE ${metric(row.metrics, 'mae')}` : ''}</strong></li>)}</ul></div>}
      {Array.isArray(value.limitations) && <WarningList items={value.limitations} />}
    </section>
  );
}

function ToolActivity({ result }: { result: AgentToolResult }) {
  const activities = getAgentToolActivities([result]);
  const activity = activities[0];
  const isSuccess = activity.status === 'SUCCESS';
  return (
    <div className="mt-2">
      <div className={'flex items-start gap-2 rounded-lg border px-2.5 py-2 text-[11px] ' + (
        isSuccess
          ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
          : 'border-amber-200 bg-amber-50 text-amber-950'
      )}>
        {isSuccess ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
        <span><strong>{activity.label}.</strong> {activity.note}.</span>
      </div>
      {result.status === 'SUCCESS' && result.toolId === 'get_available_demand_forecast' && (
        <ForecastResultCard value={result.result} />
      )}
      {result.status === 'SUCCESS' && result.toolId === 'calculate_demand_to_induction_plan' && (
        <PlanningResultCard value={result.result} />
      )}
      {result.status === 'SUCCESS' && result.toolId === 'get_model_evaluation_benchmarks' && (
        <ModelEvaluationCard value={result.result} />
      )}
    </div>
  );
}

function AssistantMessage({ text }: { text: string }) {
  return <div className="text-sm leading-relaxed text-slate-800">{responseBlocks(text)}</div>;
}

export const OperationalChatbot: React.FC<OperationalChatbotProps> = ({
  isOpen,
  onClose,
  onOpen,
  initialQuery,
  onClearInitialQuery,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [isPending, setIsPending] = useState(false);
  const [health, setHealth] = useState<AgentHealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [isCheckingHealth, setIsCheckingHealth] = useState(false);
  const scrollEndRef = useRef<HTMLDivElement>(null);
  const inFlightRef = useRef(false);
  const initialQueryRef = useRef<string | null>(null);
  const [sessionId] = useState(createAgentSessionId);

  const checkHealth = async () => {
    setIsCheckingHealth(true);
    try {
      const status = await getAgentHealth();
      setHealth(status);
      setHealthError(null);
    } catch (error) {
      setHealth(null);
      setHealthError(error instanceof AgentApiError ? error.message : 'Local agent health check failed.');
    } finally {
      setIsCheckingHealth(false);
    }
  };

  useEffect(() => {
    void checkHealth();
  }, []);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, isPending]);

  const submitMessage = async (
    rawText: string,
    options: { retryUserMessageId?: string } = {},
  ) => {
    const text = rawText.trim();
    if (!text || inFlightRef.current) return;
    inFlightRef.current = true;
    setIsPending(true);

    const userMessage: ChatMessage | undefined = options.retryUserMessageId
      ? undefined
      : {
        id: 'user-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
        sender: 'user',
        text,
        createdAt: timeLabel(new Date()),
      };
    const contextHistory = messages
      .filter((message) => message.id !== options.retryUserMessageId)
      .map((message) => ({ sender: message.sender, text: message.text, failed: message.failed }));
    const contextualMessage = buildAgentConversationMessage(contextHistory, text);
    if (userMessage) setMessages((current) => [...current, userMessage]);
    setInputValue('');

    try {
      const response = await sendAgentMessage({
        message: contextualMessage,
        sessionId,
      });
      const failed = response.status !== 'completed';
      const forecastRetrievedBeforeFailure = response.status === 'failed' && response.toolResults.some(
        (result) => result.status === 'SUCCESS' && result.toolId === 'get_available_demand_forecast',
      );
      const responseText = failed
        ? forecastRetrievedBeforeFailure
          ? 'The forecast data was retrieved successfully, but the AI could not generate its summary. The saved forecast details are shown below.'
          : response.error
            ? agentErrorMessage(response.error)
            : 'The agent reached its response limit. Please try a more focused request.'
        : response.message;
      const retryUserMessageId = options.retryUserMessageId ?? userMessage?.id;
      setMessages((current) => [...current, {
        id: 'assistant-' + response.requestId,
        sender: 'assistant',
        text: responseText,
        createdAt: timeLabel(new Date()),
        response,
        failed,
        retryUserMessageId,
      }]);
    } catch (error) {
      const retryUserMessageId = options.retryUserMessageId ?? userMessage?.id;
      const errorText = error instanceof AgentApiError
        ? error.message
        : 'The local agent request failed. Please try again.';
      setMessages((current) => [...current, {
        id: 'assistant-error-' + Date.now().toString(36),
        sender: 'assistant',
        text: errorText,
        createdAt: timeLabel(new Date()),
        failed: true,
        retryUserMessageId,
      }]);
    } finally {
      inFlightRef.current = false;
      setIsPending(false);
    }
  };

  useEffect(() => {
    const query = initialQuery?.trim();
    if (!query) {
      initialQueryRef.current = null;
      return;
    }
    if (!isOpen || initialQueryRef.current === query) return;
    initialQueryRef.current = query;
    void submitMessage(query);
    onClearInitialQuery?.();
  }, [initialQuery, isOpen]);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitMessage(inputValue);
  };

  const handleClear = () => {
    if (inFlightRef.current) return;
    setMessages([]);
    setInputValue('');
  };

  const healthLabel = health?.mode === 'GEMINI_LLM'
    ? 'Local backend ready · Gemini configured'
    : health?.mode === 'LLM_NOT_CONFIGURED'
      ? 'Backend online · Gemini key not configured'
      : health?.mode === 'INVALID_CONFIGURATION'
        ? 'Backend configuration needs attention'
        : healthError
          ? 'Local backend unavailable'
          : 'Checking local backend…';

  return (
    <>
      {!isOpen && (
        <button
          onClick={onOpen}
          className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-40 flex max-w-[calc(100vw-2rem)] items-center gap-2 rounded-full border border-white bg-slate-900 px-3.5 py-2.5 text-[13px] font-semibold text-white shadow-lg shadow-slate-400/30 transition hover:bg-blue-900 sm:right-6"
          title="Open the RailSync local development agent"
        >
          <Bot className="h-5 w-5" />
          <span>Ask RailSync</span>
        </button>
      )}

      {isOpen && (
        <section
          role="dialog"
          aria-modal="false"
          aria-labelledby="metro-agent-title"
          className="fixed inset-0 z-50 flex flex-col border border-sky-200 bg-slate-50 text-slate-800 shadow-2xl sm:inset-auto sm:bottom-5 sm:right-5 sm:h-[min(760px,calc(100vh-2.5rem))] sm:w-[min(600px,calc(100vw-2.5rem))] sm:rounded-2xl"
        >
          <header className="flex items-center justify-between gap-3 border-b border-sky-100 bg-white px-4 py-3 sm:rounded-t-2xl sm:px-5">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-tr from-sky-500 to-indigo-500 text-white shadow-sm">
                <Bot className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <h2 id="metro-agent-title" className="truncate text-sm font-bold text-slate-950">RailSync Assistant</h2>
                <p className="flex items-center gap-1.5 text-[11px] text-slate-500" role="status">
                  <span className={'h-2 w-2 rounded-full ' + (
                    health?.mode === 'GEMINI_LLM' ? 'bg-emerald-500' :
                      health?.mode === 'LLM_NOT_CONFIGURED' ? 'bg-amber-500' : 'bg-slate-400'
                  )} />
                  {healthLabel}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {(healthError || health?.mode === 'INVALID_CONFIGURATION') && (
                <button
                  onClick={() => void checkHealth()}
                  disabled={isCheckingHealth}
                  aria-label="Check backend health again"
                  className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"
                >
                  <RefreshCw className={'h-4 w-4 ' + (isCheckingHealth ? 'animate-spin' : '')} />
                </button>
              )}
              <button
                onClick={handleClear}
                disabled={isPending || messages.length === 0}
                aria-label="Clear conversation"
                title="Clear conversation"
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-40"
              >
                <Trash2 className="h-4 w-4" />
              </button>
              <button onClick={onClose} aria-label="Close assistant" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>
          </header>

          <div className="border-b border-amber-100 bg-amber-50/80 px-4 py-2.5 text-[11px] leading-relaxed text-amber-950 sm:px-5">
            Hyderabad MMTS project context · Dataset 03 and the 12-trainset / 14-event demo are synthetic. XGBoost station-hour activity does not drive train-load-window allocation. No verified genuine MMTS passenger, fleet or running data is available; no live fleet or Firebase access.
          </div>

          <div className="flex-1 overflow-y-auto px-3 py-4 sm:px-5" aria-live="polite">
            {messages.length === 0 && (
              <div className="mx-auto flex min-h-full max-w-lg flex-col justify-center">
                <div className="mb-5 text-center">
                  <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-100 text-sky-800">
                    <CircleHelp className="h-6 w-6" />
                  </span>
                  <h3 className="text-base font-semibold text-slate-900">What would you like to understand?</h3>
                  <p className="mt-1 text-xs text-slate-500">Questions are sent to the configured local Gemini backend.</p>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {SUGGESTED_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      disabled={isPending}
                      onClick={() => void submitMessage(prompt)}
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-left text-xs leading-relaxed text-slate-700 shadow-sm transition hover:border-sky-300 hover:bg-sky-50 disabled:opacity-50"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-4">
              {messages.map((message) => (
                <article key={message.id} className={'flex ' + (message.sender === 'user' ? 'justify-end' : 'justify-start')}>
                  <div className={'max-w-[95%] sm:max-w-[90%] ' + (message.sender === 'user' ? 'w-fit' : 'w-full')}>
                    <div className={'rounded-2xl px-3.5 py-3 shadow-sm ' + (
                      message.sender === 'user'
                        ? 'rounded-br-sm bg-sky-600 text-white'
                        : message.failed
                          ? 'rounded-bl-sm border border-rose-200 bg-rose-50 text-rose-950'
                          : 'rounded-bl-sm border border-slate-200 bg-white'
                    )}>
                      {message.sender === 'user'
                        ? <div className="whitespace-pre-wrap text-sm leading-relaxed">{message.text}</div>
                        : <AssistantMessage text={message.text} />}
                      {message.failed && message.retryUserMessageId && (
                        <button
                          onClick={() => {
                            const original = messages.find((item) => item.id === message.retryUserMessageId);
                            if (original) void submitMessage(original.text, { retryUserMessageId: original.id });
                          }}
                          disabled={isPending}
                          className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                        >
                          <RefreshCw className="h-3.5 w-3.5" /> Retry
                        </button>
                      )}
                      {message.response?.toolUsed && message.response.toolResults.length > 0 && (
                        <div className="mt-3 space-y-2">
                          {message.response.toolResults.map((toolResult, index) => <ToolActivity key={index} result={toolResult} />)}
                        </div>
                      )}
                    </div>
                    <p className={'mt-1 px-1 text-[10px] text-slate-400 ' + (message.sender === 'user' ? 'text-right' : '')}>
                      {message.sender === 'user' ? 'You' : 'RailSync Assistant'} · {message.createdAt}
                    </p>
                  </div>
                </article>
              ))}
              {isPending && (
                <div className="flex items-center gap-2 text-xs text-slate-500" role="status">
                  <LoaderCircle className="h-4 w-4 animate-spin text-sky-600" /> Waiting for the local agent…
                </div>
              )}
              <div ref={scrollEndRef} />
            </div>
          </div>

          <footer className="border-t border-slate-200 bg-white p-3 sm:rounded-b-2xl sm:p-4">
            {health?.mode === 'LLM_NOT_CONFIGURED' && (
              <p className="mb-2 flex items-start gap-1.5 text-[11px] text-amber-800">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                Configure <code>METROINDUCT_LLM_API_KEY</code> in the backend environment to enable responses.
              </p>
            )}
            {healthError && <p className="mb-2 text-[11px] text-rose-700">{healthError}</p>}
            <form onSubmit={handleSubmit} className="flex items-end gap-2">
              <textarea
                value={inputValue}
                onChange={(event) => setInputValue(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    if (!isPending && inputValue.trim()) void submitMessage(inputValue);
                  }
                }}
                maxLength={2_000}
                rows={2}
                disabled={isPending}
                aria-label="Message RailSync Assistant"
                placeholder="Ask about the project, a saved forecast, or an illustrative calculation…"
                className="max-h-32 min-h-[48px] flex-1 resize-y rounded-xl border border-slate-300 bg-slate-50 px-3 py-2.5 text-sm leading-relaxed text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-sky-400 focus:bg-white disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={isPending || !inputValue.trim()}
                aria-label="Send message"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-sky-600 text-white shadow-sm transition hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
            <p className="mt-1.5 text-[10px] text-slate-400">Enter to send · Shift+Enter for a new line · Conversation stays in this browser session</p>
          </footer>
        </section>
      )}
    </>
  );
};
