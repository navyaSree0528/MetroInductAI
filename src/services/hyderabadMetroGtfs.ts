import { parseCsvTable } from './historicalDemandPipeline';
import type {
  GtfsFeedMetadata,
  GtfsFileValidationSummary,
  GtfsParentStation,
  GtfsPlatformStop,
  GtfsRoute,
  GtfsRoutePattern,
  GtfsRouteShapePoint,
  GtfsScheduledStopTime,
  GtfsServiceCalendar,
  GtfsStationPlatformRelationship,
  GtfsTrip,
  GtfsValidationIssue,
  GtfsValidationReport,
  HyderabadGtfsNetwork,
} from '../types/gtfs';

export interface HyderabadGtfsSourceFiles {
  agency?: string;
  routes?: string;
  stops?: string;
  trips?: string;
  stopTimes?: string;
  calendar?: string;
  calendarDates?: string;
  shapes?: string;
  fareAttributes?: string;
  fareRules?: string;
  feedInfo?: string;
}

export interface RouteAnalysisPatternRow {
  pattern: GtfsRoutePattern;
  routeLabel: string;
  headsign: string | null;
  stationNames: string[];
}

export interface RouteAnalysisNetworkView {
  routes: Array<GtfsRoute & { scheduledTripCount: number; patternCount: number }>;
  patterns: RouteAnalysisPatternRow[];
}

interface SourceRow {
  file: string;
  row: number;
  values: Record<string, string>;
}

interface FileState {
  file: string;
  required: boolean;
  present: boolean;
  totalRows: number;
  rejectedRows: Set<number>;
}

interface ParsedFile {
  rows: SourceRow[];
  state: FileState;
}

const SPECS = {
  agency: { key: 'agency', file: 'agency.txt', required: true, columns: ['agency_id', 'agency_name', 'agency_url', 'agency_timezone'] },
  routes: { key: 'routes', file: 'routes.txt', required: true, columns: ['route_id', 'route_type'] },
  stops: { key: 'stops', file: 'stops.txt', required: true, columns: ['stop_id', 'stop_name', 'location_type'] },
  trips: { key: 'trips', file: 'trips.txt', required: true, columns: ['route_id', 'service_id', 'trip_id'] },
  stopTimes: { key: 'stopTimes', file: 'stop_times.txt', required: true, columns: ['trip_id', 'stop_sequence', 'stop_id', 'arrival_time', 'departure_time'] },
  calendar: { key: 'calendar', file: 'calendar.txt', required: true, columns: ['service_id', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'start_date', 'end_date'] },
  calendarDates: { key: 'calendarDates', file: 'calendar_dates.txt', required: false, columns: ['service_id', 'date', 'exception_type'] },
  shapes: { key: 'shapes', file: 'shapes.txt', required: false, columns: ['shape_id', 'shape_pt_lat', 'shape_pt_lon', 'shape_pt_sequence'] },
  fareAttributes: { key: 'fareAttributes', file: 'fare_attributes.txt', required: false, columns: ['fare_id', 'price', 'currency_type', 'payment_method', 'transfers'] },
  fareRules: { key: 'fareRules', file: 'fare_rules.txt', required: false, columns: ['fare_id'] },
  feedInfo: { key: 'feedInfo', file: 'feed_info.txt', required: false, columns: ['feed_publisher_name', 'feed_start_date', 'feed_end_date'] },
} as const;

function value(row: SourceRow, key: string): string {
  return (row.values[key] ?? '').trim();
}

function optional(valueText: string): string | null {
  return valueText === '' ? null : valueText;
}

function parseFiniteNumber(text: string): number | null {
  if (text.trim() === '') return null;
  const result = Number(text);
  return Number.isFinite(result) ? result : null;
}

function parseDate(text: string): string | null {
  if (!/^\d{8}$/.test(text)) return null;
  const year = Number(text.slice(0, 4));
  const month = Number(text.slice(4, 6));
  const day = Number(text.slice(6, 8));
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
}

function parseGtfsTime(text: string): number | null {
  const match = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(text);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (minutes > 59 || seconds > 59 || hours > 99) return null;
  return hours * 3600 + minutes * 60 + seconds;
}

function parseBooleanFlag(text: string): boolean | null {
  if (text === '1') return true;
  if (text === '0') return false;
  return null;
}

function validCoordinates(row: SourceRow, reject: (row: SourceRow, code: string, message: string) => void): { latitude: number | null; longitude: number | null } {
  const latText = value(row, 'stop_lat');
  const lonText = value(row, 'stop_lon');
  if (!latText && !lonText) return { latitude: null, longitude: null };
  const latitude = parseFiniteNumber(latText);
  const longitude = parseFiniteNumber(lonText);
  if (latitude === null || longitude === null || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    reject(row, 'INVALID_COORDINATES', 'Coordinates must be a valid latitude/longitude pair within geographic bounds.');
    return { latitude: null, longitude: null };
  }
  return { latitude, longitude };
}

/** Parses and validates the supplied static GTFS snapshot without changing source files. */
export function ingestHyderabadMetroGtfs(source: HyderabadGtfsSourceFiles): HyderabadGtfsNetwork {
  const issues: GtfsValidationIssue[] = [];
  const fileStates = new Map<string, FileState>();
  const rejectedKeys = new Set<string>();

  const issue = (severity: 'ERROR' | 'WARNING', row: SourceRow | null, file: string, code: string, message: string) => {
    issues.push({ severity, file, row: row?.row ?? null, code, message });
    if (severity === 'ERROR' && row) {
      const state = fileStates.get(file);
      state?.rejectedRows.add(row.row);
      rejectedKeys.add(`${file}:${row.row}`);
    }
  };
  const reject = (row: SourceRow, code: string, message: string) => issue('ERROR', row, row.file, code, message);

  const parseFile = (spec: (typeof SPECS)[keyof typeof SPECS]): ParsedFile => {
    const rawText = source[spec.key as keyof HyderabadGtfsSourceFiles];
    const state: FileState = { file: spec.file, required: spec.required, present: typeof rawText === 'string', totalRows: 0, rejectedRows: new Set() };
    fileStates.set(spec.file, state);
    if (typeof rawText !== 'string') {
      if (spec.required) issue('ERROR', null, spec.file, 'MISSING_REQUIRED_FILE', `Required GTFS file ${spec.file} is missing.`);
      else if (spec.key === 'calendarDates') issue('WARNING', null, spec.file, 'NO_SERVICE_EXCEPTIONS', 'calendar_dates.txt is absent; no service exceptions are available in this snapshot.');
      return { rows: [], state };
    }
    let table;
    try {
      table = parseCsvTable(rawText);
    } catch (error) {
      issue('ERROR', null, spec.file, 'CSV_PARSE_FAILED', error instanceof Error ? error.message : 'GTFS CSV could not be parsed.');
      return { rows: [], state };
    }
    state.totalRows = table.rows.length;
    if (table.headers.length === 0) {
      issue('ERROR', null, spec.file, 'EMPTY_FILE', 'GTFS file has no header row.');
      return { rows: [], state };
    }
    const headerSet = new Set(table.headers);
    if (headerSet.size !== table.headers.length) issue('ERROR', null, spec.file, 'DUPLICATE_COLUMNS', 'GTFS file contains duplicate column names.');
    const missing = spec.columns.filter((column) => !headerSet.has(column));
    if (missing.length) {
      issue('ERROR', null, spec.file, 'MISSING_REQUIRED_COLUMNS', `Missing required columns: ${missing.join(', ')}.`);
      for (let index = 0; index < table.rows.length; index += 1) state.rejectedRows.add(index + 2);
      return { rows: [], state };
    }
    const rows = table.rows.map((cells, index) => {
      const values = Object.fromEntries(table.headers.map((header, column) => [header, cells[column] ?? '']));
      const row: SourceRow = { file: spec.file, row: index + 2, values };
      if (cells.length !== table.headers.length) reject(row, 'MALFORMED_ROW_WIDTH', `Expected ${table.headers.length} fields but found ${cells.length}.`);
      return row;
    });
    return { rows, state };
  };

  const parsed = Object.fromEntries(Object.entries(SPECS).map(([key, spec]) => [key, parseFile(spec)])) as Record<keyof typeof SPECS, ParsedFile>;
  const rows = (key: keyof typeof SPECS) => parsed[key].rows;
  const uniqueIndex = (tableRows: SourceRow[], field: string, tableName: string): Map<string, SourceRow> => {
    const result = new Map<string, SourceRow>();
    const candidates = new Map<string, SourceRow[]>();
    for (const row of tableRows) {
      const id = value(row, field);
      if (!id) {
        reject(row, 'MISSING_IDENTIFIER', `${field} is required.`);
        continue;
      }
      const matchingRows = candidates.get(id) ?? [];
      matchingRows.push(row);
      candidates.set(id, matchingRows);
    }
    for (const [id, matchingRows] of candidates) {
      if (matchingRows.length > 1) {
        for (const row of matchingRows) reject(row, 'DUPLICATE_IDENTIFIER', `${tableName} identifier ${id} is duplicated.`);
      } else if (!rejectedKeys.has(`${matchingRows[0].file}:${matchingRows[0].row}`)) {
        result.set(id, matchingRows[0]);
      }
    }
    return result;
  };

  const agencyRows = uniqueIndex(rows('agency'), 'agency_id', 'Agency');
  const routeRows = uniqueIndex(rows('routes'), 'route_id', 'Route');
  const stopRows = uniqueIndex(rows('stops'), 'stop_id', 'Stop');
  const tripRows = uniqueIndex(rows('trips'), 'trip_id', 'Trip');
  const calendarRows = uniqueIndex(rows('calendar'), 'service_id', 'Service');

  const routes: GtfsRoute[] = [];
  for (const row of routeRows.values()) {
    const routeType = Number(value(row, 'route_type'));
    const agencyId = optional(value(row, 'agency_id'));
    if (!Number.isInteger(routeType) || routeType < 0 || routeType > 999) reject(row, 'INVALID_ROUTE_TYPE', 'route_type must be a non-negative GTFS integer.');
    if (agencyId && !agencyRows.has(agencyId)) reject(row, 'UNKNOWN_AGENCY', `agency_id ${agencyId} does not identify a valid agency row.`);
    if (rejectedKeys.has(`${row.file}:${row.row}`)) continue;
    routes.push({ routeId: value(row, 'route_id'), agencyId, shortName: optional(value(row, 'route_short_name')), longName: optional(value(row, 'route_long_name')), routeType, color: optional(value(row, 'route_color')), textColor: optional(value(row, 'route_text_color')) });
  }
  const routeById = new Map(routes.map((route) => [route.routeId, route]));

  const rawStopMetadata = new Map<string, { row: SourceRow; locationType: number; name: string; latitude: number | null; longitude: number | null; parentId: string | null }>();
  for (const row of stopRows.values()) {
    const locationTypeText = value(row, 'location_type');
    const locationType = locationTypeText === '' ? 0 : Number(locationTypeText);
    if (!Number.isInteger(locationType) || locationType < 0 || locationType > 4) {
      reject(row, 'UNRECOGNIZED_LOCATION_TYPE', `location_type ${locationTypeText || '(blank)'} is not a recognized GTFS location type.`);
      continue;
    }
    const name = value(row, 'stop_name');
    if (!name) reject(row, 'MISSING_STOP_NAME', 'stop_name is required.');
    const coordinates = validCoordinates(row, reject);
    rawStopMetadata.set(value(row, 'stop_id'), { row, locationType, name, ...coordinates, parentId: optional(value(row, 'parent_station')) });
  }
  for (const [stopId, meta] of rawStopMetadata) {
    if (meta.parentId) {
      const parent = rawStopMetadata.get(meta.parentId);
      if (!parent) reject(meta.row, 'UNKNOWN_PARENT_STATION', `parent_station ${meta.parentId} does not identify a known stop.`);
      else if (meta.locationType === 0 && parent.locationType !== 1) reject(meta.row, 'INVALID_PLATFORM_PARENT', 'A platform stop must reference a parent station with location_type=1.');
      else if (meta.locationType === 1) reject(meta.row, 'INVALID_STATION_PARENT', 'A parent station must not itself have a parent_station value.');
    } else if (meta.locationType === 0) {
      reject(meta.row, 'MISSING_PLATFORM_PARENT', 'A platform stop must reference its parent station by stop_id.');
    }
    void stopId;
  }
  const parentStations: GtfsParentStation[] = [...rawStopMetadata.entries()]
    .filter(([, item]) => item.locationType === 1 && !rejectedKeys.has(`${item.row.file}:${item.row.row}`))
    .map(([stationId, item]) => ({ stationId, name: item.name, latitude: item.latitude, longitude: item.longitude, platformStopIds: [] }));
  const stationById = new Map(parentStations.map((station) => [station.stationId, station]));
  const platformStops: GtfsPlatformStop[] = [];
  const stationPlatformRelationships: GtfsStationPlatformRelationship[] = [];
  for (const [stopId, item] of rawStopMetadata) {
    if (item.locationType !== 0 || rejectedKeys.has(`${item.row.file}:${item.row.row}`) || !item.parentId) continue;
    const station = stationById.get(item.parentId);
    if (!station) continue;
    const platformCode = optional(value(item.row, 'platform_code'));
    platformStops.push({ stopId, name: item.name, parentStationId: station.stationId, platformCode, latitude: item.latitude, longitude: item.longitude });
    station.platformStopIds.push(stopId);
    stationPlatformRelationships.push({ stationId: station.stationId, platformStopId: stopId, platformCode });
  }
  const platformByStopId = new Map(platformStops.map((stop) => [stop.stopId, stop]));

  const serviceCalendars: GtfsServiceCalendar[] = [];
  for (const row of calendarRows.values()) {
    const startDate = parseDate(value(row, 'start_date'));
    const endDate = parseDate(value(row, 'end_date'));
    const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;
    const flags = Object.fromEntries(days.map((day) => [day, parseBooleanFlag(value(row, day))])) as Record<(typeof days)[number], boolean | null>;
    if (!startDate || !endDate || startDate > endDate) reject(row, 'INVALID_CALENDAR_RANGE', 'Calendar dates must be valid YYYYMMDD values with start_date no later than end_date.');
    if (days.some((day) => flags[day] === null)) reject(row, 'INVALID_CALENDAR_DAY_FLAG', 'Calendar day flags must be 0 or 1.');
    if (rejectedKeys.has(`${row.file}:${row.row}`)) continue;
    serviceCalendars.push({ serviceId: value(row, 'service_id'), weekdays: flags as GtfsServiceCalendar['weekdays'], startDate: startDate!, endDate: endDate!, scheduledTripCount: 0 });
  }
  const calendarByServiceId = new Map(serviceCalendars.map((calendar) => [calendar.serviceId, calendar]));

  const shapePointsById = new Map<string, GtfsRouteShapePoint[]>();
  const shapeSequenceKeys = new Set<string>();
  const routeShapes: GtfsRouteShapePoint[] = [];
  for (const row of rows('shapes')) {
    const shapeId = value(row, 'shape_id');
    const sequence = Number(value(row, 'shape_pt_sequence'));
    const latitude = parseFiniteNumber(value(row, 'shape_pt_lat'));
    const longitude = parseFiniteNumber(value(row, 'shape_pt_lon'));
    const distanceText = value(row, 'shape_dist_traveled');
    const distance = distanceText === '' ? null : parseFiniteNumber(distanceText);
    if (!shapeId) reject(row, 'MISSING_SHAPE_ID', 'shape_id is required.');
    if (!Number.isInteger(sequence) || sequence < 1) reject(row, 'INVALID_SHAPE_SEQUENCE', 'shape_pt_sequence must be a positive integer.');
    if (latitude === null || longitude === null || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) reject(row, 'INVALID_SHAPE_COORDINATES', 'Shape coordinates are missing or outside geographic bounds.');
    if (distanceText !== '' && (distance === null || distance < 0)) reject(row, 'INVALID_SHAPE_DISTANCE', 'shape_dist_traveled must be a non-negative finite number when provided.');
    const sequenceKey = `${shapeId}:${sequence}`;
    if (shapeSequenceKeys.has(sequenceKey)) reject(row, 'DUPLICATE_SHAPE_SEQUENCE', `Shape ${shapeId} has a duplicate point sequence ${sequence}.`);
    shapeSequenceKeys.add(sequenceKey);
    if (rejectedKeys.has(`${row.file}:${row.row}`)) continue;
    const point: GtfsRouteShapePoint = { shapeId, sequence, latitude: latitude!, longitude: longitude!, distanceTravelled: distance };
    routeShapes.push(point);
    const points = shapePointsById.get(shapeId) ?? [];
    points.push(point);
    shapePointsById.set(shapeId, points);
  }

  const tripValues: Array<{ row: SourceRow; trip: GtfsTrip }> = [];
  const tripById = new Map<string, GtfsTrip>();
  const sourceTripRowById = new Map<string, SourceRow>();
  for (const row of tripRows.values()) {
    const tripId = value(row, 'trip_id');
    const routeId = value(row, 'route_id');
    const serviceId = value(row, 'service_id');
    const shapeId = optional(value(row, 'shape_id'));
    if (!routeById.has(routeId)) reject(row, 'UNKNOWN_ROUTE', `route_id ${routeId} does not identify a valid route.`);
    if (!calendarByServiceId.has(serviceId)) reject(row, 'UNKNOWN_SERVICE', `service_id ${serviceId} does not identify a valid calendar service.`);
    if (shapeId && parsed.shapes.state.present && !shapePointsById.has(shapeId)) reject(row, 'UNKNOWN_SHAPE', `shape_id ${shapeId} has no valid shape points.`);
    const directionId = optional(value(row, 'direction_id'));
    if (directionId !== null && directionId !== '0' && directionId !== '1') reject(row, 'INVALID_DIRECTION_ID', 'GTFS direction_id must be 0 or 1 when supplied.');
    if (!rejectedKeys.has(`${row.file}:${row.row}`)) {
      const trip: GtfsTrip = { tripId, routeId, serviceId, directionId, headsign: optional(value(row, 'trip_headsign')), blockId: optional(value(row, 'block_id')), shapeId, routePatternId: null };
      tripValues.push({ row, trip });
      tripById.set(tripId, trip);
      sourceTripRowById.set(tripId, row);
    }
  }

  const stopRowsByTrip = new Map<string, SourceRow[]>();
  for (const row of rows('stopTimes')) {
    const tripId = value(row, 'trip_id');
    const group = stopRowsByTrip.get(tripId) ?? [];
    group.push(row);
    stopRowsByTrip.set(tripId, group);
    if (!tripById.has(tripId)) reject(row, 'UNKNOWN_TRIP', `trip_id ${tripId} does not identify a valid trip.`);
    if (!platformByStopId.has(value(row, 'stop_id'))) reject(row, 'UNKNOWN_PLATFORM_STOP', `stop_id ${value(row, 'stop_id')} is not a valid platform stop with a parent station.`);
    const sequenceText = value(row, 'stop_sequence');
    if (!/^\d+$/.test(sequenceText) || Number(sequenceText) < 1) reject(row, 'INVALID_STOP_SEQUENCE', 'stop_sequence must be a positive integer.');
    const arrivalText = value(row, 'arrival_time');
    const departureText = value(row, 'departure_time');
    const arrival = arrivalText ? parseGtfsTime(arrivalText) : null;
    const departure = departureText ? parseGtfsTime(departureText) : null;
    if (arrivalText && arrival === null) reject(row, 'MALFORMED_ARRIVAL_TIME', `arrival_time ${arrivalText} is not a valid GTFS time.`);
    if (departureText && departure === null) reject(row, 'MALFORMED_DEPARTURE_TIME', `departure_time ${departureText} is not a valid GTFS time.`);
    if (!arrivalText && !departureText) reject(row, 'MISSING_STOP_TIME', 'At least one of arrival_time or departure_time must be present.');
    const timepoint = optional(value(row, 'timepoint'));
    if (timepoint !== null && timepoint !== '0' && timepoint !== '1') reject(row, 'INVALID_TIMEPOINT', 'timepoint must be 0 or 1 when supplied.');
    if (arrival !== null && departure !== null && arrival > departure) reject(row, 'ARRIVAL_AFTER_DEPARTURE', 'arrival_time must not be later than departure_time at the same stop.');
    const distanceText = value(row, 'shape_dist_traveled');
    const distance = distanceText ? parseFiniteNumber(distanceText) : null;
    if (distanceText && (distance === null || distance < 0)) reject(row, 'INVALID_STOP_SHAPE_DISTANCE', 'shape_dist_traveled must be a non-negative finite number when supplied.');
  }

  const scheduledStopTimes: GtfsScheduledStopTime[] = [];
  const validStopsByTrip = new Map<string, GtfsScheduledStopTime[]>();
  for (const [tripId, group] of stopRowsByTrip) {
    const seenSequences = new Map<number, SourceRow>();
    const validGroup: Array<{ row: SourceRow; stop: GtfsScheduledStopTime }> = [];
    for (const row of group) {
      const sequence = Number(value(row, 'stop_sequence'));
      const previous = seenSequences.get(sequence);
      if (Number.isInteger(sequence) && previous) {
        reject(previous, 'DUPLICATE_STOP_SEQUENCE', `Trip ${tripId} has duplicate stop_sequence ${sequence}.`);
        reject(row, 'DUPLICATE_STOP_SEQUENCE', `Trip ${tripId} has duplicate stop_sequence ${sequence}.`);
      } else if (Number.isInteger(sequence)) seenSequences.set(sequence, row);
      if (rejectedKeys.has(`${row.file}:${row.row}`)) continue;
      const platform = platformByStopId.get(value(row, 'stop_id'));
      if (!platform) continue;
      const arrivalTime = optional(value(row, 'arrival_time'));
      const departureTime = optional(value(row, 'departure_time'));
      const stop: GtfsScheduledStopTime = {
        tripId,
        stopSequence: sequence,
        platformStopId: platform.stopId,
        stationId: platform.parentStationId,
        arrivalTime,
        departureTime,
        arrivalSecondsAfterServiceDayStart: arrivalTime ? parseGtfsTime(arrivalTime) : null,
        departureSecondsAfterServiceDayStart: departureTime ? parseGtfsTime(departureTime) : null,
        timepoint: value(row, 'timepoint') === '' ? null : value(row, 'timepoint') === '1',
        shapeDistanceTravelled: value(row, 'shape_dist_traveled') ? parseFiniteNumber(value(row, 'shape_dist_traveled')) : null,
      };
      validGroup.push({ row, stop });
    }
    validGroup.sort((left, right) => left.stop.stopSequence - right.stop.stopSequence);
    if (group.some((row) => rejectedKeys.has(`${row.file}:${row.row}`))) {
      for (const item of validGroup) reject(item.row, 'TRIP_PATH_REJECTED', `Trip ${tripId} is excluded because one or more stop-time records are invalid.`);
      const trip = tripById.get(tripId);
      const sourceTripRow = sourceTripRowById.get(tripId);
      if (trip && sourceTripRow) reject(sourceTripRow, 'TRIP_PATTERN_INCOMPLETE', `Trip ${tripId} contains invalid stop-time rows and is excluded from reconstructed patterns.`);
      tripById.delete(tripId);
      continue;
    }
    if (validGroup.length < 2) {
      for (const item of validGroup) reject(item.row, 'TRIP_HAS_INSUFFICIENT_STOPS', `Trip ${tripId} needs at least two valid ordered platform stops.`);
      const trip = tripById.get(tripId);
      const sourceTripRow = sourceTripRowById.get(tripId);
      if (trip && sourceTripRow) reject(sourceTripRow, 'TRIP_PATTERN_INCOMPLETE', `Trip ${tripId} has no complete path with at least two valid stops.`);
      tripById.delete(tripId);
      continue;
    }
    let previousTime: number | null = null;
    for (const item of validGroup) {
      const currentArrival = item.stop.arrivalSecondsAfterServiceDayStart ?? item.stop.departureSecondsAfterServiceDayStart;
      if (currentArrival !== null && previousTime !== null && currentArrival < previousTime) {
        reject(item.row, 'NON_MONOTONIC_TRIP_TIME', `Trip ${tripId} has a scheduled time earlier than the preceding stop.`);
      }
      const currentDeparture = item.stop.departureSecondsAfterServiceDayStart ?? item.stop.arrivalSecondsAfterServiceDayStart;
      if (currentDeparture !== null) previousTime = currentDeparture;
    }
    if (validGroup.some((item) => rejectedKeys.has(`${item.row.file}:${item.row.row}`))) {
      const trip = tripById.get(tripId);
      const sourceTripRow = sourceTripRowById.get(tripId);
      if (trip && sourceTripRow) reject(sourceTripRow, 'TRIP_PATTERN_INCOMPLETE', `Trip ${tripId} contains invalid stop-time rows and is excluded from reconstructed patterns.`);
      tripById.delete(tripId);
      continue;
    }
    const stops = validGroup.map((item) => item.stop);
    validStopsByTrip.set(tripId, stops);
    scheduledStopTimes.push(...stops);
  }

  interface PatternGroup {
    routeId: string;
    directionId: string | null;
    orderedStationIds: string[];
    platformSequences: string[][];
    tripIds: string[];
    serviceTripCounts: Record<string, number>;
    shapeIds: Set<string>;
  }
  const groupsBySignature = new Map<string, PatternGroup>();
  const signatureByTrip = new Map<string, string>();
  for (const { trip } of tripValues) {
    if (!tripById.has(trip.tripId)) continue;
    const stops = validStopsByTrip.get(trip.tripId);
    if (!stops) continue;
    const orderedStationIds = stops.map((stop) => stop.stationId);
    const signature = JSON.stringify([trip.routeId, trip.directionId, orderedStationIds]);
    const group = groupsBySignature.get(signature) ?? {
      routeId: trip.routeId,
      directionId: trip.directionId,
      orderedStationIds,
      platformSequences: [stops.map((stop) => stop.platformStopId)],
      tripIds: [],
      serviceTripCounts: {},
      shapeIds: new Set<string>(),
    };
    const platformSequence = stops.map((stop) => stop.platformStopId);
    if (!group.platformSequences.some((candidate) => candidate.join('\u0000') === platformSequence.join('\u0000'))) {
      group.platformSequences.push(platformSequence);
    }
    group.tripIds.push(trip.tripId);
    group.serviceTripCounts[trip.serviceId] = (group.serviceTripCounts[trip.serviceId] ?? 0) + 1;
    if (trip.shapeId) group.shapeIds.add(trip.shapeId);
    groupsBySignature.set(signature, group);
    signatureByTrip.set(trip.tripId, signature);
  }
  const groupedByDirection = new Map<string, PatternGroup[]>();
  for (const group of groupsBySignature.values()) {
    const key = JSON.stringify([group.routeId, group.directionId]);
    const siblings = groupedByDirection.get(key) ?? [];
    siblings.push(group);
    groupedByDirection.set(key, siblings);
  }
  const isProperContiguousSubsequence = (shorter: string[], longer: string[]) => {
    if (shorter.length >= longer.length) return false;
    for (let start = 0; start <= longer.length - shorter.length; start += 1) {
      if (shorter.every((stationId, index) => stationId === longer[start + index])) return true;
    }
    return false;
  };
  const routePatterns: GtfsRoutePattern[] = [];
  const groupPatternId = new Map<string, string>();
  for (const [directionKey, siblingGroups] of groupedByDirection) {
    siblingGroups.sort((left, right) => JSON.stringify(left.orderedStationIds).localeCompare(JSON.stringify(right.orderedStationIds)));
    siblingGroups.forEach((group, index) => {
      const patternId = `pattern:${encodeURIComponent(group.routeId)}:${encodeURIComponent(group.directionId ?? 'unspecified')}:${index + 1}`;
      const shortTurn = siblingGroups.some((candidate) => candidate !== group && isProperContiguousSubsequence(group.orderedStationIds, candidate.orderedStationIds));
      const variationKind: GtfsRoutePattern['variationKind'] = shortTurn
        ? 'SHORT_TURN_CANDIDATE'
        : siblingGroups.length === 1 ? 'STANDARD' : 'VARIANT';
      const signature = JSON.stringify([group.routeId, group.directionId, group.orderedStationIds]);
      groupPatternId.set(signature, patternId);
      routePatterns.push({
        patternId,
        routeId: group.routeId,
        directionId: group.directionId,
        orderedStationIds: [...group.orderedStationIds],
        platformStopSequenceVariants: group.platformSequences.map((sequence) => [...sequence]),
        tripIds: [...group.tripIds].sort(),
        serviceTripCounts: { ...group.serviceTripCounts },
        shapeIds: [...group.shapeIds].sort(),
        scheduledTripCount: group.tripIds.length,
        variationKind,
      });
    });
  }
  for (const trip of tripById.values()) {
    const signature = signatureByTrip.get(trip.tripId);
    if (signature) trip.routePatternId = groupPatternId.get(signature) ?? null;
  }
  const trips = [...tripById.values()];
  for (const calendar of serviceCalendars) calendar.scheduledTripCount = 0;
  for (const trip of trips) {
    const calendar = calendarByServiceId.get(trip.serviceId);
    if (calendar) calendar.scheduledTripCount += 1;
  }

  const fareRows = uniqueIndex(rows('fareAttributes'), 'fare_id', 'Fare');
  const fareIds = new Set(fareRows.keys());
  for (const row of fareRows.values()) {
    const price = parseFiniteNumber(value(row, 'price'));
    if (price === null || price < 0) reject(row, 'INVALID_FARE_PRICE', 'Fare price must be a non-negative finite amount.');
    if (!/^[A-Z]{3}$/.test(value(row, 'currency_type'))) reject(row, 'INVALID_CURRENCY_CODE', 'currency_type must use a three-letter uppercase currency code.');
    if (!['0', '1'].includes(value(row, 'payment_method'))) reject(row, 'INVALID_PAYMENT_METHOD', 'payment_method must be 0 or 1.');
    if (!['', '0', '1', '2'].includes(value(row, 'transfers'))) reject(row, 'INVALID_TRANSFER_COUNT', 'transfers must be blank, 0, 1 or 2.');
  }
  for (const row of rows('fareRules')) {
    const fareId = value(row, 'fare_id');
    const routeId = optional(value(row, 'route_id'));
    if (!fareIds.has(fareId)) reject(row, 'UNKNOWN_FARE', `fare_id ${fareId} does not identify a fare_attributes row.`);
    if (routeId && !routeById.has(routeId)) reject(row, 'UNKNOWN_FARE_ROUTE', `route_id ${routeId} does not identify a valid route.`);
  }
  for (const calendarDateRow of rows('calendarDates')) {
    if (!calendarByServiceId.has(value(calendarDateRow, 'service_id'))) reject(calendarDateRow, 'UNKNOWN_EXCEPTION_SERVICE', `service_id ${value(calendarDateRow, 'service_id')} does not identify a base service calendar.`);
    if (!parseDate(value(calendarDateRow, 'date'))) reject(calendarDateRow, 'INVALID_EXCEPTION_DATE', 'calendar_dates date must be a valid YYYYMMDD value.');
    if (!['1', '2'].includes(value(calendarDateRow, 'exception_type'))) reject(calendarDateRow, 'INVALID_EXCEPTION_TYPE', 'exception_type must be 1 (added) or 2 (removed).');
  }

  const agency = [...agencyRows.values()].find((row) => !rejectedKeys.has(`${row.file}:${row.row}`));
  if (!agency) issue('ERROR', null, 'agency.txt', 'NO_VALID_AGENCY', 'No valid agency row is available for network metadata.');
  const feedInfo = rows('feedInfo')[0];
  const feedStart = feedInfo ? parseDate(value(feedInfo, 'feed_start_date')) : null;
  const feedEnd = feedInfo ? parseDate(value(feedInfo, 'feed_end_date')) : null;
  if (feedInfo && (!feedStart || !feedEnd || feedStart > feedEnd)) reject(feedInfo, 'INVALID_FEED_DATE_RANGE', 'feed_info dates must be valid YYYYMMDD values with feed_start_date no later than feed_end_date.');
  const timezone = agency ? value(agency, 'agency_timezone') : 'UNKNOWN';
  if (timezone) {
    try { new Intl.DateTimeFormat('en', { timeZone: timezone }); }
    catch { if (agency) reject(agency, 'INVALID_AGENCY_TIMEZONE', `agency_timezone ${timezone} is not recognized by the runtime.`); }
  } else if (agency) reject(agency, 'MISSING_AGENCY_TIMEZONE', 'agency_timezone is required for scheduled service times.');

  const fileSummaries: GtfsFileValidationSummary[] = [...fileStates.values()].map((state) => ({
    file: state.file,
    required: state.required,
    present: state.present,
    totalRows: state.totalRows,
    rejectedRows: state.rejectedRows.size,
    acceptedRows: Math.max(0, state.totalRows - state.rejectedRows.size),
  }));
  const errorCount = issues.filter((entry) => entry.severity === 'ERROR').length;
  const warningCount = issues.filter((entry) => entry.severity === 'WARNING').length;
  const acceptedRecordCount = fileSummaries.reduce((sum, file) => sum + file.acceptedRows, 0);
  const rejectedRecordCount = fileSummaries.reduce((sum, file) => sum + file.rejectedRows, 0);
  const validation: GtfsValidationReport = {
    status: errorCount > 0 ? 'INVALID' : warningCount > 0 ? 'VALID_WITH_WARNINGS' : 'VALID',
    acceptedRecordCount,
    rejectedRecordCount,
    errorCount,
    warningCount,
    files: fileSummaries,
    issues,
  };
  const metadata: GtfsFeedMetadata = {
    publisherName: feedInfo ? optional(value(feedInfo, 'feed_publisher_name')) : null,
    publisherUrl: feedInfo ? optional(value(feedInfo, 'feed_publisher_url')) : null,
    language: feedInfo ? optional(value(feedInfo, 'feed_lang')) : null,
    feedStartDate: feedStart,
    feedEndDate: feedEnd,
    timezone: timezone || 'UNKNOWN',
    agencyId: agency ? value(agency, 'agency_id') : 'UNKNOWN',
    agencyName: agency ? value(agency, 'agency_name') : 'Unknown agency',
    agencyUrl: agency ? optional(value(agency, 'agency_url')) : null,
  };
  for (const points of shapePointsById.values()) points.sort((left, right) => left.sequence - right.sequence);

  return {
    metadata,
    routes,
    parentStations,
    platformStops,
    stationPlatformRelationships,
    trips,
    routePatterns,
    serviceCalendars,
    scheduledStopTimes,
    routeShapes,
    validation,
  };
}

/** Creates the display projection used by Route Analysis without deriving passenger demand. */
export function createRouteAnalysisNetworkView(network: HyderabadGtfsNetwork): RouteAnalysisNetworkView {
  const tripCountByRoute = new Map<string, number>();
  const patternCountByRoute = new Map<string, number>();
  const tripById = new Map(network.trips.map((trip) => [trip.tripId, trip]));
  const stationNameById = new Map(network.parentStations.map((station) => [station.stationId, station.name]));
  for (const trip of network.trips) tripCountByRoute.set(trip.routeId, (tripCountByRoute.get(trip.routeId) ?? 0) + 1);
  for (const pattern of network.routePatterns) patternCountByRoute.set(pattern.routeId, (patternCountByRoute.get(pattern.routeId) ?? 0) + 1);
  const routeLabelById = new Map(network.routes.map((route) => [route.routeId, route.shortName ?? route.routeId]));
  return {
    routes: network.routes.map((route) => ({
      ...route,
      scheduledTripCount: tripCountByRoute.get(route.routeId) ?? 0,
      patternCount: patternCountByRoute.get(route.routeId) ?? 0,
    })),
    patterns: network.routePatterns.map((pattern) => ({
      pattern,
      routeLabel: routeLabelById.get(pattern.routeId) ?? pattern.routeId,
      headsign: pattern.tripIds.map((tripId) => tripById.get(tripId)?.headsign).find((headsign): headsign is string => Boolean(headsign)) ?? null,
      stationNames: pattern.orderedStationIds.map((stationId) => stationNameById.get(stationId) ?? `[${stationId}]`),
    })),
  };
}
