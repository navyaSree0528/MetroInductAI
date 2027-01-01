import type { TrainEligibilityResult, TrainSet } from '../types';
import type { MmtsRouteSection, MmtsScheduledStop, MmtsStation } from '../types/mmtsRailwayData';
import type {
  RailwayOperatingDay,
  RailwayScheduleIssue,
  RailwayScheduleStop,
  RailwayService,
  RailwayTimetable,
  RailwayTimetableValidationResult,
  SyntheticScheduleGenerationRequest,
} from '../types/railwaySchedule';

const DAYS: ReadonlySet<string> = new Set(['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY']);
const LOCAL_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

export interface ValidateRailwayTimetableInput {
  timetable: RailwayTimetable;
  routes: readonly MmtsRouteSection[];
  stations: readonly MmtsStation[];
  fleet: readonly TrainSet[];
  eligibilityResults?: readonly TrainEligibilityResult[];
}

export interface ImportedMmtsTimetableValidation {
  status: 'VALID' | 'NEEDS_REVIEW' | 'INVALID';
  canUseForOperationalPlanning: false;
  serviceCount: number;
  stopCount: number;
  issues: RailwayScheduleIssue[];
}

/** Validate an explicit timetable. No issue is automatically repaired and the result is never operational authorization. */
export function validateRailwayTimetable(input: ValidateRailwayTimetableInput): RailwayTimetableValidationResult {
  const { timetable } = input;
  const issues: RailwayScheduleIssue[] = [];
  const stationIds = new Set(input.stations.map((station) => station.stationId));
  const fleetById = new Map(input.fleet.map((train) => [train.trainId, train]));
  const eligibilityById = new Map((input.eligibilityResults ?? []).map((result) => [result.trainId, result]));

  if (!timetable.timetableId.trim() || !timetable.version.trim() || !timetable.sourceReference.trim()) {
    issues.push(makeIssue('TIMETABLE_METADATA_MISSING', 'BLOCKING', null, null, null, null, null, 'Timetable ID, version and source reference are required.'));
  }
  if (timetable.services.length === 0) {
    issues.push(makeIssue('TIMETABLE_EMPTY', 'BLOCKING', null, null, null, null, null, 'Timetable contains no services to validate.'));
  }
  if (!isDate(timetable.effectiveFrom) || (timetable.effectiveTo !== null && (!isDate(timetable.effectiveTo) || timetable.effectiveTo < timetable.effectiveFrom))) {
    issues.push(makeIssue('EFFECTIVE_RANGE_INVALID', 'BLOCKING', null, null, null, null, null, 'Timetable effective dates are invalid or end before they start.'));
  }
  if (timetable.provenance !== 'SYNTHETIC' && timetable.verificationStatus !== 'VERIFIED') {
    issues.push(makeIssue('UNVERIFIED_TIMETABLE', 'ADVISORY', null, null, null, null, null, 'Timetable source is unverified; this result is for review only.'));
  }
  const serviceIdCounts = count(timetable.services.map((service) => service.serviceId));
  for (const [serviceId, amount] of serviceIdCounts) if (!serviceId || amount > 1) {
    issues.push(makeIssue('DUPLICATE_SERVICE_ID', 'BLOCKING', serviceId || null, null, null, null, null, `Service identifier ${serviceId || '(blank)'} occurs ${amount} times in this timetable version.`));
  }

  const intervals = new Map<string, { service: RailwayService; start: number; end: number }>();
  for (const service of timetable.services) {
    if (isDate(service.serviceDate) && isDate(timetable.effectiveFrom)
      && (service.serviceDate < timetable.effectiveFrom || (timetable.effectiveTo !== null && isDate(timetable.effectiveTo) && service.serviceDate > timetable.effectiveTo))) {
      issues.push(makeIssue('SERVICE_OUTSIDE_EFFECTIVE_RANGE', 'BLOCKING', service.serviceId || null, service.trainsetId, null, null, null,
        `Service date ${service.serviceDate} is outside timetable effective range ${timetable.effectiveFrom} to ${timetable.effectiveTo ?? 'open-ended'}.`));
    }
    validateService(service, input.routes, stationIds, fleetById, eligibilityById, issues);
    const interval = serviceInterval(service);
    if (interval) intervals.set(service.serviceId, { service, ...interval });
  }
  validateHeadways(timetable.services, intervals, issues);
  validateTrainConflicts(timetable.services, intervals, issues);
  issues.push(makeIssue('DEPOT_OR_INFRASTRUCTURE_DATA_UNAVAILABLE', 'ADVISORY', null, null, null, null, null,
    'Physical depot occupancy, route/platform capacity and track-section conflict data are unavailable; those constraints were not inferred.'));

  const blockedServiceIds = new Set(issues.filter((issue) => issue.severity === 'BLOCKING' && issue.serviceId).map((issue) => issue.serviceId));
  const hasBlockingIssue = issues.some((issue) => issue.severity === 'BLOCKING');
  const hasGlobalBlockingIssue = issues.some((issue) => issue.severity === 'BLOCKING' && issue.serviceId === null);
  return {
    status: hasBlockingIssue ? 'INVALID' : issues.length > 0 ? 'NEEDS_REVIEW' : 'VALID',
    canUseForOperationalPlanning: false,
    issues,
    validatedServiceCount: hasGlobalBlockingIssue ? 0 : Math.max(0, timetable.services.length - blockedServiceIds.size),
    blockedServiceCount: hasGlobalBlockingIssue ? timetable.services.length : blockedServiceIds.size,
  };
}

function validateService(
  service: RailwayService,
  routes: readonly MmtsRouteSection[],
  stationIds: ReadonlySet<string>,
  fleetById: ReadonlyMap<string, TrainSet>,
  eligibilityById: ReadonlyMap<string, TrainEligibilityResult>,
  issues: RailwayScheduleIssue[],
): void {
  const issue = (code: RailwayScheduleIssue['code'], severity: RailwayScheduleIssue['severity'], message: string, stationId: string | null = null, start: string | null = null, end: string | null = null) =>
    issues.push(makeIssue(code, severity, service.serviceId || null, service.trainsetId, stationId, start, end, message));
  if (!service.serviceId.trim() || !service.routeId.trim() || !service.directionId.trim() || !service.originStationId.trim() || !service.destinationStationId.trim()) {
    issue('SERVICE_FIELDS_MISSING', 'BLOCKING', 'Service ID, route, direction, origin and destination are required.');
  }
  if (!isDate(service.serviceDate)) issue('SERVICE_DATE_INVALID', 'BLOCKING', 'Service date must be a real YYYY-MM-DD date.');
  if (!isTimeZone(service.timeZone)) issue('TIMESTAMP_INVALID', 'BLOCKING', 'Service timezone must be a recognized IANA timezone.');
  if (!service.operatingDays.length) issue('OPERATING_DAYS_MISSING', 'ADVISORY', 'Operating days are not supplied; recurrence cannot be inferred.');
  if (service.operatingDays.some((day) => !DAYS.has(day))) issue('OPERATING_DAY_INVALID', 'BLOCKING', 'Service contains an unsupported operating-day value.');
  if (service.minimumHeadwayMinutes !== null && (!Number.isFinite(service.minimumHeadwayMinutes) || service.minimumHeadwayMinutes <= 0)) issue('HEADWAY_INVALID', 'BLOCKING', 'Minimum headway must be a positive finite number of minutes.');
  if (service.requiredTurnaroundMinutes !== null && (!Number.isFinite(service.requiredTurnaroundMinutes) || service.requiredTurnaroundMinutes < 0)) issue('TURNAROUND_INVALID', 'BLOCKING', 'Required turnaround must be a non-negative finite number of minutes.');
  if (service.stops.length < 2) issue('STOP_SEQUENCE_INVALID', 'BLOCKING', 'A service requires at least an origin and destination stop.');

  const route = routes.find((candidate) => candidate.routeId === service.routeId && candidate.directionId === service.directionId);
  if (!route) issue('ROUTE_REFERENCE_MISSING', 'BLOCKING', `No route section matches ${service.routeId} in direction ${service.directionId}.`);
  const orderedStops = [...service.stops].sort((a, b) => a.stationSequence - b.stationSequence);
  if (orderedStops.some((stop, index) => !Number.isInteger(stop.stationSequence) || stop.stationSequence !== index + 1)) {
    issue('STOP_SEQUENCE_INVALID', 'BLOCKING', 'Stop sequence must be unique, contiguous and start at 1.');
  }
  if (orderedStops.some((stop) => !stationIds.has(stop.stationId))) {
    for (const stop of orderedStops) if (!stationIds.has(stop.stationId)) issue('STATION_REFERENCE_MISSING', 'BLOCKING', `Station ${stop.stationId || '(blank)'} is missing from the supplied station snapshot.`, stop.stationId || null);
  }
  if (orderedStops[0]?.stationId !== service.originStationId || orderedStops.at(-1)?.stationId !== service.destinationStationId) {
    issue('ROUTE_SEQUENCE_MISMATCH', 'BLOCKING', 'Service origin/destination do not match the first and last sequenced stops.');
  }
  if (route && !isContiguousSubsequence(route.orderedStationIds, orderedStops.map((stop) => stop.stationId))) {
    issue('ROUTE_SEQUENCE_MISMATCH', 'BLOCKING', 'Service stops are not a contiguous ordered segment of the referenced route section.');
  }
  if (service.trainsetId) {
    if (!fleetById.has(service.trainsetId)) issue('TRAINSET_REFERENCE_UNKNOWN', 'BLOCKING', `Trainset ${service.trainsetId} is absent from the supplied fleet snapshot.`);
    else {
      const eligibility = eligibilityById.get(service.trainsetId);
      if (!eligibility) issue('ELIGIBILITY_UNAVAILABLE', 'ADVISORY', `No selected-period eligibility result was supplied for ${service.trainsetId}.`);
      else if (!eligibility.eligibleForDeployment) issue('TRAINSET_INELIGIBLE', 'BLOCKING', `Trainset ${service.trainsetId} fails selected-period deployment eligibility.`);
    }
  } else issue('TRAINSET_UNASSIGNED', 'ADVISORY', 'No trainset is assigned; this service is not a feasible trainset assignment.');

  const times = orderedStops.map((stop) => ({
    stop,
    arrival: parseInstant(service.timingKind === 'ACTUAL' ? stop.actualArrival : stop.scheduledArrival),
    departure: parseInstant(service.timingKind === 'ACTUAL' ? stop.actualDeparture : stop.scheduledDeparture),
  }));
  for (const { stop, arrival, departure } of times) {
    const arrivalText = service.timingKind === 'ACTUAL' ? stop.actualArrival : stop.scheduledArrival;
    const departureText = service.timingKind === 'ACTUAL' ? stop.actualDeparture : stop.scheduledDeparture;
    if (!arrivalText && !departureText) issue('STOP_TIME_MISSING', 'BLOCKING', `Stop ${stop.stationId} has neither ${service.timingKind.toLowerCase()} arrival nor departure.`, stop.stationId);
    if (arrivalText && arrival === null) issue('TIMESTAMP_INVALID', 'BLOCKING', `Arrival at ${stop.stationId} must be an ISO-8601 timestamp with an explicit UTC offset.`, stop.stationId);
    if (departureText && departure === null) issue('TIMESTAMP_INVALID', 'BLOCKING', `Departure at ${stop.stationId} must be an ISO-8601 timestamp with an explicit UTC offset.`, stop.stationId);
    if (arrival !== null && departure !== null && departure < arrival) issue('ARRIVAL_DEPARTURE_ORDER', 'BLOCKING', `Departure precedes arrival at ${stop.stationId}.`, stop.stationId, new Date(arrival).toISOString(), new Date(departure).toISOString());
  }
  const first = times[0];
  const last = times.at(-1);
  if (first && first.departure === null) issue('STOP_TIME_MISSING', 'BLOCKING', 'Origin stop requires a departure timestamp.', first.stop.stationId);
  if (last && last.arrival === null) issue('STOP_TIME_MISSING', 'BLOCKING', 'Destination stop requires an arrival timestamp.', last.stop.stationId);
  for (let index = 1; index < times.length; index += 1) {
    const previous = times[index - 1];
    const current = times[index];
    if (previous.departure !== null && current.arrival !== null && current.arrival <= previous.departure) {
      issue('RUNNING_TIME_INVALID', 'BLOCKING', `Running time from ${previous.stop.stationId} to ${current.stop.stationId} must be positive.`, current.stop.stationId, new Date(previous.departure).toISOString(), new Date(current.arrival).toISOString());
    }
  }
}

function validateHeadways(
  services: readonly RailwayService[],
  intervals: ReadonlyMap<string, { service: RailwayService; start: number; end: number }>,
  issues: RailwayScheduleIssue[],
): void {
  const groups = new Map<string, Array<{ service: RailwayService; start: number }>>();
  for (const service of services) {
    const interval = intervals.get(service.serviceId);
    if (!interval) continue;
    const key = `${service.serviceDate}|${service.routeId}|${service.directionId}`;
    const group = groups.get(key) ?? [];
    group.push({ service, start: interval.start }); groups.set(key, group);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => a.start - b.start || a.service.serviceId.localeCompare(b.service.serviceId));
    for (let index = 1; index < group.length; index += 1) {
      const previous = group[index - 1]; const current = group[index];
      const requirements = [previous.service.minimumHeadwayMinutes, current.service.minimumHeadwayMinutes].filter((value): value is number => value !== null && Number.isFinite(value));
      if (!requirements.length) continue;
      const required = Math.max(...requirements) * 60_000;
      const actual = current.start - previous.start;
      if (actual < required) issues.push(makeIssue('HEADWAY_VIOLATION', 'BLOCKING', current.service.serviceId, current.service.trainsetId, null,
        new Date(previous.start).toISOString(), new Date(current.start).toISOString(), `Explicit minimum headway ${required / 60_000} minutes is violated by ${actual / 60_000} minutes between services ${previous.service.serviceId} and ${current.service.serviceId}.`));
    }
  }
}

function validateTrainConflicts(
  services: readonly RailwayService[],
  intervals: ReadonlyMap<string, { service: RailwayService; start: number; end: number }>,
  issues: RailwayScheduleIssue[],
): void {
  const byTrain = new Map<string, Array<{ service: RailwayService; start: number; end: number }>>();
  for (const service of services) {
    if (!service.trainsetId) continue;
    const interval = intervals.get(service.serviceId);
    if (!interval) continue;
    const items = byTrain.get(service.trainsetId) ?? [];
    items.push({ service, start: interval.start, end: interval.end }); byTrain.set(service.trainsetId, items);
  }
  for (const [trainsetId, assigned] of byTrain) {
    assigned.sort((a, b) => a.start - b.start || a.service.serviceId.localeCompare(b.service.serviceId));
    for (let index = 1; index < assigned.length; index += 1) {
      const previous = assigned[index - 1]; const current = assigned[index];
      if (current.start < previous.end) {
        issues.push(makeIssue('TRAINSET_SERVICE_OVERLAP', 'BLOCKING', current.service.serviceId, trainsetId, null,
          new Date(current.start).toISOString(), new Date(Math.min(previous.end, current.end)).toISOString(), `Trainset ${trainsetId} is assigned to overlapping services ${previous.service.serviceId} and ${current.service.serviceId}.`));
      } else if (previous.service.requiredTurnaroundMinutes !== null && current.start - previous.end < previous.service.requiredTurnaroundMinutes * 60_000) {
        issues.push(makeIssue('TURNAROUND_INSUFFICIENT', 'BLOCKING', current.service.serviceId, trainsetId, null,
          new Date(previous.end).toISOString(), new Date(current.start).toISOString(), `Only ${(current.start - previous.end) / 60_000} minutes are available before ${current.service.serviceId}; the preceding service explicitly requires ${previous.service.requiredTurnaroundMinutes} minutes.`));
      }
    }
  }
}

function serviceInterval(service: RailwayService): { start: number; end: number } | null {
  const stops = [...service.stops].sort((a, b) => a.stationSequence - b.stationSequence);
  if (stops.length < 2) return null;
  const first = stops[0]; const last = stops.at(-1)!;
  const start = parseInstant(service.timingKind === 'ACTUAL' ? first.actualDeparture : first.scheduledDeparture);
  const end = parseInstant(service.timingKind === 'ACTUAL' ? last.actualArrival : last.scheduledArrival);
  return start !== null && end !== null && end > start ? { start, end } : null;
}

/** Validate parsed MMTS stop rows against supplied route/station snapshots without persisting them. */
export function validateImportedMmtsTimetable(
  stops: readonly MmtsScheduledStop[],
  routes: readonly MmtsRouteSection[],
  stations: readonly MmtsStation[],
): ImportedMmtsTimetableValidation {
  const issues: RailwayScheduleIssue[] = [];
  if (stops.length === 0) {
    issues.push(makeIssue('TIMETABLE_EMPTY', 'BLOCKING', null, null, null, null, null, 'Imported timetable contains no service-stop rows.'));
  }
  const groups = new Map<string, MmtsScheduledStop[]>();
  for (const stop of stops) {
    const key = `${stop.serviceDate}|${stop.serviceId}|${stop.routeOrSectionId}|${stop.directionId}`;
    const group = groups.get(key) ?? []; group.push(stop); groups.set(key, group);
  }
  const stationIds = new Set(stations.map((station) => station.stationId));
  const serviceIdGroups = new Map<string, MmtsScheduledStop[]>();
  for (const group of groups.values()) {
    const first = group[0];
    const key = `${first.serviceDate}|${first.serviceId}`;
    const existing = serviceIdGroups.get(key) ?? [];
    existing.push(...group); serviceIdGroups.set(key, existing);
  }
  for (const grouped of serviceIdGroups.values()) {
    const groupKeys = new Set(grouped.map((stop) => `${stop.routeOrSectionId}|${stop.directionId}`));
    if (groupKeys.size > 1) issues.push(makeIssue('DUPLICATE_SERVICE_ID', 'BLOCKING', grouped[0].serviceId, null, null, null, null, `Service ID ${grouped[0].serviceId} is used for multiple route/direction records on ${grouped[0].serviceDate}.`));
  }
  for (const group of groups.values()) {
    const sorted = [...group].sort((a, b) => a.stopSequence - b.stopSequence);
    const first = sorted[0];
    if (sorted.some((stop, index) => !Number.isInteger(stop.stopSequence) || stop.stopSequence !== index + 1)) {
      issues.push(makeIssue('STOP_SEQUENCE_INVALID', 'BLOCKING', first.serviceId, first.trainsetId, null, null, null, `Service ${first.serviceId} stop sequence must be unique, contiguous and start at 1.`));
    }
    const route = routes.find((candidate) => (candidate.sectionId === first.routeOrSectionId || candidate.routeId === first.routeOrSectionId) && candidate.directionId === first.directionId);
    if (!route) issues.push(makeIssue('ROUTE_REFERENCE_MISSING', 'BLOCKING', first.serviceId, first.trainsetId, null, null, null, `No imported route section matches ${first.routeOrSectionId} in direction ${first.directionId}.`));
    const ids = sorted.map((stop) => stop.stationId);
    const trainsetIds = new Set(sorted.map((stop) => stop.trainsetId ?? ''));
    if (trainsetIds.size > 1) issues.push(makeIssue('SERVICE_TRAINSET_INCONSISTENT', 'BLOCKING', first.serviceId, null, null, null, null, `Trainset assignment changes within service ${first.serviceId}.`));
    for (const id of ids) if (!stationIds.has(id)) issues.push(makeIssue('STATION_REFERENCE_MISSING', 'BLOCKING', first.serviceId, first.trainsetId, id, null, null, `Station ${id} for service ${first.serviceId} is not in the supplied station snapshot.`));
    if (route && !isContiguousSubsequence(route.orderedStationIds, ids)) issues.push(makeIssue('ROUTE_SEQUENCE_MISMATCH', 'BLOCKING', first.serviceId, first.trainsetId, null, null, null, `Service ${first.serviceId} stops do not follow a contiguous segment of the imported route section.`));
    if (sorted.length < 2) issues.push(makeIssue('STOP_SEQUENCE_INVALID', 'BLOCKING', first.serviceId, first.trainsetId, first.stationId, null, null, `Service ${first.serviceId} requires at least two stops.`));
    const resolved = sorted.map((stop) => ({
      stop,
      arrival: parseLocalInstant(stop.plannedArrivalLocal, stop.timeZone),
      departure: parseLocalInstant(stop.plannedDepartureLocal, stop.timeZone),
    }));
    for (const item of resolved) {
      if ((item.stop.plannedArrivalLocal && item.arrival.kind === 'AMBIGUOUS') || (item.stop.plannedDepartureLocal && item.departure.kind === 'AMBIGUOUS')) issues.push(makeIssue('TIMESTAMP_AMBIGUOUS', 'ADVISORY', first.serviceId, first.trainsetId, item.stop.stationId, null, null, `Repeated local clock time at ${item.stop.stationId} is not disambiguated by the source.`));
      if ((item.stop.plannedArrivalLocal && item.arrival.kind === 'INVALID') || (item.stop.plannedDepartureLocal && item.departure.kind === 'INVALID')) issues.push(makeIssue('TIMESTAMP_INVALID', 'BLOCKING', first.serviceId, first.trainsetId, item.stop.stationId, null, null, `Invalid local timetable time or timezone at ${item.stop.stationId}.`));
      if (item.stop.plannedArrivalLocal === null && item.stop.plannedDepartureLocal === null) issues.push(makeIssue('STOP_TIME_MISSING', 'BLOCKING', first.serviceId, first.trainsetId, item.stop.stationId, null, null, `Stop ${item.stop.stationId} has neither arrival nor departure time.`));
      if (item.arrival.instant !== null && item.departure.instant !== null && item.departure.instant < item.arrival.instant) issues.push(makeIssue('ARRIVAL_DEPARTURE_ORDER', 'BLOCKING', first.serviceId, first.trainsetId, item.stop.stationId, new Date(item.arrival.instant).toISOString(), new Date(item.departure.instant).toISOString(), `Departure precedes arrival at ${item.stop.stationId}.`));
    }
    for (let index = 1; index < resolved.length; index += 1) {
      const previous = resolved[index - 1]; const current = resolved[index];
      if (previous.departure.instant !== null && current.arrival.instant !== null && current.arrival.instant <= previous.departure.instant) {
        issues.push(makeIssue('RUNNING_TIME_INVALID', 'BLOCKING', first.serviceId, first.trainsetId, current.stop.stationId, new Date(previous.departure.instant).toISOString(), new Date(current.arrival.instant).toISOString(), `Running time from ${previous.stop.stationId} to ${current.stop.stationId} must be positive.`));
      }
    }
    issues.push(makeIssue('UNVERIFIED_TIMETABLE', 'ADVISORY', first.serviceId, first.trainsetId, null, null, null, `Service ${first.serviceId} remains unverified from the supplied source.`));
    issues.push(makeIssue('SERVICE_FIELDS_MISSING', 'ADVISORY', first.serviceId, first.trainsetId, null, null, null, `Operating-day recurrence, minimum headway, turnaround and timetable version are not represented in the imported stop rows for ${first.serviceId}.`));
    if (first.trainsetId) issues.push(makeIssue('ELIGIBILITY_UNAVAILABLE', 'ADVISORY', first.serviceId, first.trainsetId, null, null, null, `Trainset ${first.trainsetId} cannot be validated against an authoritative MMTS fleet/eligibility snapshot.`));
  }
  const blockedServiceIds = new Set(issues.filter((issue) => issue.severity === 'BLOCKING' && issue.serviceId).map((issue) => issue.serviceId));
  return {
    status: issues.some((issue) => issue.severity === 'BLOCKING') ? 'INVALID' : issues.length ? 'NEEDS_REVIEW' : 'VALID',
    canUseForOperationalPlanning: false,
    serviceCount: groups.size,
    stopCount: stops.length,
    issues,
  };
}

/** Generate only a clearly synthetic schedule proposal from caller-supplied route/timing assumptions. */
export function generateSyntheticTimetable(request: SyntheticScheduleGenerationRequest): RailwayTimetable {
  if (!request.timetableId.trim() || !request.version.trim() || !request.sourceReference.trim() || !request.routeId.trim() || !request.directionId.trim() || !request.serviceIdPrefix.trim()) throw new RangeError('Timetable, version, source, route, direction and service ID prefix are required.');
  if (!isDate(request.effectiveFrom) || !isDate(request.serviceDate)) throw new RangeError('Effective date and service date must be valid YYYY-MM-DD values.');
  if (!Number.isInteger(request.serviceCount) || request.serviceCount < 1) throw new RangeError('serviceCount must be a positive integer.');
  if (request.serviceCount > 1 && (request.headwayMinutes === null || !Number.isFinite(request.headwayMinutes) || request.headwayMinutes <= 0)) throw new RangeError('A positive explicit headway is required to generate multiple services.');
  if (request.orderedStationIds.length < 2 || new Set(request.orderedStationIds).size !== request.orderedStationIds.length) throw new RangeError('Route station sequence must contain at least two unique station IDs.');
  if (request.segmentRunningMinutes.length !== request.orderedStationIds.length - 1 || request.segmentRunningMinutes.some((minutes) => !Number.isFinite(minutes) || minutes <= 0)) throw new RangeError('Provide a positive running-time value for each consecutive route segment.');
  if (!request.operatingDays.length || request.operatingDays.some((day) => !DAYS.has(day))) throw new RangeError('At least one valid operating day is required.');
  if (request.requiredTurnaroundMinutes !== null && (!Number.isFinite(request.requiredTurnaroundMinutes) || request.requiredTurnaroundMinutes < 0)) throw new RangeError('Turnaround must be a non-negative finite number of minutes.');
  if (!isTimeZone(request.timeZone)) throw new RangeError('A valid IANA timezone is required.');
  const firstDeparture = parseLocalInstant(request.firstDeparture, request.timeZone);
  if (firstDeparture.kind !== 'VALID' || firstDeparture.wallClock === null) throw new RangeError('First departure must be a valid, unambiguous local timestamp in the supplied timezone.');
  for (const stationId of request.orderedStationIds.slice(1, -1)) {
    const dwell = request.dwellMinutesByStationId[stationId];
    if (dwell === undefined || !Number.isFinite(dwell) || dwell < 0) throw new RangeError(`A non-negative explicit dwell time is required at intermediate station ${stationId}.`);
  }
  const services: RailwayService[] = Array.from({ length: request.serviceCount }, (_, serviceIndex) => {
    const shift = serviceIndex * (request.headwayMinutes ?? 0) * 60_000;
    const startWall = firstDeparture.wallClock! + shift;
    let cursor = startWall;
    const stops: RailwayScheduleStop[] = [];
    for (let stationIndex = 0; stationIndex < request.orderedStationIds.length; stationIndex += 1) {
      const stationId = request.orderedStationIds[stationIndex];
      if (stationIndex === 0) {
        stops.push({ stationId, stationSequence: stationIndex + 1, scheduledArrival: null, scheduledDeparture: toInstantString(cursor, request.timeZone), actualArrival: null, actualDeparture: null });
        cursor += request.segmentRunningMinutes[0] * 60_000;
        continue;
      }
      const arrivalWall = cursor;
      const departureWall = stationIndex === request.orderedStationIds.length - 1 ? null : arrivalWall + request.dwellMinutesByStationId[stationId] * 60_000;
      stops.push({ stationId, stationSequence: stationIndex + 1, scheduledArrival: toInstantString(arrivalWall, request.timeZone), scheduledDeparture: departureWall === null ? null : toInstantString(departureWall, request.timeZone), actualArrival: null, actualDeparture: null });
      if (departureWall !== null) cursor = departureWall + request.segmentRunningMinutes[stationIndex] * 60_000;
    }
    return {
      serviceId: `${request.serviceIdPrefix}-${String(serviceIndex + 1).padStart(3, '0')}`,
      trainNumber: request.trainNumber,
      trainsetId: request.trainsetId,
      routeId: request.routeId,
      directionId: request.directionId,
      originStationId: request.orderedStationIds[0],
      destinationStationId: request.orderedStationIds.at(-1)!,
      serviceDate: request.serviceDate,
      timeZone: request.timeZone,
      operatingDays: [...request.operatingDays] as RailwayOperatingDay[],
      minimumHeadwayMinutes: request.headwayMinutes,
      requiredTurnaroundMinutes: request.requiredTurnaroundMinutes,
      timingKind: 'SCHEDULED',
      stops,
    };
  });
  return {
    timetableId: request.timetableId,
    version: request.version,
    effectiveFrom: request.effectiveFrom,
    effectiveTo: null,
    sourceReference: request.sourceReference,
    provenance: 'SYNTHETIC',
    verificationStatus: 'UNVERIFIED',
    status: 'SIMULATED',
    services,
  };
}

function parseInstant(value: string | null): number | null {
  if (!value || !ISO_INSTANT.test(value)) return null;
  const instant = Date.parse(value);
  return Number.isFinite(instant) ? instant : null;
}

function parseLocalInstant(value: string | null, timeZone: string): { kind: 'VALID' | 'INVALID' | 'AMBIGUOUS'; instant: number | null; wallClock: number | null } {
  if (!value || !isTimeZone(timeZone)) return { kind: 'INVALID', instant: null, wallClock: null };
  const match = LOCAL_DATE_TIME.exec(value);
  if (!match) return { kind: 'INVALID', instant: null, wallClock: null };
  const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
  const year = Number(yearText); const month = Number(monthText); const day = Number(dayText);
  const hour = Number(hourText); const minute = Number(minuteText); const second = Number(secondText ?? 0);
  const wallClock = Date.UTC(year, month - 1, day, hour, minute, second);
  const wallDate = new Date(wallClock);
  if (wallDate.getUTCFullYear() !== year || wallDate.getUTCMonth() + 1 !== month || wallDate.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) return { kind: 'INVALID', instant: null, wallClock: null };
  const offsets = new Set<number>();
  for (let hours = -36; hours <= 36; hours += 6) {
    const probe = wallClock + hours * 3_600_000;
    const parts = zonedParts(probe, timeZone);
    const displayedAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    offsets.add(displayedAsUtc - probe);
  }
  const candidates = [...offsets].map((offset) => wallClock - offset).filter((candidate) => {
    const parts = zonedParts(candidate, timeZone);
    return parts.year === year && parts.month === month && parts.day === day && parts.hour === hour && parts.minute === minute && parts.second === second;
  });
  if (candidates.length === 0) return { kind: 'INVALID', instant: null, wallClock };
  if (candidates.length > 1) return { kind: 'AMBIGUOUS', instant: null, wallClock };
  return { kind: 'VALID', instant: candidates[0], wallClock };
}

function zonedParts(instant: number, timeZone: string): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(instant);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return { year: Number(values.year), month: Number(values.month), day: Number(values.day), hour: Number(values.hour), minute: Number(values.minute), second: Number(values.second) };
}

function toInstantString(wallClock: number, timeZone: string): string {
  const date = new Date(wallClock);
  const local = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')} ${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}`;
  const resolved = parseLocalInstant(local, timeZone);
  if (resolved.kind !== 'VALID' || resolved.instant === null) throw new RangeError(`Generated local time ${local} is invalid or ambiguous in ${timeZone}; no schedule was generated.`);
  return new Date(resolved.instant).toISOString();
}

function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() + 1 === month && date.getUTCDate() === day;
}

function isTimeZone(value: string): boolean {
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return Boolean(value); } catch { return false; }
}

function isContiguousSubsequence(route: readonly string[], service: readonly string[]): boolean {
  if (service.length < 2 || service.length > route.length) return false;
  return route.some((_, offset) => service.every((stationId, index) => route[offset + index] === stationId));
}

function count(values: readonly string[]): Map<string, number> {
  const result = new Map<string, number>();
  for (const value of values) result.set(value, (result.get(value) ?? 0) + 1);
  return result;
}

function makeIssue(
  code: RailwayScheduleIssue['code'], severity: RailwayScheduleIssue['severity'], serviceId: string | null,
  trainsetId: string | null, stationId: string | null, periodStart: string | null, periodEnd: string | null, message: string,
): RailwayScheduleIssue {
  return { code, severity, serviceId, trainsetId, stationId, periodStart, periodEnd, message };
}
