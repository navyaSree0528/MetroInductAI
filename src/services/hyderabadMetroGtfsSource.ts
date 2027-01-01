import agencyUrl from '../../data/raw/hmrl_gtfs/2026-12-01/agency.txt?url';
import routesUrl from '../../data/raw/hmrl_gtfs/2026-12-01/routes.txt?url';
import stopsUrl from '../../data/raw/hmrl_gtfs/2026-12-01/stops.txt?url';
import tripsUrl from '../../data/raw/hmrl_gtfs/2026-12-01/trips.txt?url';
import stopTimesUrl from '../../data/raw/hmrl_gtfs/2026-12-01/stop_times.txt?url';
import calendarUrl from '../../data/raw/hmrl_gtfs/2026-12-01/calendar.txt?url';
import shapesUrl from '../../data/raw/hmrl_gtfs/2026-12-01/shapes.txt?url';
import fareAttributesUrl from '../../data/raw/hmrl_gtfs/2026-12-01/fare_attributes.txt?url';
import fareRulesUrl from '../../data/raw/hmrl_gtfs/2026-12-01/fare_rules.txt?url';
import feedInfoUrl from '../../data/raw/hmrl_gtfs/2026-12-01/feed_info.txt?url';
import { ingestHyderabadMetroGtfs } from './hyderabadMetroGtfs';
import type { HyderabadGtfsSourceFiles } from './hyderabadMetroGtfs';
import type { HyderabadGtfsNetwork } from '../types/gtfs';

export const HYDERABAD_GTFS_SNAPSHOT_REFERENCE = 'data/raw/hmrl_gtfs/2026-12-01';

async function readGtfsAsset(url: string, fileName: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${fileName} could not be loaded (${response.status}).`);
  return response.text();
}

/** Loads the checked-in static feed snapshot as Vite assets and validates it in memory. */
export async function loadHyderabadMetroNetwork(): Promise<HyderabadGtfsNetwork> {
  const assets = await Promise.all([
    readGtfsAsset(agencyUrl, 'agency.txt'),
    readGtfsAsset(routesUrl, 'routes.txt'),
    readGtfsAsset(stopsUrl, 'stops.txt'),
    readGtfsAsset(tripsUrl, 'trips.txt'),
    readGtfsAsset(stopTimesUrl, 'stop_times.txt'),
    readGtfsAsset(calendarUrl, 'calendar.txt'),
    readGtfsAsset(shapesUrl, 'shapes.txt'),
    readGtfsAsset(fareAttributesUrl, 'fare_attributes.txt'),
    readGtfsAsset(fareRulesUrl, 'fare_rules.txt'),
    readGtfsAsset(feedInfoUrl, 'feed_info.txt'),
  ]);
  const source: HyderabadGtfsSourceFiles = {
    agency: assets[0],
    routes: assets[1],
    stops: assets[2],
    trips: assets[3],
    stopTimes: assets[4],
    calendar: assets[5],
    shapes: assets[6],
    fareAttributes: assets[7],
    fareRules: assets[8],
    feedInfo: assets[9],
    // The source snapshot has no calendar_dates.txt. The validator reports this explicitly.
  };
  return ingestHyderabadMetroGtfs(source);
}
