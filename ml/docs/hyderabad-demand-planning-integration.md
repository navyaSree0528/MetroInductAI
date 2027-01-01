# Hyderabad demand and planning integration boundary

## Current behavior

The Hyderabad inference API returns one-hour-ahead passenger entries for station/route series. The existing service requirement and allocation path accepts only a compatible passenger count for a train-load window. Those measurements are not interchangeable, and this repository has no verified station-entry-to-train-load conversion. Therefore Hyderabad XGBoost results remain available for station/route review but are blocked from service requirement calculation, train allocation, and schedule generation.

The active Dashboard, Fleet & Allocation, and Schedule Planning workflow remains the deterministic rule-based planner using its existing synthetic train-load-window scenario. Reports preserve that source and its simulation qualification. Route Analysis can display imported Hyderabad station, OD, or explicitly reported segment observations, but candidate paths and endpoint marginals do not become assigned route loads without their required evidence.

## Typed boundary

`src/services/hyderabadDemandPlanningIntegration.ts` maps backend status and an optional inference run into a version-ready station-entry contract. The contract retains prediction/model/run identifiers, dataset hash and source identity, GTFS snapshot, target timestamps, station and verified route identifiers, station-entry units, validation status, and provenance. Direction and forecast uncertainty are null because the current model response does not provide them. It never sums station series or constructs a train-load forecast.

The assessment reports forecast availability separately from planning integration. `INTEGRATION_BLOCKED` is returned even for a provenance-, quality-, evaluation-, and network-validated station-entry forecast, with the existing synthetic demo baseline identified as the active planner source. Missing, untrained, unevaluated, or review-required models retain distinct states and do not silently become zero demand.

## Conditions for a future integration

Before demand can influence service requirements, a documented and validated source or methodology must produce passenger load by compatible train-load window, with route and direction where applicable, compatible time boundaries, provenance, quality status, and mapping evidence. A forecast/observation contract must also define the operating period and demand aggregation without double-counting transfers or shared stations. Only then may the input satisfy the planner's existing `PASSENGERS_PER_TRAIN_LOAD_WINDOW` gate. Fleet eligibility, maintenance restrictions, deterministic allocation, and schedule validation remain independent hard constraints.

No Hyderabad model was trained for this integration. The repository currently has no verified genuine Hyderabad passenger observations, so real Hyderabad forecast availability and genuine demand-driven allocation were not demonstrated.
