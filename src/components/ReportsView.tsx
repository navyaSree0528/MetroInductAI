import React, { useState, useSyncExternalStore } from 'react';
import jsPDF from 'jspdf';
import {
  TrainSet,
  InductionDecisionPlan,
  HourlyDemandCycle,
  DepotConfig,
  UserProfile,
  InductionScheduleRecord,
  InductionScheduleVersion,
} from '../types';
import {
  FileText,
  Download,
  Printer,
  ShieldCheck,
  ShieldAlert,
  CheckCircle2,
  Train,
  Layers,
  Zap,
  Gauge,
  FileSpreadsheet,
  CalendarDays,
} from 'lucide-react';
import { recordAuditLog } from '../services/dataService';
import type { FleetMaintenanceMetrics } from '../services/fleetMaintenanceMetrics';
import { demandMeasureUnitLabel, type PlanningSummary } from '../services/planningSummary';
import { buildReportCsv, type ReportCsvRow } from '../services/reportCsv';
import { getHyderabadDemandReports, subscribeHyderabadDemandReport } from '../services/hyderabadDemandSession';
import { latestOfflinePlanningEvaluation } from '../services/offlinePlanningEvaluation';

interface ReportsViewProps {
  depot: DepotConfig;
  fleet: TrainSet[];
  decision: InductionDecisionPlan;
  currentCycle: HourlyDemandCycle;
  maintenanceMetrics: FleetMaintenanceMetrics;
  planningSummary: PlanningSummary;
  currentUser: UserProfile;
  canPersistAudit: boolean;
  schedule: InductionScheduleRecord | null;
  scheduleVersions: InductionScheduleVersion[];
  onOpenRouteAnalysis: () => void;
  onOpenModelEvaluation: () => void;
}

type ReportCategory = 'fleet' | 'depot' | 'demand' | 'route' | 'allocation' | 'schedule' | 'evaluation';
const reportCategories: Array<{ id: ReportCategory; label: string; anchor?: string; workspace?: 'route' | 'evaluation' }> = [
  { id: 'fleet', label: 'Fleet', anchor: 'fleet-readiness-report-title' },
  { id: 'depot', label: 'Depot', anchor: 'report-admin-metadata' },
  { id: 'demand', label: 'Demand', anchor: 'forecast-capacity-report-title' },
  { id: 'route', label: 'Route Analysis', workspace: 'route' },
  { id: 'allocation', label: 'Allocation', anchor: 'induction-allocation-summary' },
  { id: 'schedule', label: 'Schedule', anchor: 'schedule-lifecycle-report-title' },
  { id: 'evaluation', label: 'Model Evaluation', workspace: 'evaluation' },
];
const reportCategoryName: Record<ReportCategory, string> = {
  fleet: 'Fleet', depot: 'Depot', demand: 'Demand', route: 'Route Analysis',
  allocation: 'Allocation', schedule: 'Schedule', evaluation: 'Model Evaluation',
};

export const ReportsView: React.FC<ReportsViewProps> = ({
  depot,
  fleet,
  decision,
  currentCycle,
  maintenanceMetrics,
  planningSummary,
  currentUser,
  canPersistAudit,
  schedule,
  scheduleVersions,
  onOpenRouteAnalysis,
  onOpenModelEvaluation,
}) => {
  const [generatedAt] = useState(() => new Date());
  const [activeCategory, setActiveCategory] = useState<ReportCategory>('allocation');
  const routeDemandReports = useSyncExternalStore(subscribeHyderabadDemandReport, getHyderabadDemandReports, getHyderabadDemandReports);
  const [isExporting, setIsExporting] = useState(false);
  const [exportSuccess, setExportSuccess] = useState(false);
  const [csvExportSuccess, setCsvExportSuccess] = useState(false);
  const [pdfExportError, setPdfExportError] = useState<string | null>(null);
  const [csvExportError, setCsvExportError] = useState<string | null>(null);

  const reportId = `SIM-RPT-${depot.code}-${generatedAt.toISOString().slice(0, 10).replace(/-/g, '')}-${decision.timePeriod.slice(0, 2)}`;
  const timestamp = generatedAt.toLocaleString();

  // Summary statistics
  const deployedTrains = fleet.filter((t) => decision.deployedTrainIds.includes(t.trainId));
  const standbyTrains = fleet.filter((t) => decision.standbyTrainIds.includes(t.trainId));
  const maintenanceTrains = fleet.filter((t) => decision.maintenanceTrainIds.includes(t.trainId));
  const operationallyReadyCount = fleet.filter((train) => train.operationalReadiness).length;
  const maintenanceRestrictionTrains = fleet.filter((train) => (train.activeRestrictions ?? []).some((restriction) => restriction.active && (restriction.criticalMaintenance || restriction.blocksDeployment)));
  const eligibilityResults = decision.eligibilityResults ?? [];
  const ineligibleResults = eligibilityResults.filter((result) => !result.eligibleForDeployment);
  const assignmentConflictResults = ineligibleResults.filter((result) => result.rejectionReasons.some((reason) => reason.code === 'CONFLICTING_SCHEDULE_ASSIGNMENT'));
  const invalidPeriodResults = ineligibleResults.filter((result) => result.rejectionReasons.some((reason) => reason.code === 'INVALID_OPERATING_PERIOD'));
  const effectiveCapacity = planningSummary.effectivePassengerCapacityPerTrain;
  const projectedCapacity = planningSummary.allocatedFleetCapacity;
  const avgMileage = Math.round(fleet.reduce((a, b) => a + b.mileage, 0) / (fleet.length || 1));
  const assignmentFor = (trainId: string) => {
    if (decision.deployedTrainIds.includes(trainId)) return 'DEPLOY';
    if (decision.standbyTrainIds.includes(trainId)) return 'STANDBY';
    if (decision.maintenanceTrainIds.includes(trainId)) return 'MAINTENANCE';
    return 'UNALLOCATED';
  };
  const deploymentStatus = planningSummary.deployedTrainCount !== null && planningSummary.requiredTrainEstimate !== null
    ? planningSummary.deploymentShortfall === 0 ? 'TARGET MET' : 'SHORTFALL'
    : 'UNAVAILABLE';
  const standbyStatus = planningSummary.standbyTrainCount !== null && planningSummary.standbyShortfall !== null
    ? planningSummary.standbyShortfall === 0 ? 'TARGET MET' : 'LOW RESERVE'
    : 'UNAVAILABLE';
  const lookaheadStatus = decision.lookaheadScore >= 80 ? 'ABOVE PROJECT REFERENCE' : 'BELOW PROJECT REFERENCE';

  const getCategoryRows = (category: ReportCategory): ReportCsvRow[] => {
    const row = (section: string, field: string, value: string | number | boolean | null, unit = '', provenance = 'Current application snapshot'): ReportCsvRow => ({ section, field, value, unit, provenance });
    switch (category) {
      case 'fleet':
        return fleet.flatMap((train) => [
          row(train.trainId, 'Track', train.trackNumber, 'track', 'Current fleet record'),
          row(train.trainId, 'Mileage', train.mileage, 'km', 'Current fleet record'),
          row(train.trainId, 'Maintenance status', train.maintenanceStatus, '', 'Current fleet record; unverified unless marked'),
          row(train.trainId, 'Cleaning status', train.cleaningStatus, '', 'Current fleet record'),
          row(train.trainId, 'Operational readiness', train.operationalReadiness, '', 'Current fleet record'),
          row(train.trainId, 'Simulated assignment', assignmentFor(train.trainId), '', 'Current deterministic plan'),
        ]);
      case 'depot':
        return [row('Depot', 'Name', depot.name), row('Depot', 'Code', depot.code), row('Depot', 'ID', depot.id), row('Depot', 'Recorded tracks', depot.totalTracks, 'tracks'), row('Depot', 'Configured capacity', depot.totalCapacity, 'trainsets'), row('Depot', 'Minimum standby buffer', depot.minStandbyBuffer, 'trainsets', 'Project configuration'), row('Fleet', 'Current records', fleet.length, 'trainsets'), row('Fleet', 'Maintenance due', maintenanceMetrics.maintenanceMarkedDueCount, 'trainsets'), row('Fleet', 'Maintenance overdue', maintenanceMetrics.maintenanceMarkedOverdueCount, 'trainsets')];
      case 'demand':
        const demandUnit = demandMeasureUnitLabel(planningSummary.demandMeasure);
        return [row('Demand', 'Operating period', decision.timePeriod), row('Demand', 'Selected forecast', planningSummary.forecastedPassengerDemand, demandUnit, planningSummary.demandProvenance), row('Demand', 'Measure', planningSummary.demandMeasure, '', planningSummary.demandProvenance), row('Demand', 'Forecast method', planningSummary.demandMethod, '', planningSummary.demandProvenance), row('Demand', 'Forecast provenance', planningSummary.demandProvenance), row('Demand', 'Current cycle scenario demand', currentCycle.predictedDemand, demandUnit, currentCycle.demandForecast?.dataProvenance ?? 'UNKNOWN'), row('Capacity', 'Inducted capacity', planningSummary.allocatedFleetCapacity, 'passengers per train load window', 'Configured project capacity assumptions')];
      case 'allocation':
        return [row('Allocation', 'Planning method', 'Deterministic rule-based allocator'), row('Allocation', 'Operating period', decision.timePeriod), row('Allocation', 'Eligible trains', planningSummary.eligibleTrainCount, 'trainsets'), row('Allocation', 'Required train estimate', planningSummary.requiredTrainEstimate, 'trainsets'), row('Allocation', 'Deployed trains', planningSummary.deployedTrainCount, 'trainsets'), row('Allocation', 'Deployment shortfall', planningSummary.deploymentShortfall, 'trainsets'), row('Allocation', 'Standby trains', planningSummary.standbyTrainCount, 'trainsets'), row('Allocation', 'Standby shortfall', planningSummary.standbyShortfall, 'trainsets'), row('Allocation', 'Demand coverage', planningSummary.demandCoveragePercent, '%', 'Allocated capacity / selected forecast demand')];
      case 'schedule':
        return schedule ? [row('Schedule', 'Status', schedule.currentStatus), row('Schedule', 'ID', schedule.id), row('Schedule', 'Version', schedule.currentVersionNumber), row('Schedule', 'Created', schedule.createdAt), row('Schedule', 'Updated', schedule.updatedAt), row('Schedule', 'Lifecycle versions loaded', scheduleVersions.length, 'versions'), row('Schedule', 'Dispatch authorization', 'Not represented', '', 'A saved simulated schedule is not a dispatch authorization')] : [row('Schedule', 'Status', 'No saved schedule record', '', 'Current allocation is a planning snapshot'), row('Schedule', 'Dispatch authorization', 'Not represented')];
      case 'route':
        return routeDemandReports.length > 0 ? routeDemandReports.flatMap((report) => [
          row(report.metadata.datasetName || report.metadata.sourceFilename, 'Dataset ID', report.metadata.datasetId, '', 'Current browser session import'),
          row(report.metadata.datasetName || report.metadata.sourceFilename, 'Measurement', report.metadata.measurementType, '', report.metadata.declaredOrigin),
          row(report.metadata.datasetName || report.metadata.sourceFilename, 'Declared origin', report.metadata.declaredOrigin, '', report.metadata.sourceVerificationStatus),
          row(report.metadata.datasetName || report.metadata.sourceFilename, 'Quality status', report.qualityStatus, '', 'Demand import validation'),
          row(report.metadata.datasetName || report.metadata.sourceFilename, 'Collection window', `${report.metadata.collectionStart} – ${report.metadata.collectionEnd}`, '', 'Dataset metadata'),
          row(report.metadata.datasetName || report.metadata.sourceFilename, 'Granularity', report.metadata.granularityMinutes, 'minutes', 'Dataset metadata'),
          row(report.metadata.datasetName || report.metadata.sourceFilename, 'Accepted / rejected rows', `${report.acceptedRows} / ${report.rejectedRows}`, 'rows', 'Demand import validation'),
          row(report.metadata.datasetName || report.metadata.sourceFilename, 'Unknown station rows', report.unknownStationRows, 'rows', 'Demand import validation'),
          row(report.metadata.datasetName || report.metadata.sourceFilename, 'Missing intervals', report.missingIntervalCount, 'intervals', 'Demand import validation'),
        ]) : [row('Route analysis', 'Import status', 'No Hyderabad demand import in this browser session'), row('Route analysis', 'Report storage', 'No persistent route report snapshot configured'), row('Route analysis', 'Route, corridor, and OD results', 'Open Route Analysis workspace')];
      case 'evaluation':
        return [
          row('Model evaluation', 'Evaluation scope', 'Offline train-induction planning policy comparison', '', 'Synthetic simulator; not forecast-model evaluation'),
          row('Model evaluation', 'Source artifact', latestOfflinePlanningEvaluation.source, '', 'Versioned project artifact'),
          row('Model evaluation', 'Forecasting metrics', 'Not included in this CSV; available in the Model Evaluation workspace', '', 'Separate forecast evaluation artifacts'),
          row('Model evaluation', 'Scenario provenance', latestOfflinePlanningEvaluation.provenance, '', 'Synthetic simulator'),
          ...latestOfflinePlanningEvaluation.metrics.flatMap((metric) => [
            row(metric.metric, 'Rule-based', metric.ruleBased, metric.unit, latestOfflinePlanningEvaluation.source),
            row(metric.metric, 'Deterministic agents', metric.deterministicAgents, metric.unit, latestOfflinePlanningEvaluation.source),
            row(metric.metric, 'Trained MAPPO', metric.mappo, metric.unit, latestOfflinePlanningEvaluation.source),
          ]),
          row('Model evaluation', 'CP-SAT in latest report', 'Not included', '', 'Earlier CP-SAT comparison is a separate evaluation'),
          row('Model evaluation', 'Operational validation', 'Not established', '', 'Synthetic offline evaluation only'),
        ];
    }
  };

  const selectReportCategory = (category: typeof reportCategories[number]) => {
    setActiveCategory(category.id);
    if (category.anchor) document.getElementById(category.anchor)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Generate and Download PDF using jsPDF
  const handleExportPDF = async () => {
    setIsExporting(true);
    setExportSuccess(false);
    setPdfExportError(null);
    let pdfDownloaded = false;

    try {
      const doc = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
      });

      const primaryColor: [number, number, number] = [15, 23, 42]; // slate-900
      const accentColor: [number, number, number] = [6, 182, 212]; // cyan-500
      const greenColor: [number, number, number] = [16, 185, 129]; // emerald-500
      const textColor: [number, number, number] = [51, 65, 85];

      // Document Title Header
      doc.setFillColor(15, 23, 42);
      doc.rect(0, 0, 210, 32, 'F');

      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(16);
      doc.text('RAILSYNC • PROJECT SIMULATION', 14, 13);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.setTextColor(6, 182, 212);
      doc.text('HYDERABAD MMTS SCOPE · SYNTHETIC DEMONSTRATION', 14, 20);

      doc.setFontSize(8);
      doc.setTextColor(148, 163, 184);
      doc.text('Document Ref: ' + reportId + '  |  SIMULATED • NOT AN OPERATIONAL RECORD', 14, 26);

      // Administrative Metadata Box
      let y = 38;
      doc.setDrawColor(203, 213, 225);
      doc.setFillColor(248, 250, 252);
      doc.roundedRect(14, y, 182, 24, 2, 2, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(30, 41, 59);
      doc.text('Facility / Depot:', 18, y + 6);
      doc.text('Operating Period:', 18, y + 12);
      doc.text('Profile:', 18, y + 18);

      doc.setFont('helvetica', 'normal');
      doc.text(`${depot.name} (${depot.code})`, 48, y + 6);
      doc.text(`${decision.timePeriod} (Shift A)`, 48, y + 12);
      doc.text(`${currentUser.displayName} (not authorization)`, 48, y + 18);

      doc.setFont('helvetica', 'bold');
      doc.text('Generated Date:', 115, y + 6);
      doc.text('Authorization:', 115, y + 12);
      doc.text('Algorithm Engine:', 115, y + 18);

      doc.setFont('helvetica', 'normal');
      doc.text(timestamp, 145, y + 6);
      doc.text('NOT VERIFIED', 145, y + 12);
      doc.text('Rule-based prototype', 145, y + 18);

      // Section 1: Executive Key Metrics Table
      y = 68;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text('1. INDUCTION AND ALLOCATION SUMMARY', 14, y);

      y += 4;
      doc.setFillColor(241, 245, 249);
      doc.rect(14, y, 182, 7, 'F');
      doc.setFontSize(7.5);
      doc.setTextColor(71, 85, 105);
      doc.text('METRIC INDICATOR', 16, y + 5);
      doc.text('VALUE', 80, y + 5);
      doc.text('PROJECT REFERENCE', 125, y + 5);
      doc.text('STATUS', 170, y + 5);

      const summaryMetrics = [
        ['Forecasted Passenger Demand', `${planningSummary.forecastedPassengerDemand?.toLocaleString() ?? 'Unavailable'} ${demandMeasureUnitLabel(planningSummary.demandMeasure)}`, 'Forecast estimate · not occupancy', planningSummary.demandProvenance],
        ['Demand-Based Required Train Estimate', `${planningSummary.requiredTrainEstimate ?? 'Unavailable'} train sets`, `${effectiveCapacity?.toLocaleString() ?? 'Unknown'} effective pax/train`, planningSummary.demandMethod],
        ['Eligibility-Filtered Deployment', `${planningSummary.deployedTrainCount ?? 'Unavailable'} train sets`, `Target ${planningSummary.requiredTrainEstimate ?? 'unknown'} sets`, deploymentStatus],
        ['Standby Allocation', `${planningSummary.standbyTrainCount ?? 'Unavailable'} train sets`, `Target ${depot.minStandbyBuffer} sets`, standbyStatus],
        ['Maintenance Category', `${maintenanceTrains.length} train sets`, 'Prototype classification', 'SIMULATED'],
        ['Simulated Rule-Based Score (t+1)', `${decision.lookaheadScore}%`, 'Project reference target ≥ 80%', lookaheadStatus],
        ['Fleet Average Mileage', `${avgMileage.toLocaleString()} km`, 'Illustrative project data', 'UNVERIFIED'],
        ['Maintenance marked DUE', `${maintenanceMetrics.maintenanceMarkedDueCount} train sets`, 'Fleet record status', 'SIMULATED'],
        ['Maintenance marked OVERDUE', `${maintenanceMetrics.maintenanceMarkedOverdueCount} train sets`, 'Fleet record status', 'SIMULATED'],
        ['Mileage threshold reached', `${maintenanceMetrics.mileageThresholdReachedCount} train sets`, 'At / above illustrative 50,000 km', 'SIMULATED'],
        ['Maintenance eligibility blocked', `${maintenanceMetrics.maintenanceEligibilityBlockedCount} train sets`, 'Current period evaluator results', 'SIMULATED'],
        ['Assigned to maintenance holding', `${maintenanceMetrics.maintenanceHoldingCount} train sets`, 'Current simulated allocation', 'SIMULATED'],
        ['Operational readiness', `${operationallyReadyCount} / ${fleet.length}`, 'Fleet readiness field', 'UNVERIFIED'],
        ['Allocated fleet capacity', `${projectedCapacity?.toLocaleString() ?? 'Not available'} pax`, 'Allocated trains × effective capacity', 'SIMULATED'],
      ];

      y += 7;
      summaryMetrics.forEach((row, i) => {
        doc.setFillColor(i % 2 === 0 ? 255 : 250, i % 2 === 0 ? 255 : 250, i % 2 === 0 ? 255 : 250);
        doc.rect(14, y, 182, 6, 'F');
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(30, 41, 59);
        doc.text(row[0], 16, y + 4);
        doc.setFont('helvetica', 'bold');
        doc.text(row[1], 80, y + 4);
        doc.setFont('helvetica', 'normal');
        doc.text(row[2], 125, y + 4);
        doc.setFont('helvetica', 'bold');
        const favorable = row[3] === 'TARGET MET' || row[3] === 'ABOVE PROJECT REFERENCE';
        doc.setTextColor(favorable ? 16 : 180, favorable ? 120 : 83, favorable ? 50 : 9);
        doc.text(row[3], 170, y + 4);
        y += 6;
      });

      // Section 2: Fleet readiness and maintenance summary
      y += 6;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text('2. FLEET READINESS AND MAINTENANCE', 14, y);
      y += 6;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(51, 65, 85);
      doc.text(`Marked DUE: ${maintenanceMetrics.maintenanceMarkedDueCount} · marked OVERDUE: ${maintenanceMetrics.maintenanceMarkedOverdueCount} · at/above 50,000 km: ${maintenanceMetrics.mileageThresholdReachedCount}`, 14, y);
      y += 5;
      doc.text(`Approaching 50,000 km (42,000–<50,000): ${maintenanceMetrics.mileageApproachingThresholdCount} · eligibility blocked by maintenance: ${maintenanceMetrics.maintenanceEligibilityBlockedCount} · holding: ${maintenanceMetrics.maintenanceHoldingCount}`, 14, y);
      y += 5;
      doc.text(`Operational readiness: ${operationallyReadyCount}/${fleet.length} · active restriction records: ${maintenanceRestrictionTrains.length}`, 14, y);
      y += 5;
      doc.text('50,000 km is an illustrative project reference, not an approved railway standard. Fleet data may be unverified.', 14, y);

      // Section 3: Detailed Train Allocation Ledger
      y += 6;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text('3. TRAIN ALLOCATION DETAILS', 14, y);

      y += 4;
      doc.setFillColor(241, 245, 249);
      doc.rect(14, y, 182, 6, 'F');
      doc.setFontSize(7);
      doc.setTextColor(71, 85, 105);
      doc.text('TRAIN ID', 16, y + 4);
      doc.text('TRACK', 32, y + 4);
      doc.text('MILEAGE', 50, y + 4);
      doc.text('MAINT', 73, y + 4);
      doc.text('CLEANING', 90, y + 4);
      doc.text('READINESS', 112, y + 4);
      doc.text('ASSIGNMENT', 135, y + 4);
      doc.text('OPERATIONAL RATIONALE', 160, y + 4);

      y += 6;
      fleet.forEach((train, i) => {
        if (y > 270) {
          doc.addPage();
          y = 18;
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(10);
          doc.setTextColor(15, 23, 42);
          doc.text('3. TRAIN ALLOCATION DETAILS (CONTINUED)', 14, y);
          y += 6;
          doc.setFillColor(241, 245, 249);
          doc.rect(14, y, 182, 6, 'F');
          doc.setFontSize(7);
          doc.setTextColor(71, 85, 105);
          doc.text('TRAIN ID', 16, y + 4);
          doc.text('TRACK', 32, y + 4);
          doc.text('MILEAGE', 50, y + 4);
          doc.text('MAINT', 73, y + 4);
          doc.text('CLEANING', 90, y + 4);
          doc.text('READINESS', 112, y + 4);
          doc.text('ASSIGNMENT', 135, y + 4);
          doc.text('OPERATIONAL RATIONALE', 160, y + 4);
          y += 6;
        }
        const action = assignmentFor(train.trainId);

        const reason = decision.rationale[train.trainId] || 'No additional rationale recorded.';

        doc.setFillColor(i % 2 === 0 ? 255 : 248, i % 2 === 0 ? 255 : 250, i % 2 === 0 ? 255 : 252);
        doc.rect(14, y, 182, 6.5, 'F');

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(15, 23, 42);
        doc.text(train.trainId, 16, y + 4.5);

        doc.setFont('helvetica', 'normal');
        doc.setTextColor(71, 85, 105);
        doc.text(`#${train.trackNumber}`, 32, y + 4.5);
        doc.text(`${train.mileage.toLocaleString()} km`, 50, y + 4.5);

        // Maint status
        doc.setTextColor(train.maintenanceStatus === 'OK' ? 16 : 225, train.maintenanceStatus === 'OK' ? 140 : 29, 72);
        doc.text(train.maintenanceStatus, 73, y + 4.5);

        doc.setTextColor(train.cleaningStatus === 'CLEAN' ? 16 : 217, train.cleaningStatus === 'CLEAN' ? 140 : 119, 6);
        doc.text(train.cleaningStatus, 90, y + 4.5);

        doc.setTextColor(train.operationalReadiness ? 16 : 225, train.operationalReadiness ? 140 : 29, 72);
        doc.text(train.operationalReadiness ? 'Ready' : 'Not Ready', 112, y + 4.5);

        // Assignment badge
        doc.setFont('helvetica', 'bold');
        if (action === 'DEPLOY') doc.setTextColor(16, 185, 129);
        else if (action === 'STANDBY') doc.setTextColor(217, 119, 6);
        else doc.setTextColor(225, 29, 72);
        doc.text(action, 135, y + 4.5);

        // Shortened reason
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(100, 116, 139);
        const shortReason = reason.length > 25 ? reason.slice(0, 24) + '...' : reason;
        doc.text(shortReason, 160, y + 4.5);

        y += 6.5;
      });

      // Sections 4–5 and the final status block use a fresh page for readability.
      doc.addPage();
      y = 20;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text('4. SCHEDULING CONSTRAINTS', 14, y);
      y += 7;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(51, 65, 85);
      if (decision.eligibilityResults === undefined) {
        doc.text('Per-train eligibility evidence is unavailable for this plan.', 14, y);
        y += 6;
      } else {
        doc.text(`Ineligible trains: ${ineligibleResults.length} · overlapping assignments: ${assignmentConflictResults.length} · invalid operating periods: ${invalidPeriodResults.length}`, 14, y);
        y += 6;
        ineligibleResults.forEach((result) => {
          const reasons = result.rejectionReasons.map((reason) => reason.message).join('; ') || 'Not eligible for deployment.';
          const lines = doc.splitTextToSize(`${result.trainId}: ${reasons}`, 180) as string[];
          if (y + lines.length * 4 > 270) { doc.addPage(); y = 18; }
          doc.text(lines, 14, y);
          y += lines.length * 4 + 1;
        });
        if (ineligibleResults.length === 0) { doc.text('No ineligible trains were reported by the evaluator.', 14, y); y += 6; }
      }
      y += 5;
      if (y > 240) { doc.addPage(); y = 20; }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text('5. FORECAST AND CAPACITY SUMMARY', 14, y);
      y += 7;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(51, 65, 85);
      const capacityRows = [
        `Operating period: ${planningSummary.selectedOperatingPeriodLabel}`,
        `Forecast demand estimate: ${planningSummary.forecastedPassengerDemand?.toLocaleString() ?? 'Unavailable'} ${demandMeasureUnitLabel(planningSummary.demandMeasure)} · ${planningSummary.demandProvenance} · ${planningSummary.demandMeasure}`,
        `Eligible fleet capacity: ${planningSummary.eligibleFleetCapacity?.toLocaleString() ?? 'Unavailable'} passengers · ${planningSummary.eligibleTrainCount ?? 'unknown'} eligible × ${effectiveCapacity?.toLocaleString() ?? 'unknown'} effective per train`,
        `Allocated fleet capacity: ${projectedCapacity?.toLocaleString() ?? 'Not available'} passengers · ${planningSummary.deployedTrainCount ?? 'unknown'} deployed × ${effectiveCapacity?.toLocaleString() ?? 'unknown'} effective per train`,
        `Configured assumptions: nominal ${planningSummary.nominalPassengerCapacityPerTrain?.toLocaleString() ?? 'unknown'} passengers/train · comfort factor ${planningSummary.comfortFactor ?? 'unknown'}`,
        `Demand-based required train estimate: ${planningSummary.requiredTrainEstimate ?? 'Unavailable'} · deployment shortfall ${planningSummary.deploymentShortfall ?? 'unknown'} · standby shortfall ${planningSummary.standbyShortfall ?? 'unknown'}`,
        `Saved simulated schedule: ${schedule ? `${schedule.currentStatus} · version ${schedule.currentVersionNumber}` : 'No saved schedule record'} · not a dispatch authorization`,
        'Data readiness: no verified genuine Hyderabad MMTS passenger observations are loaded; HMRL and BMRCL data are separate systems/proxy sources.',
      ];
      capacityRows.forEach((row) => {
        const lines = doc.splitTextToSize(row, 180) as string[];
        if (y + lines.length * 4 > 270) { doc.addPage(); y = 18; }
        doc.text(lines, 14, y);
        y += lines.length * 4 + 2;
      });
      // Final report status; this is not a safety sign-off.
      if (y > 250) { doc.addPage(); y = 20; }
      y += 5;
      doc.setFillColor(241, 245, 249);
      doc.rect(14, y, 182, 20, 'F');
      doc.setDrawColor(203, 213, 225);
      doc.rect(14, y, 182, 20, 'S');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(15, 23, 42);
      doc.text('SIMULATED OUTPUT • NOT AUTHORIZED OR CERTIFIED', 18, y + 6);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(51, 65, 85);
      doc.text(
        `No railway safety certification, authorization, approval, or dispatch is represented.`,
        18,
        y + 11
      );
      doc.text(
        `t+1 projection: ${decision.futureReserveMargin} uncommitted; ${decision.lookaheadProjectedDeficit} train(s) projected deficit.`,
        18,
        y + 15
      );

      // Save PDF to file
      doc.save(`Metro_Induction_Report_${depot.code}_${decision.timePeriod.replace(/:/g, '')}.pdf`);
      pdfDownloaded = true;

      if (canPersistAudit) {
        const auditSaved = await recordAuditLog({
          id: `audit-${Date.now()}`,
          userId: currentUser.uid,
          depotId: depot.id,
          action: 'REPORT_PDF_EXPORTED',
          details: `Exported administrative PDF report ${reportId} for period ${decision.timePeriod} with ${deployedTrains.length} deployed train sets.`,
          timestamp: new Date().toISOString(),
        });
        if (!auditSaved) throw new Error('Audit log was not saved.');
      }

      setExportSuccess(true);
      setTimeout(() => setExportSuccess(false), 4000);
    } catch {
      setExportSuccess(false);
      setPdfExportError(pdfDownloaded ? 'PDF downloaded · audit log ERROR' : 'PDF export ERROR');
    } finally {
      setIsExporting(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  // Export the selected report category with its units and provenance.
  const handleExportCSV = async () => {
    setCsvExportSuccess(false);
    setCsvExportError(null);
    let csvDownloaded = false;
    try {
      const csvContent = buildReportCsv({
        title: 'Train Induction Planning & Fleet Telemetry Report',
        geography: 'HYDERABAD',
        transportSystem: 'HYDERABAD_MMTS',
        dataProvenance: 'SYNTHETIC_DEMO',
        category: reportCategoryName[activeCategory],
        reportReference: reportId,
        generatedAt: generatedAt.toISOString(),
        depotId: depot.id,
        operatingPeriod: decision.timePeriod,
        status: 'SIMULATED',
      }, getCategoryRows(activeCategory));
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const filename = `RailSync_${activeCategory}_Report_${depot.code}_${generatedAt.toISOString().slice(0, 10)}.csv`;
      link.setAttribute('href', url);
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      csvDownloaded = true;
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      if (canPersistAudit) {
        const auditSaved = await recordAuditLog({
          id: `audit-${Date.now()}`,
          userId: currentUser.uid,
          depotId: depot.id,
          action: 'REPORT_CSV_EXPORTED',
          details: `Exported ${reportCategoryName[activeCategory]} category from simulated report ${reportId} to CSV file: ${filename}`,
          timestamp: new Date().toISOString(),
        });
        if (!auditSaved) throw new Error('Audit log was not saved.');
      }

      setCsvExportSuccess(true);
      setTimeout(() => setCsvExportSuccess(false), 4000);
    } catch {
      setCsvExportSuccess(false);
      setCsvExportError(csvDownloaded ? `CSV downloaded · ${reportCategoryName[activeCategory]} export audit log ERROR` : 'CSV export ERROR');
    }
  };

  return (
    <div className="reports-print-scope space-y-6">
      <header className="no-print">
        <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Reports &amp; Documentation</p>
        <h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-900">Reports</h1>
        <p className="mt-1 text-sm text-slate-600">Review simulated operational reports and export project data.</p>
      </header>

      <section className="no-print rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6" aria-labelledby="report-overview-title">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div><div className="flex items-center gap-2"><FileText className="h-5 w-5 text-blue-700" /><h2 id="report-overview-title" className="text-lg font-bold text-slate-900">Report Overview</h2></div><h3 className="mt-3 text-base font-semibold text-slate-800">Train Induction Planning &amp; Fleet Telemetry Report</h3></div>
          <span className="rounded-full bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-800">SIMULATED</span>
        </div>
        <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">Geographic scope: Hyderabad MMTS. This report is generated from synthetic demonstration fleet and planning inputs; it is not verified operational MMTS data.</p>
        <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-5">
          <div><dt className="text-xs text-slate-500">Report reference</dt><dd className="mt-1 break-all font-mono font-semibold text-slate-900">{reportId}</dd></div>
          <div><dt className="text-xs text-slate-500">Generated</dt><dd className="mt-1 font-medium text-slate-900">{timestamp}</dd></div>
          <div><dt className="text-xs text-slate-500">Operating period</dt><dd className="mt-1 font-medium text-slate-900">{decision.timePeriod}</dd></div>
          <div><dt className="text-xs text-slate-500">Depot</dt><dd className="mt-1 font-medium text-slate-900">{depot.name} · {depot.code}</dd></div>
          <div><dt className="text-xs text-slate-500">Data and authorization</dt><dd className="mt-1 font-medium text-amber-800">Unverified · no authorization</dd></div>
        </dl>
      </section>

      <section className="no-print rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6" aria-labelledby="report-categories-title">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><h2 id="report-categories-title" className="text-lg font-bold text-slate-900">Report Categories</h2><p className="mt-1 text-sm text-slate-600">Choose a section to review or export its available snapshot.</p></div>
          <span role="status" className="text-xs font-semibold text-slate-600">Selected · {reportCategoryName[activeCategory]}</span>
        </div>
        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {reportCategories.map((category) => <button key={category.id} type="button" aria-pressed={activeCategory === category.id} onClick={() => selectReportCategory(category)} className={`min-h-11 rounded-xl border px-3 py-2 text-left text-sm font-semibold transition ${activeCategory === category.id ? 'border-blue-300 bg-blue-50 text-blue-900' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>
            <span className="block">{category.label}</span>
            {category.workspace && <span className="mt-0.5 block text-xs font-normal text-slate-500">Open workspace</span>}
          </button>)}
        </div>
        {(activeCategory === 'route' || activeCategory === 'evaluation') && <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-3">
          <p className="text-sm text-slate-700">{activeCategory === 'route' ? routeDemandReports.length ? `${routeDemandReports.length} in-session demand import(s) are available for provenance export. Route analysis summaries remain in the Route Analysis workspace; reports are not persisted.` : 'No route-analysis import is available in this browser session; no route results are substituted.' : 'This CSV contains the latest offline train-induction policy evaluation; forecasting-model metrics are separate in Model Evaluation. The earlier CP-SAT comparison remains a separate evaluation artifact.'}</p>
          <button type="button" onClick={activeCategory === 'route' ? onOpenRouteAnalysis : onOpenModelEvaluation} className="inline-flex min-h-10 items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100">Open {activeCategory === 'route' ? 'Route Analysis' : 'Model Evaluation'}</button>
        </div>}
      </section>

      <section className="no-print rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6" aria-labelledby="report-export-actions-title">
        <div className="mb-4"><h2 id="report-export-actions-title" className="text-lg font-bold text-slate-900">Export Actions</h2></div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={handleExportCSV}
            className="flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-slate-100 px-4 py-2.5 text-sm font-bold text-slate-700 shadow-xs transition hover:bg-slate-200"
            title={`Export the selected ${reportCategoryName[activeCategory]} report category as CSV`}
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
            <span>Download {reportCategoryName[activeCategory]} CSV</span>
          </button>

          <button
            onClick={handlePrint}
            className="flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            <Printer className="h-4 w-4 text-slate-600" />
            <span>Print Document</span>
          </button>

          <button
            onClick={handleExportPDF}
            disabled={isExporting}
            className="flex min-h-11 items-center gap-2 rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-blue-800 disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            <span>{isExporting ? 'Generating PDF...' : 'Download Simulated PDF'}</span>
          </button>
        </div>
      </section>

      {exportSuccess && (
        <div className="no-print p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center justify-between shadow-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            <span>{canPersistAudit ? 'PDF downloaded · audit log saved' : 'PDF downloaded · local only'}</span>
          </div>
          <span className="font-mono text-[11px] text-emerald-700">{reportId}</span>
        </div>
      )}

      {pdfExportError && <div className="no-print rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-800" role="alert">{pdfExportError}</div>}

      {csvExportSuccess && (
        <div className="no-print p-3.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-800 text-xs font-semibold flex items-center justify-between shadow-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-sky-600" />
            <span>{canPersistAudit ? `${reportCategoryName[activeCategory]} CSV downloaded · audit log saved` : `${reportCategoryName[activeCategory]} CSV downloaded · local file only`}</span>
          </div>
            <span className="font-mono text-[11px] text-sky-700 font-bold">{canPersistAudit ? 'SAVED' : 'LOCAL'}</span>
        </div>
      )}

      {csvExportError && <div className="no-print rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-800" role="alert">{csvExportError}</div>}

      {/* Simulated report preview */}
      <section className="report-preview rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8 lg:p-10 space-y-7 text-slate-800 font-sans" aria-label="Detailed simulated report preview">
        <h2 className="no-print text-xl font-bold text-slate-900">Detailed Report Preview</h2>
        {/* Document Header */}
        <div className="border-b border-slate-200 pb-6 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-sky-500 animate-pulse"></span>
              <span className="text-xs uppercase tracking-widest text-sky-700 font-bold font-mono">
                RailSync &bull; Project simulation
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              Train Induction Planning & Fleet Telemetry Report
            </h1>
            <p className="text-xs text-slate-500">
              SIMULATED &bull; NOT AN OPERATIONAL OR REGULATORY RECORD
            </p>
          </div>

          <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 text-right text-xs space-y-1 font-mono">
            <div>
              <span className="text-slate-500">Report Ref:</span>{' '}
              <strong className="text-sky-800">{reportId}</strong>
            </div>
            <div>
              <span className="text-slate-500">Timestamp:</span>{' '}
              <span className="text-slate-700">{timestamp}</span>
            </div>
            <div>
              <span className="text-slate-500">Security:</span>{' '}
              <span className="text-amber-800 font-semibold">NOT VERIFIED</span>
            </div>
          </div>
        </div>

        {/* Administrative Metadata Details */}
        <div id="report-admin-metadata" className="grid scroll-mt-24 grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-4 text-xs sm:grid-cols-4">
          <div>
            <span className="text-slate-500 block mb-0.5">Depot Facility</span>
            <strong className="text-slate-900">{depot.name} ({depot.code})</strong>
          </div>
          <div>
            <span className="text-slate-500 block mb-0.5">Operating Period</span>
            <strong className="text-sky-800 font-mono">{decision.timePeriod}</strong>
          </div>
          <div>
            <span className="text-slate-500 block mb-0.5">UI profile · not authorization</span>
            <strong className="text-slate-900">{currentUser.displayName}</strong>
          </div>
          <div>
            <span className="text-slate-500 block mb-0.5">Total Rolling Stock</span>
            <strong className="text-slate-900">{fleet.length} Train Sets</strong>
          </div>
        </div>

        {/* Executive Summary Metrics Table */}
        <div id="induction-allocation-summary" className="scroll-mt-24 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 uppercase tracking-wider">
            <Zap className="h-4 w-4 text-sky-600" />
            1. Induction and Allocation Summary
          </h3>

          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="bg-sky-50/70 text-slate-700 font-semibold border-b border-sky-100">
                <tr>
                  <th className="py-2.5 px-4">Performance Indicator</th>
                  <th className="py-2.5 px-4">Report Value</th>
                  <th className="py-2.5 px-4">Project Reference Target</th>
                  <th className="py-2.5 px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white font-mono">
                <tr>
                  <td className="py-2.5 px-4 font-sans text-slate-700">Forecasted Passenger Demand</td>
                  <td className="py-2.5 px-4 font-bold text-sky-800">{planningSummary.forecastedPassengerDemand?.toLocaleString() ?? 'Unavailable'} {demandMeasureUnitLabel(planningSummary.demandMeasure)}</td>
                  <td className="py-2.5 px-4 font-sans text-slate-500">Estimate, not occupancy · {planningSummary.demandMeasure}</td>
                  <td className="py-2.5 px-4 text-amber-700 font-semibold">{planningSummary.demandProvenance}</td>
                </tr>
                <tr>
                  <td className="py-2.5 px-4 font-sans text-slate-700">Demand-Based Required Train Estimate</td>
                  <td className="py-2.5 px-4 font-bold text-slate-900">{planningSummary.requiredTrainEstimate ?? 'Unavailable'} train sets</td>
                  <td className="py-2.5 px-4 font-sans text-slate-500">{effectiveCapacity?.toLocaleString() ?? 'Unknown'} effective pax per set</td>
                  <td className="py-2.5 px-4 text-slate-600 font-semibold">CALCULATED</td>
                </tr>
                <tr>
                  <td className="py-2.5 px-4 font-sans text-slate-700">Eligible and allocated trains</td>
                  <td className="py-2.5 px-4 font-bold text-slate-900">{planningSummary.eligibleTrainCount ?? 'Eligibility unavailable'} eligible · {planningSummary.deployedTrainCount ?? 'Unavailable'} allocated</td>
                  <td className="py-2.5 px-4 font-sans text-slate-500">&ge; {planningSummary.requiredTrainEstimate ?? 'unknown'} sets required</td>
                  <td className={`py-2.5 px-4 font-semibold ${deploymentStatus === 'TARGET MET' ? 'text-emerald-700' : 'text-rose-700'}`}>{deploymentStatus}</td>
                </tr>
                <tr>
                  <td className="py-2.5 px-4 font-sans text-slate-700">Standby availability</td>
                  <td className="py-2.5 px-4 font-bold text-amber-800">{planningSummary.standbyTrainCount ?? 'Unavailable'} train sets</td>
                  <td className="py-2.5 px-4 font-sans text-slate-500">&ge; {depot.minStandbyBuffer} sets required buffer</td>
                  <td className={`py-2.5 px-4 font-semibold ${standbyStatus === 'TARGET MET' ? 'text-emerald-700' : 'text-rose-700'}`}>{standbyStatus}</td>
                </tr>
                <tr>
                  <td className="py-2.5 px-4 font-sans text-slate-700">Workshop & Maintenance Holding</td>
                  <td className="py-2.5 px-4 font-bold text-rose-700">{maintenanceTrains.length} train sets</td>
                  <td className="py-2.5 px-4 font-sans text-slate-500">Illustrative project category</td>
                  <td className="py-2.5 px-4 text-amber-800 font-semibold">SIMULATED</td>
                </tr>
                <tr>
                  <td className="py-2.5 px-4 font-sans text-slate-700">Simulated rule-based score · t+1</td>
                  <td className="py-2.5 px-4 font-bold text-sky-800">{decision.lookaheadScore}%</td>
                  <td className="py-2.5 px-4 font-sans text-slate-500">Project reference target ≥ 80%</td>
                  <td className={`py-2.5 px-4 font-semibold ${decision.lookaheadScore >= 80 ? 'text-emerald-700' : 'text-rose-700'}`}>{lookaheadStatus}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

      <section className="space-y-3" aria-labelledby="fleet-readiness-report-title">
        <h3 id="fleet-readiness-report-title" className="flex items-center gap-2 text-base font-bold text-slate-900"><ShieldAlert className="h-4 w-4 text-amber-700" />2. Fleet Readiness and Maintenance</h3>
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[620px] text-left text-sm"><thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-600"><tr><th className="px-4 py-3">Measure</th><th className="px-4 py-3 text-right">Value</th><th className="px-4 py-3">Basis</th></tr></thead><tbody className="divide-y divide-slate-100">
            <tr><th className="px-4 py-3 text-left font-medium text-slate-800">Total fleet</th><td className="px-4 py-3 text-right tabular-nums">{fleet.length}</td><td className="px-4 py-3 text-slate-600">Current application fleet records</td></tr>
            <tr><th className="px-4 py-3 text-left font-medium text-slate-800">Maintenance marked DUE</th><td className="px-4 py-3 text-right tabular-nums">{maintenanceMetrics.maintenanceMarkedDueCount}</td><td className="px-4 py-3 text-slate-600">Exact fleet record status</td></tr>
            <tr><th className="px-4 py-3 text-left font-medium text-slate-800">Maintenance marked OVERDUE</th><td className="px-4 py-3 text-right tabular-nums">{maintenanceMetrics.maintenanceMarkedOverdueCount}</td><td className="px-4 py-3 text-slate-600">Exact fleet record status; separate from DUE</td></tr>
            <tr><th className="px-4 py-3 text-left font-medium text-slate-800">Mileage threshold reached</th><td className="px-4 py-3 text-right tabular-nums">{maintenanceMetrics.mileageThresholdReachedCount}</td><td className="px-4 py-3 text-slate-600">At / above illustrative 50,000 km project threshold</td></tr>
            <tr><th className="px-4 py-3 text-left font-medium text-slate-800">Approaching mileage threshold</th><td className="px-4 py-3 text-right tabular-nums">{maintenanceMetrics.mileageApproachingThresholdCount}</td><td className="px-4 py-3 text-slate-600">42,000 to under 50,000 km · illustrative band</td></tr>
            <tr><th className="px-4 py-3 text-left font-medium text-slate-800">Maintenance eligibility blocked</th><td className="px-4 py-3 text-right tabular-nums">{maintenanceMetrics.maintenanceEligibilityBlockedCount}</td><td className="px-4 py-3 text-slate-600">Ineligible in selected period due to maintenance evidence</td></tr>
            <tr><th className="px-4 py-3 text-left font-medium text-slate-800">Assigned to maintenance holding</th><td className="px-4 py-3 text-right tabular-nums">{maintenanceMetrics.maintenanceHoldingCount}</td><td className="px-4 py-3 text-slate-600">Current simulated allocation category</td></tr>
            <tr><th className="px-4 py-3 text-left font-medium text-slate-800">Operational readiness</th><td className="px-4 py-3 text-right tabular-nums">{operationallyReadyCount} / {fleet.length}</td><td className="px-4 py-3 text-slate-600">Current fleet readiness field</td></tr>
            <tr><th className="px-4 py-3 text-left font-medium text-slate-800">Active restriction records</th><td className="px-4 py-3 text-right tabular-nums">{maintenanceRestrictionTrains.length}</td><td className="px-4 py-3 text-slate-600">Active restrictions marked critical or deployment-blocking</td></tr>
          </tbody></table>
        </div>
        <p className="text-xs text-amber-800">Fleet records are not necessarily verified. Mileage values are project references, not approved railway maintenance standards.</p>
      </section>

      {/* Detailed Fleet Status Ledger */}
        <div id="train-allocation-details" className="scroll-mt-24 space-y-3">
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Layers className="h-4 w-4 text-sky-600" />
            3. Train Allocation Details
          </h3>

          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[1050px] text-left text-sm">
              <thead className="bg-sky-50/70 text-slate-700 font-semibold border-b border-sky-100">
                <tr>
                  <th className="py-2.5 px-3">Train ID</th>
                  <th className="py-2.5 px-3">Track</th>
                  <th className="py-2.5 px-3 text-right">Mileage</th>
                  <th className="py-2.5 px-3">Maintenance</th>
                  <th className="py-2.5 px-3">Cleaning</th>
                  <th className="py-2.5 px-3">Readiness</th>
                  <th className="py-2.5 px-3">Simulated Assignment</th>
                  <th className="py-2.5 px-3">Operational Rationale</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white text-sm">
                {fleet.map((t) => {
                  const action = assignmentFor(t.trainId);

                  const reason = decision.rationale[t.trainId] || 'No additional rationale recorded.';

                  return (
                    <tr key={t.id} className="hover:bg-sky-50/30 transition">
                      <td className="py-2 px-3 font-bold text-slate-900">{t.trainId}</td>
                      <td className="py-3 px-3 text-slate-600">Track #{t.trackNumber}</td>
                      <td className="py-3 px-3 text-right tabular-nums text-slate-700">{t.mileage.toLocaleString()} km</td>
                      <td className="py-2 px-3">
                        <span
                          className={`font-semibold ${
                            t.maintenanceStatus === 'OK' ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {t.maintenanceStatus}
                        </span>
                      </td>
                      <td className="py-2 px-3">
                        <span
                          className={`font-semibold ${
                            t.cleaningStatus === 'CLEAN' ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {t.cleaningStatus}
                        </span>
                      </td>
                      <td className="py-2 px-3">
                        <span className={t.operationalReadiness ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                          {t.operationalReadiness ? 'Ready' : 'Not Ready'}
                        </span>
                      </td>
                      <td className="py-2 px-3">
                        <span
                          className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${
                            action === 'DEPLOY'
                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                            : action === 'STANDBY'
                              ? 'bg-amber-100 text-amber-800 border border-amber-200'
                            : action === 'UNALLOCATED'
                            ? 'bg-slate-100 text-slate-700 border border-slate-200'
                            : 'bg-rose-100 text-rose-800 border border-rose-200'
                          }`}
                        >
                          {action}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-slate-600 font-sans truncate max-w-xs">{reason}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <section className="space-y-3" aria-labelledby="schedule-constraints-report-title">
          <h3 id="schedule-constraints-report-title" className="flex items-center gap-2 text-base font-bold text-slate-900"><ShieldAlert className="h-4 w-4 text-amber-700" />4. Scheduling Constraints</h3>
          {decision.eligibilityResults === undefined
            ? <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Per-train eligibility evidence is unavailable for this plan.</p>
            : <>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-xs text-slate-500">Ineligible trains</p><p className="mt-1 text-xl font-bold text-slate-900">{ineligibleResults.length}</p></div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-xs text-slate-500">Overlapping assignments</p><p className="mt-1 text-xl font-bold text-slate-900">{assignmentConflictResults.length}</p></div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-xs text-slate-500">Invalid operating period</p><p className="mt-1 text-xl font-bold text-slate-900">{invalidPeriodResults.length}</p></div>
              </div>
              {ineligibleResults.length > 0 ? <div className="overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[600px] text-left text-sm"><thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-600"><tr><th className="px-4 py-3">Train ID</th><th className="px-4 py-3">Constraint reasons</th></tr></thead><tbody className="divide-y divide-slate-100">{ineligibleResults.map((result) => <tr key={result.trainId}><th className="px-4 py-3 text-left font-mono font-semibold text-slate-900">{result.trainId}</th><td className="px-4 py-3 text-slate-700">{result.rejectionReasons.map((reason) => reason.message).join(' · ') || 'Not eligible for deployment.'}</td></tr>)}</tbody></table></div> : <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">No ineligible trains were reported by the evaluator.</p>}
            </>}
        </section>

        <section id="schedule-lifecycle-report-title" className="scroll-mt-24 space-y-3" aria-labelledby="schedule-lifecycle-heading">
          <h3 id="schedule-lifecycle-heading" className="flex items-center gap-2 text-base font-bold text-slate-900"><CalendarDays className="h-4 w-4 text-blue-700" />6. Schedule Record</h3>
          {schedule ? <div className="overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[620px] text-left text-sm"><thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-600"><tr><th className="px-4 py-3">Field</th><th className="px-4 py-3">Current value</th><th className="px-4 py-3">Source</th></tr></thead><tbody className="divide-y divide-slate-100">
            <tr><th className="px-4 py-3 text-left font-medium">Schedule reference</th><td className="px-4 py-3 font-mono">{schedule.id}</td><td className="px-4 py-3 text-slate-600">Current saved schedule pointer</td></tr>
            <tr><th className="px-4 py-3 text-left font-medium">Lifecycle status</th><td className="px-4 py-3 font-semibold">{schedule.currentStatus.replaceAll('_', ' ')}</td><td className="px-4 py-3 text-slate-600">Saved simulated lifecycle record</td></tr>
            <tr><th className="px-4 py-3 text-left font-medium">Current version</th><td className="px-4 py-3">{schedule.currentVersionNumber}</td><td className="px-4 py-3 text-slate-600">{scheduleVersions.length} version record(s) loaded</td></tr>
            <tr><th className="px-4 py-3 text-left font-medium">Last updated</th><td className="px-4 py-3">{schedule.updatedAt}</td><td className="px-4 py-3 text-slate-600">Schedule record timestamp</td></tr>
          </tbody></table></div> : <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-sm text-slate-700">No saved schedule record is available. The current allocation is a simulated planning snapshot, not a persisted schedule or dispatch authorization.</p>}
          <p className="text-xs text-amber-800">A saved schedule is still simulated. Its lifecycle status does not represent real-world dispatch authorization.</p>
        </section>

        <section className="space-y-3" aria-labelledby="forecast-capacity-report-title">
          <h3 id="forecast-capacity-report-title" className="flex items-center gap-2 text-base font-bold text-slate-900"><Gauge className="h-4 w-4 text-blue-700" />5. Forecast and Capacity Summary</h3>
          <div className="overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[700px] text-left text-sm"><thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-600"><tr><th className="px-4 py-3">Measure</th><th className="px-4 py-3">Value</th><th className="px-4 py-3">Context</th></tr></thead><tbody className="divide-y divide-slate-100">
            <tr><th className="px-4 py-3 text-left font-medium">Demand estimate</th><td className="px-4 py-3 tabular-nums">{planningSummary.forecastedPassengerDemand?.toLocaleString() ?? 'Unavailable'} {demandMeasureUnitLabel(planningSummary.demandMeasure)}</td><td className="px-4 py-3 text-slate-600">{planningSummary.demandProvenance} · {planningSummary.demandMeasure}</td></tr>
            <tr><th className="px-4 py-3 text-left font-medium">Eligible fleet capacity</th><td className="px-4 py-3 tabular-nums">{planningSummary.eligibleFleetCapacity?.toLocaleString() ?? 'Not available'}</td><td className="px-4 py-3 text-slate-600">{planningSummary.eligibleTrainCount ?? 'Unknown'} eligible × {effectiveCapacity?.toLocaleString() ?? 'unknown'} effective passengers/train</td></tr>
            <tr><th className="px-4 py-3 text-left font-medium">Allocated fleet capacity</th><td className="px-4 py-3 tabular-nums">{projectedCapacity?.toLocaleString() ?? 'Not available'}</td><td className="px-4 py-3 text-slate-600">{planningSummary.deployedTrainCount ?? 'Unknown'} deployed × {effectiveCapacity?.toLocaleString() ?? 'unknown'} effective passengers/train</td></tr>
            <tr><th className="px-4 py-3 text-left font-medium">Configured capacity assumption</th><td className="px-4 py-3 tabular-nums">{planningSummary.nominalPassengerCapacityPerTrain?.toLocaleString() ?? 'Unknown'} × {planningSummary.comfortFactor ?? 'Unknown'} = {effectiveCapacity?.toLocaleString() ?? 'Unknown'}</td><td className="px-4 py-3 text-slate-600">Nominal passenger capacity × project comfort factor</td></tr>
            <tr><th className="px-4 py-3 text-left font-medium">Required train estimate</th><td className="px-4 py-3 tabular-nums">{planningSummary.requiredTrainEstimate ?? 'Unavailable'}</td><td className="px-4 py-3 text-slate-600">For operating period {planningSummary.selectedOperatingPeriodLabel}</td></tr>
            <tr><th className="px-4 py-3 text-left font-medium">Demand coverage</th><td className="px-4 py-3 tabular-nums">{planningSummary.demandCoveragePercent === null ? 'N/A' : `${planningSummary.demandCoveragePercent}%`}</td><td className="px-4 py-3 text-slate-600">Allocated capacity {planningSummary.demandCoverageNumeratorAllocatedCapacity?.toLocaleString() ?? 'unknown'} ÷ selected forecast demand {planningSummary.demandCoverageDenominatorForecastDemand?.toLocaleString() ?? 'unknown'} × 100</td></tr>
            <tr><th className="px-4 py-3 text-left font-medium">Allocation status</th><td className="px-4 py-3">{deploymentStatus === 'UNAVAILABLE' || standbyStatus === 'UNAVAILABLE' ? 'Unavailable' : deploymentStatus === 'TARGET MET' && standbyStatus === 'TARGET MET' ? 'FEASIBLE' : 'SHORTAGE'}</td><td className="px-4 py-3 text-slate-600">{planningSummary.deploymentShortfall ?? 'Unknown'} deployment · {planningSummary.standbyShortfall ?? 'Unknown'} standby shortfall</td></tr>
          </tbody></table></div>
          <p className="text-xs text-slate-500">Demand is an estimate and does not establish onboard occupancy. Capacity values use configured project assumptions.</p>
        </section>

        {/* Simulated review status */}
        <div className="pt-6 border-t border-slate-200 space-y-4">
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-2">
            <h4 className="font-bold text-slate-900 flex items-center gap-1.5 text-xs uppercase tracking-wider">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              SIMULATED STATUS
            </h4>
            <p className="leading-relaxed">
              Demand provenance: {currentCycle.demandForecast?.dataProvenance ?? 'UNKNOWN'}. No verified genuine Hyderabad MMTS passenger observations are loaded; HMRL and BMRCL are separate systems/proxy sources. Fleet values may be unverified. No safety certification, operational authorization, approval, or dispatch is represented.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-8 pt-4">
            <div className="border-t border-slate-300 pt-2 text-xs">
              <span className="text-slate-500 block">UI profile · not authorization</span>
              <strong className="text-slate-900 block mt-1">{currentUser.displayName}</strong>
              <span className="text-amber-800 font-mono text-[10px]">SIMULATED REVIEW &bull; {timestamp}</span>
            </div>

            <div className="border-t border-slate-300 pt-2 text-xs">
              <span className="text-slate-500 block">Planner</span>
              <strong className="text-slate-900 block mt-1">Deterministic rule-based prototype</strong>
              <span className="text-slate-500 font-mono text-[10px]">Simulated rule-based score: {decision.reward} pts</span>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
