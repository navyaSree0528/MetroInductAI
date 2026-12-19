/** Fixed JSON bridge to the existing TypeScript planner; accepts no code or module paths. */
import { stdin, stdout } from 'node:process';
import { createHourlyOperatingPeriod } from '../../../../src/services/operatingPeriod.ts';
import { planDemandToInduction } from '../../../../src/services/demandToInductionPlanning.ts';

let input = '';
stdin.setEncoding('utf8');
stdin.on('data', (chunk: string) => {
  input += chunk;
  if (input.length > 2_000_000) {
    stdout.write(JSON.stringify({ error: 'REQUEST_TOO_LARGE' }));
    process.exit(2);
  }
});

stdin.on('end', () => {
  try {
    const value = JSON.parse(input) as Record<string, any>;
    const operatingPeriod = createHourlyOperatingPeriod(
      value.operating_hour,
      value.operating_date,
      {
        timeZone: value.timezone_name,
        utcOffsetMinutes: value.utc_offset_minutes,
      },
    );
    const date = new Date(`${value.operating_date}T00:00:00.000Z`);
    const days = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'] as const;
    const passengerLoad = value.passenger_load;
    const forecast = {
      predictedDemand: passengerLoad,
      operatingPeriod,
      forecastTimestamp: operatingPeriod.start,
      method: 'SYNTHETIC_BASELINE' as const,
      modelName: 'User-provided compatible passenger load (not a forecast)',
      dataProvenance: 'SYNTHETIC' as const,
      inputFeatures: {
        hour: value.operating_hour,
        dayOfWeek: days[date.getUTCDay()],
        isWeekend: date.getUTCDay() === 0 || date.getUTCDay() === 6,
        isPeakPeriod: false,
        specialEvent: false,
        scenario: 'BASELINE' as const,
        scenarioMultiplier: 1,
      },
      warnings: ['The passenger load was explicitly supplied for an illustrative planning calculation; no forecast was used.'],
    };
    const result = planDemandToInduction({
      forecast,
      demandMeasure: value.demand_measure,
      demandScope: {
        type: value.demand_scope.type,
        ...(value.demand_scope.id ? { id: value.demand_scope.id } : {}),
      },
      fleet: value.train_records ?? [],
      assumptions: {
        nominalPassengerCapacityPerTrain: value.nominal_capacity_per_train,
        targetLoadFactor: value.target_load_factor,
        serviceCyclesPerTrainPerWindow: value.service_cycles_per_train_per_window,
        standbyTarget: value.standby_target,
      },
      operatingPeriod,
    });
    stdout.write(JSON.stringify(result));
  } catch {
    stdout.write(JSON.stringify({ error: 'PLANNER_REJECTED_INPUT' }));
    process.exitCode = 2;
  }
});
