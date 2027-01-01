import React, { useState, useEffect } from 'react';
import { onAuthStateChanged, signOut, type User as FirebaseUser } from 'firebase/auth';
import { auth, hasTrustedDepotWriteAccess } from './firebase';
import {
  Train,
  Sliders,
  FileText,
  Activity,
  ShieldCheck,
  Cpu,
  Layers,
  BarChart3,
  Bot,
  Menu,
  X,
  Scan,
  LogOut,
  Database,
  Building2,
  RefreshCw,
  Sparkles,
  Zap,
  CheckCircle2,
  Wrench,
  AlertTriangle,
  LayoutDashboard,
  TrainFront,
  FlaskConical,
  FileBarChart,
  TrendingUp,
  Route,
  CalendarDays,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import {
  UserProfile,
  TrainSet,
  DepotConfig,
  DemandForecastScenario,
  InductionScheduleRecord,
  InductionScheduleVersion,
  ScheduleLifecycleAction,
  MaintenanceBatchTrainProposal,
  MaintenanceBatchTrainResult,
  InductionDecisionPlan,
  HourlyDemandCycle,
} from './types';
import {
  DEFAULT_DEPOT,
  INITIAL_DEMO_FLEET,
  getDemoOperatingPeriod,
} from './services/aiInductionEngine';
import { runPlanningCoordinator } from './services/planningCoordinator';
import {
  seedInitialDepotData,
  subscribeToFleet,
  createSimulatedSchedule,
  transitionSimulatedSchedule,
  subscribeToLatestSimulatedSchedule,
  subscribeToScheduleVersions,
  recordAuditLog,
  updateTrainState,
  applyReviewedMaintenanceTrainUpdate,
  subscribeToMaintenanceHistory,
  importMaintenanceHistoryEvents,
  persistSyntheticDemoFleetRows,
} from './services/dataService';
import {
  applySyntheticDemoImportLocally,
  loadSyntheticDemoImportSnapshot,
  saveSyntheticDemoImportSnapshot,
  toDepotEventRecord,
  type SyntheticDemoImportPreview,
  type SyntheticDemoImportResult,
} from './services/syntheticDemoImport';
import { applyReviewedMaintenanceBatchLocally } from './services/localMaintenanceBatch';
import {
  isLocalScheduleSnapshotCurrent,
  loadLocalScheduleSnapshot,
  saveLocalScheduleProposal,
  type LocalScheduleSnapshot,
} from './services/localSchedulePersistence';
import type { DepotMaintenanceEventRecord } from './types/depotManagement';
import type { MaintenanceHistoryEvent, MaintenanceHistoryPersistResult } from './services/maintenanceHistoryImport';
import { LoginPage } from './components/LoginPage';
import { OnboardingWizard } from './components/OnboardingWizard';
import { DocumentScannerModal } from './components/DocumentScannerModal';
import { DashboardOverview } from './components/DashboardOverview';
import { FleetAllocationPage } from './components/FleetAllocationPage';
import { SchedulePlanningWorkspace } from './components/SchedulePlanningWorkspace';
import { TicketBookingRushModule } from './components/TicketBookingRushModule';
import { computeTicketRushTelemetry } from './services/ticketService';
import { addOperatingDays, DEMO_OPERATING_DATE } from './services/operatingPeriod';
import { calculatePlanningSummary } from './services/planningSummary';
import { createMappoDecisionPlan, createMappoDemandCycle, runMappoInference, type MappoInferenceResult } from './services/mappoInferenceApi';
import { OperationalChatbot } from './components/OperationalChatbot';
import { ReportsView } from './components/ReportsView';
import { HistoricalDemandDataPage } from './components/HistoricalDemandDataPage';
import ScientificBenchmarks from './components/ScientificBenchmarks';
import { RouteAnalysisPage } from './components/RouteAnalysisPage';
import { DepotManagementWorkspace } from './components/DepotManagementWorkspace';

type AppTab = 'overview' | 'demandForecast' | 'routeAnalysis' | 'fleetAllocation' | 'schedulePlanning' | 'modelEvaluation' | 'reports' | 'depotManagement';

interface StoredMappoInference {
  snapshotKey: string;
  result: MappoInferenceResult;
  plan: InductionDecisionPlan;
  cycle: HourlyDemandCycle;
}

const APP_NAV_ITEMS = [
  { key: 'overview', label: 'Dashboard', icon: LayoutDashboard },
  { key: 'demandForecast', label: 'Demand Forecast', icon: TrendingUp },
  { key: 'routeAnalysis', label: 'Route Analysis', icon: Route },
  { key: 'fleetAllocation', label: 'Fleet & Allocation', icon: TrainFront },
  { key: 'schedulePlanning', label: 'Schedule Planning', icon: CalendarDays },
  { key: 'modelEvaluation', label: 'Model Evaluation', icon: FlaskConical },
  { key: 'reports', label: 'Reports', icon: FileBarChart },
  { key: 'depotManagement', label: 'Depot Management', icon: Building2 },
] as const;

export default function App() {
  // Auth & User Profile State
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [firebaseAuthInitialized, setFirebaseAuthInitialized] = useState(false);
  const [firebaseAuthError, setFirebaseAuthError] = useState<string | null>(null);
  const [trustedDepotWriter, setTrustedDepotWriter] = useState(false);

  // Depot & Operational State
  const [depot, setDepot] = useState<DepotConfig>(DEFAULT_DEPOT);
  const [fleet, setFleet] = useState<TrainSet[]>(INITIAL_DEMO_FLEET);
  const [maintenanceHistory, setMaintenanceHistory] = useState<DepotMaintenanceEventRecord[]>([]);
  const [operatingDate, setOperatingDate] = useState<string>(DEMO_OPERATING_DATE);
  const [selectedHour, setSelectedHour] = useState<number>(8); // Default 08:00 AM Morning Peak
  const [demandScenario, setDemandScenario] = useState<DemandForecastScenario>('BASELINE');
  const [activeTab, setActiveTab] = useState<AppTab>('overview');

  // Interactive Modals and Drawers
  const [isScannerOpen, setIsScannerOpen] = useState<boolean>(false);
  const [hasUnsavedPdfReviews, setHasUnsavedPdfReviews] = useState(false);
  const [isChatbotOpen, setIsChatbotOpen] = useState<boolean>(false);
  const [chatbotInitialQuery, setChatbotInitialQuery] = useState<string | null>(null);
  const [ticketSurgeBonus, setTicketSurgeBonus] = useState<number>(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const [notification, setNotification] = useState<string | null>(null);
  const [currentSchedule, setCurrentSchedule] = useState<InductionScheduleRecord | null>(null);
  const [scheduleVersions, setScheduleVersions] = useState<InductionScheduleVersion[]>([]);
  const [localScheduleSnapshot, setLocalScheduleSnapshot] = useState<LocalScheduleSnapshot | null>(null);
  const [scheduleWritePending, setScheduleWritePending] = useState(false);
  const [scheduleWriteError, setScheduleWriteError] = useState<string | null>(null);
  const [mappoInference, setMappoInference] = useState<StoredMappoInference | null>(null);
  const [mappoInferencePending, setMappoInferencePending] = useState(false);
  const [mappoInferenceError, setMappoInferenceError] = useState<string | null>(null);

  // One app-wide Firebase auth listener; local/demo profiles never establish Firebase identity.
  useEffect(() => {
    let active = true;
    return onAuthStateChanged(auth, (user) => {
      const authenticatedUser = user && !user.isAnonymous ? user : null;
      // Hide the previous identity's data while the new Firebase principal and
      // its trusted claims are being resolved.
      setFirebaseAuthInitialized(false);
      setCurrentUser(null);
      setFirebaseUser(authenticatedUser);
      setFirebaseAuthError(null);
      setTrustedDepotWriter(false);
      setFleet(INITIAL_DEMO_FLEET);
      setMaintenanceHistory([]);
      setCurrentSchedule(null);
      setScheduleVersions([]);
      setScheduleWritePending(false);
      setScheduleWriteError(null);

      void (async () => {
        const canWrite = authenticatedUser
          ? await hasTrustedDepotWriteAccess(authenticatedUser, depot.id)
          : false;
        if (!active || (authenticatedUser && auth.currentUser?.uid !== authenticatedUser.uid)) return;
        setTrustedDepotWriter(canWrite);
        if (authenticatedUser) {
          setCurrentUser({
            uid: authenticatedUser.uid,
            email: authenticatedUser.email ?? '',
            displayName: authenticatedUser.displayName ?? 'Firebase user',
            role: 'ROLE_DEPOT_MANAGER',
            depotId: depot.id,
            firstLogin: false,
            createdAt: authenticatedUser.metadata.creationTime ?? new Date().toISOString(),
          });
          localStorage.removeItem('metro_demo_session');
          localStorage.removeItem('metro_user_session');
        } else if (localStorage.getItem('metro_demo_session') === 'true') {
          try {
            const saved = localStorage.getItem('metro_user_session');
            setCurrentUser(saved ? JSON.parse(saved) as UserProfile : null);
          } catch {
            localStorage.removeItem('metro_demo_session');
            localStorage.removeItem('metro_user_session');
            setCurrentUser(null);
          }
        } else {
          localStorage.removeItem('metro_user_session');
          setCurrentUser(null);
        }
        setFirebaseAuthInitialized(true);
      })();
    }, () => {
      if (!active) return;
      setFirebaseUser(null);
      setTrustedDepotWriter(false);
      setCurrentUser(null);
      setFleet(INITIAL_DEMO_FLEET);
      setMaintenanceHistory([]);
      setCurrentSchedule(null);
      setScheduleVersions([]);
      setScheduleWritePending(false);
      setScheduleWriteError(null);
      setFirebaseAuthError('Firebase authentication could not be restored. Use the local demo profile or retry sign-in.');
      setFirebaseAuthInitialized(true);
      if (localStorage.getItem('metro_demo_session') === 'true') {
        try {
          const saved = localStorage.getItem('metro_user_session');
          setCurrentUser(saved ? JSON.parse(saved) as UserProfile : null);
        } catch {
          localStorage.removeItem('metro_demo_session');
          localStorage.removeItem('metro_user_session');
        }
      }
    });
  }, [depot.id]);

  // Deterministic agent proposals are coordinated from one shared application snapshot.
  const planningResult = runPlanningCoordinator({
    snapshotId: `planning:${depot.id}:${operatingDate}:${selectedHour}:${demandScenario}`,
    fleet,
    depot,
    operatingDate,
    selectedHour,
    scenario: demandScenario,
  });
  const demandCycles = planningResult.demandCycles;
  const activeCycle = planningResult.activeCycle;
  const activeDecision = planningResult.plan;
  const maintenanceMetrics = planningResult.maintenanceMetrics;
  const planningSummary = planningResult.planningSummary;
  const planningSnapshotKey = `${planningResult.snapshotId}:${planningResult.fleetSnapshotReference}`;
  const currentMappoInference = mappoInference?.snapshotKey === planningSnapshotKey ? mappoInference : null;
  const scheduleDecision = currentMappoInference?.plan ?? activeDecision;
  const scheduleCycle = currentMappoInference?.cycle ?? activeCycle;
  const schedulePlanningSummary = currentMappoInference
    ? calculatePlanningSummary(fleet, demandCycles, currentMappoInference.cycle, currentMappoInference.plan, depot)
    : planningSummary;
  const selectedOperatingPeriod = getDemoOperatingPeriod(selectedHour, operatingDate);
  const scheduleProposalSnapshotKey = currentMappoInference?.snapshotKey ?? planningSnapshotKey;
  const scheduleProposalIsCurrent = scheduleProposalSnapshotKey === planningSnapshotKey
    && scheduleDecision.operatingPeriod?.start === selectedOperatingPeriod.start
    && scheduleDecision.operatingPeriod.end === selectedOperatingPeriod.end
    && scheduleDecision.operatingPeriod.operatingDate === selectedOperatingPeriod.operatingDate
    && scheduleDecision.operatingPeriod.hour === selectedOperatingPeriod.hour
    && scheduleDecision.operatingPeriod.timeZone === selectedOperatingPeriod.timeZone;
  const canCreateLocalSchedule = firebaseAuthInitialized && !firebaseUser && scheduleProposalIsCurrent;
  const canCreateSchedule = firebaseAuthInitialized
    && (firebaseUser ? trustedDepotWriter : canCreateLocalSchedule);
  const savedLocalScheduleIsCurrent = localScheduleSnapshot
    ? isLocalScheduleSnapshotCurrent(localScheduleSnapshot, planningSnapshotKey, planningResult.fleetSnapshotReference)
    : null;

  // Real-time Ticket Booking Telemetry & Passenger Rush
  const ticketTelemetry = computeTicketRushTelemetry(
    activeDecision.deployedTrainIds,
    fleet,
    selectedHour,
    activeCycle.actualDemand,
    ticketSurgeBonus,
    depot
  );

  // Keep the local synthetic fleet until an actual Firebase user is ready.
  useEffect(() => {
    if (!firebaseAuthInitialized) return;
    if (!firebaseUser) {
      const localSnapshot = loadSyntheticDemoImportSnapshot(depot.id);
      setFleet(localSnapshot?.fleet ?? INITIAL_DEMO_FLEET);
      setMaintenanceHistory(localSnapshot?.maintenanceEvents ?? []);
      return;
    }
    let active = true;
    const uid = firebaseUser.uid;
    if (trustedDepotWriter) void seedInitialDepotData(depot.id, uid);
    const unsubscribe = subscribeToFleet(depot.id, uid, (updatedFleet) => {
      if (active && auth.currentUser?.uid === uid) setFleet(updatedFleet);
    }, () => {
      if (active && auth.currentUser?.uid === uid) setScheduleWriteError('Fleet data could not be loaded or validated; the last available fleet state is retained.');
    });
    return () => { active = false; unsubscribe(); };
  }, [depot.id, firebaseAuthInitialized, firebaseUser?.uid, trustedDepotWriter]);

  useEffect(() => {
    if (!firebaseAuthInitialized || !firebaseUser) {
      // Local demo fleet and maintenance history are restored together above.
      return;
    }
    const uid = firebaseUser.uid;
    return subscribeToMaintenanceHistory(depot.id, uid, (events) => {
      if (auth.currentUser?.uid === uid) setMaintenanceHistory(events);
    }, () => {
      if (auth.currentUser?.uid === uid) showToast('Maintenance history could not be completely loaded; malformed records are withheld.');
    });
  }, [depot.id, firebaseAuthInitialized, firebaseUser?.uid]);

  useEffect(() => {
    setCurrentSchedule(null);
    setScheduleVersions([]);
    setLocalScheduleSnapshot(null);
    if (!firebaseAuthInitialized) return;
    if (!firebaseUser) {
      const local = loadLocalScheduleSnapshot(depot.id);
      setLocalScheduleSnapshot(local);
      setCurrentSchedule(local?.schedule ?? null);
      setScheduleVersions(local?.versions ?? []);
      setScheduleWriteError(null);
      return;
    }
    const uid = firebaseUser.uid;
    return subscribeToLatestSimulatedSchedule(depot.id, uid, (schedule) => {
      if (auth.currentUser?.uid !== uid) return;
      setCurrentSchedule(schedule);
      setScheduleWriteError(null);
    }, () => {
      if (auth.currentUser?.uid !== uid) return;
      setScheduleWriteError('Could not load simulated schedule history from Firestore. Check access and connection.');
    });
  }, [depot.id, firebaseAuthInitialized, firebaseUser?.uid]);

  useEffect(() => {
    if (!firebaseAuthInitialized || !firebaseUser || !currentSchedule) return;
    setScheduleVersions([]);
    const uid = firebaseUser.uid;
    return subscribeToScheduleVersions(depot.id, currentSchedule.id, uid, (versions) => {
      if (auth.currentUser?.uid === uid) setScheduleVersions(versions);
    }, () => {
      if (auth.currentUser?.uid !== uid) return;
      setScheduleWriteError('Could not load this simulated schedule’s version history from Firestore.');
    });
  }, [depot.id, firebaseAuthInitialized, firebaseUser?.uid, currentSchedule?.id]);

  const showToast = (msg: string) => {
    setNotification(msg);
    setTimeout(() => setNotification(null), 3500);
  };

  // Handle Login
  const handleLoginSuccess = (user: UserProfile, source: 'FIREBASE' | 'DEMO') => {
    setCurrentUser(user);
    if (source === 'DEMO') {
      localStorage.setItem('metro_demo_session', 'true');
      localStorage.setItem('metro_user_session', JSON.stringify(user));
      showToast(`Local demo profile selected: ${user.displayName}`);
    } else {
      localStorage.removeItem('metro_demo_session');
      localStorage.removeItem('metro_user_session');
      showToast(`Firebase account signed in: ${user.displayName}`);
    }
  };

  // Handle Logout
  const handleLogout = async () => {
    if (hasUnsavedPdfReviews && !window.confirm('There are PDF review changes that are still saving or failed to save. Sign out and discard the unsaved local changes?')) return;
    try {
      localStorage.removeItem('metro_demo_session');
      localStorage.removeItem('metro_user_session');
      if (auth.currentUser) await signOut(auth);
    } catch {
      showToast('Sign out could not be completed. Your session remains active.');
      return;
    }
    setCurrentUser(null);
    setIsScannerOpen(false);
    showToast('Session logged out successfully.');
  };

  // Handle First-Time Onboarding Completion
  const handleOnboardingComplete = (newDepot: DepotConfig, initialFleet: TrainSet[]) => {
    setDepot(newDepot);
    setFleet(initialFleet);
    if (currentUser) {
      const updatedUser = { ...currentUser, firstLogin: false };
      setCurrentUser(updatedUser);
      localStorage.setItem('metro_user_session', JSON.stringify(updatedUser));
    }
    showToast('Depot initialization complete! Operational dashboard unlocked.');
  };

  const handleRunMappoInference = async () => {
    if (mappoInferencePending) return;
    setMappoInferencePending(true);
    setMappoInferenceError(null);
    setMappoInference(null);
    try {
      const result = await runMappoInference({
        scenario: demandScenario === 'SURGE' ? 'SURGE' : 'BASELINE',
        fleetSnapshot: fleet,
        fleetSource: 'OFFLINE_FIXTURE',
        depot,
        operatingPeriod: getDemoOperatingPeriod(selectedHour, operatingDate),
        randomSeed: 0,
      });
      const plan = createMappoDecisionPlan(activeDecision, result);
      const cycle = createMappoDemandCycle(activeCycle, result);
      setMappoInference({ snapshotKey: planningSnapshotKey, result, plan, cycle });
    } catch (error) {
      setMappoInferenceError(error instanceof Error ? error.message : 'MAPPO inference could not be completed.');
    } finally {
      setMappoInferencePending(false);
    }
  };

  const handleUseMappoInSchedule = () => {
    if (!currentMappoInference) return;
    setActiveTab('schedulePlanning');
    showToast('The current MAPPO proposal is displayed in Schedule Planning for review only.');
  };

  // Advance to next period or run live induction cycle
  const handleExecuteNextPeriod = () => {
    setIsSimulating(true);
    setTimeout(() => {
      const nextHour = (selectedHour + 1) % 24;
      setSelectedHour(nextHour);
      if (selectedHour === 23) setOperatingDate((date) => addOperatingDays(date, 1));
      setIsSimulating(false);

      if (firebaseUser && trustedDepotWriter) {
        void recordAuditLog({
          id: `audit-sim-${crypto.randomUUID()}`,
          userId: firebaseUser.uid,
          depotId: depot.id,
          action: 'SIMULATED_PERIOD_ADVANCED',
          details: `Advanced the illustrative planning view to ${String(nextHour).padStart(2, '0')}:00. No schedule was saved, approved, or dispatched.`,
          timestamp: new Date().toISOString(),
        });
      }
      showToast(`Simulated planning view advanced to Period ${String(nextHour).padStart(2, '0')}:00. No schedule was saved or dispatched.`);
    }, 400);
  };

  const handleCreateSimulatedSchedule = async () => {
    if (!firebaseAuthInitialized) {
      setScheduleWriteError('Schedule saving is unavailable until the application has restored its sign-in state.');
      return;
    }
    if (!firebaseUser) {
      if (!canCreateLocalSchedule || scheduleProposalSnapshotKey !== planningSnapshotKey) {
        setScheduleWriteError('This schedule proposal is stale because its operating period or fleet snapshot changed. Generate it again before saving.');
        return;
      }
      setScheduleWritePending(true);
      setScheduleWriteError(null);
      try {
        const saved = saveLocalScheduleProposal({
          depotId: depot.id,
          plan: scheduleDecision,
          actor: { actorId: 'local-demo', actorLabel: 'Local Demo' },
          planningSnapshotKey: scheduleProposalSnapshotKey,
          currentPlanningSnapshotKey: planningSnapshotKey,
          currentOperatingPeriod: selectedOperatingPeriod,
          fleetSnapshotReference: planningResult.fleetSnapshotReference,
          source: currentMappoInference ? 'MAPPO' : 'RULE-BASED',
          savedAt: new Date().toISOString(),
        });
        setLocalScheduleSnapshot(saved.snapshot);
        setCurrentSchedule(saved.snapshot.schedule);
        setScheduleVersions(saved.snapshot.versions);
        showToast(saved.status === 'DUPLICATE'
          ? `This unchanged proposal is already saved as local demo version ${saved.snapshot.schedule.currentVersionNumber}.`
          : `Saved local demo schedule version ${saved.snapshot.schedule.currentVersionNumber}.`);
      } catch (error) {
        setScheduleWriteError(error instanceof Error ? error.message : 'The local demo schedule could not be saved.');
      } finally {
        setScheduleWritePending(false);
      }
      return;
    }
    if (!trustedDepotWriter) {
      setScheduleWriteError('Firestore schedule persistence requires Firebase authentication and the trusted depot-write claim.');
      return;
    }
    setScheduleWritePending(true);
    setScheduleWriteError(null);
    try {
      const result = await createSimulatedSchedule(depot.id, scheduleDecision, {
        actorId: firebaseUser.uid,
        actorLabel: firebaseUser.displayName ?? 'Firebase user',
      });
      setCurrentSchedule(result.schedule);
      setScheduleVersions([result.version]);
      showToast('Generated simulated schedule saved. It has not been approved or dispatched.');
    } catch (error) {
      setScheduleWriteError(error instanceof Error ? error.message : 'The simulated schedule could not be saved.');
    } finally {
      setScheduleWritePending(false);
    }
  };

  const handleScheduleLifecycleAction = async (
    action: ScheduleLifecycleAction,
    details: { reviewNote?: string; rejectionReason?: string } = {},
  ) => {
    if (!firebaseAuthInitialized || !firebaseUser || !trustedDepotWriter || !currentSchedule) {
      setScheduleWriteError('A Firebase-authenticated user with a trusted depot write claim is required. Demo profiles cannot change schedule records.');
      return;
    }
    setScheduleWritePending(true);
    setScheduleWriteError(null);
    try {
      const result = await transitionSimulatedSchedule(depot.id, currentSchedule.id, action, {
        actorId: firebaseUser.uid,
        actorLabel: firebaseUser.displayName ?? 'Firebase user',
      }, {
        ...details,
        ...(action === 'REVISE' ? { revisedPlan: activeDecision } : {}),
      });
      setCurrentSchedule(result.schedule);
      setScheduleVersions((previous) => [...previous.filter((item) => item.id !== result.version.id), result.version]
        .sort((a, b) => a.versionNumber - b.versionNumber));
      const success = action === 'APPROVE'
        ? 'Simulated review marked approved. This is not authorization or dispatch.'
        : action === 'REJECT'
          ? 'Simulated review rejection saved with its reason.'
          : action === 'REVISE'
            ? 'New generated revision saved; prior review history remains preserved.'
            : 'Simulated schedule submitted for review.';
      showToast(success);
    } catch (error) {
      setScheduleWriteError(error instanceof Error ? error.message : 'The simulated review action could not be saved.');
    } finally {
      setScheduleWritePending(false);
    }
  };

  // Simulate Operational Scenarios
  const handleSimulateScenario = async (scenario: 'surge' | 'breakdown' | 'normal') => {
    if (scenario === 'breakdown') {
      const target = fleet.find((t) => t.trainId === 'T-101');
      if (target) {
        setFleet((previous) => previous.map((train) => train.trainId === target.trainId
          ? { ...train, operationalReadiness: false, maintenanceStatus: 'DUE' }
          : train));
        showToast('Applied a local simulated defect to T-101. No Firestore fleet record was changed.');
      }
    } else if (scenario === 'surge') {
      setDemandScenario('SURGE');
      setSelectedHour(8); // Switch to 08:00 peak
      showToast('Applied a 30% synthetic demand surge to the 08:00 forecast; train requirements were recalculated.');
    } else {
      // Normal schedule reset
      setDemandScenario('BASELINE');
      setFleet(INITIAL_DEMO_FLEET);
      showToast('Restored the local synthetic fleet baseline.');
    }
  };

  // Open Chatbot pre-populated with a confirmation query
  const handleOpenChatbotWithQuery = (query: string) => {
    setChatbotInitialQuery(query);
    setIsChatbotOpen(true);
  };

  // Direct train state update from High Mileage radar
  const handleUpdateTrainState = async (updatedTrain: TrainSet): Promise<void> => {
    if (!firebaseAuthInitialized || !firebaseUser || !trustedDepotWriter) {
      throw new Error('A Firebase-authenticated user with a trusted depot write claim is required to update fleet records.');
    }
    await updateTrainState(depot.id, updatedTrain);
    setFleet((prev) => prev.map((t) => (t.id === updatedTrain.id ? updatedTrain : t)));
    showToast(`Updated ${updatedTrain.trainId}: Status ${updatedTrain.currentStatus}, Maint ${updatedTrain.maintenanceStatus}`);
  };

  const handleApplyMaintenanceBatch = async (proposals: MaintenanceBatchTrainProposal[]): Promise<MaintenanceBatchTrainResult[]> => {
    const results: MaintenanceBatchTrainResult[] = [];
    if (!firebaseAuthInitialized) {
      return proposals.map(({ trainId, fields }): MaintenanceBatchTrainResult => ({ trainId, status: 'FAILED', changedFields: fields.map(({ field }) => field), error: 'Authentication state is still loading. Please try again.' }));
    }
    if (!firebaseUser) {
      const applied = applyReviewedMaintenanceBatchLocally({
        depotId: depot.id,
        proposals,
        currentFleet: fleet,
        maintenanceEvents: maintenanceHistory,
        storage: localStorage,
      });
      const succeeded = applied.results.filter((result) => result.status === 'SUCCESS').length;
      if (succeeded > 0) {
        setFleet(applied.fleet);
        showToast(`Updated ${succeeded} train${succeeded === 1 ? '' : 's'} in browser-local demo data. Not saved to Firestore; values remain unverified.`);
      }
      return applied.results;
    }
    if (!trustedDepotWriter) {
      return proposals.map(({ trainId, fields }): MaintenanceBatchTrainResult => ({ trainId, status: 'FAILED', changedFields: fields.map(({ field }) => field), error: 'Firebase sign-in and trusted depot write claim required.' }));
    }
    for (const proposal of proposals) {
      try {
        const outcome = await applyReviewedMaintenanceTrainUpdate(depot.id, firebaseUser.uid, proposal);
        if (outcome.status === 'SKIPPED_CONFLICT') {
          results.push({ trainId: proposal.trainId, status: 'SKIPPED_CONFLICT', changedFields: proposal.fields.map(({ field }) => field), error: outcome.error });
          continue;
        }
        setFleet((previous) => previous.map((train) => train.id === outcome.updatedTrain.id ? outcome.updatedTrain : train));
        results.push({ trainId: proposal.trainId, status: 'SUCCESS', changedFields: proposal.fields.map(({ field }) => field) });
      } catch (error) {
        results.push({ trainId: proposal.trainId, status: 'FAILED', changedFields: proposal.fields.map(({ field }) => field), error: error instanceof Error ? error.message : 'Persistence failed.' });
      }
    }
    const succeeded = results.filter((result) => result.status === 'SUCCESS').length;
    if (succeeded > 0) showToast(`Persisted approved updates for ${succeeded} train${succeeded === 1 ? '' : 's'}; imported values remain unverified.`);
    return results;
  };

  const handleImportMaintenanceHistory = async (events: MaintenanceHistoryEvent[]): Promise<MaintenanceHistoryPersistResult[]> => {
    if (!firebaseAuthInitialized || !firebaseUser || !trustedDepotWriter) {
      throw new Error('Firebase sign-in and a trusted depot-write claim are required. Local demo profiles cannot persist maintenance history.');
    }
    const results = await importMaintenanceHistoryEvents(depot.id, firebaseUser.uid, events);
    const succeeded = results.filter((result) => result.status === 'SUCCESS').length;
    const failed = results.filter((result) => result.status === 'FAILED').length;
    if (succeeded > 0) showToast(`Saved ${succeeded} maintenance history event${succeeded === 1 ? '' : 's'}; fleet status was not changed.`);
    if (failed > 0) showToast(`${failed} maintenance history event${failed === 1 ? '' : 's'} failed to save.`);
    return results;
  };

  const handleApplySyntheticDemoImport = async (
    preview: SyntheticDemoImportPreview,
    mode: 'LOCAL_DEMO' | 'FIRESTORE',
  ): Promise<SyntheticDemoImportResult> => {
    if (!firebaseAuthInitialized) throw new Error('Firebase authentication state is still loading. Try again when it is ready.');
    if (mode === 'LOCAL_DEMO') {
      if (firebaseUser) throw new Error('Local demo persistence is unavailable during a Firebase-authenticated session.');
      const applied = applySyntheticDemoImportLocally({ preview, currentFleet: fleet, existingEvents: maintenanceHistory });
      const snapshot = {
        version: 1 as const,
        configuredDepotId: depot.id,
        importedAt: new Date().toISOString(),
        fleet: applied.fleet,
        maintenanceEvents: applied.maintenanceEvents,
      };
      saveSyntheticDemoImportSnapshot(snapshot);
      setFleet(applied.fleet);
      setMaintenanceHistory(applied.maintenanceEvents);
      showToast(`Local synthetic demo import: ${applied.results.filter((item) => item.status === 'SUCCESS').length} records saved in this browser.`);
      return applied;
    }

    if (!firebaseUser || !trustedDepotWriter) throw new Error('Firestore persistence requires Firebase sign-in and the trusted depot-write claim.');
    if (preview.configuredDepotId !== depot.id) throw new Error('The depot changed after preview. Validate the files again.');

    const results: SyntheticDemoImportResult['results'] = [];
    const fleetWrites = await persistSyntheticDemoFleetRows(depot.id, firebaseUser.uid, preview.fleetRows);
    let persistedFleet = [...fleet];
    for (const row of preview.fleetRows) {
      if (row.status === 'INVALID') results.push({ recordId: row.trainId, category: 'FLEET', status: 'SKIPPED_INVALID', error: row.errors.join(' ') });
      else if (row.status === 'CONFLICT') results.push({ recordId: row.trainId, category: 'FLEET', status: 'SKIPPED_CONFLICT', error: row.errors.join(' ') });
      else if (row.status === 'UNCHANGED') results.push({ recordId: row.trainId, category: 'FLEET', status: 'UNCHANGED' });
      else {
        const write = fleetWrites.find((item) => item.trainId === row.trainId);
        if (write?.status === 'SUCCESS' && write.updatedTrain) {
          persistedFleet = persistedFleet.map((train) => train.id === write.updatedTrain?.id ? write.updatedTrain : train);
          results.push({ recordId: row.trainId, category: 'FLEET', status: 'SUCCESS' });
        } else results.push({ recordId: row.trainId, category: 'FLEET', status: write?.status ?? 'FAILED', error: write?.error ?? 'No persistence result was returned.' });
      }
    }
    setFleet(persistedFleet);

    const eventRows = preview.maintenanceRows;
    let persistedMaintenanceHistory = [...maintenanceHistory];
    let eventWrites: MaintenanceHistoryPersistResult[] = [];
    let eventBatchError: string | null = null;
    try {
      const events = eventRows.flatMap((row) => row.status === 'READY' && row.event ? [row.event] : []);
      eventWrites = await importMaintenanceHistoryEvents(depot.id, firebaseUser.uid, events);
    } catch (error) {
      eventBatchError = error instanceof Error ? error.message : 'Maintenance history persistence failed.';
    }
    for (const row of eventRows) {
      if (row.status === 'INVALID') results.push({ recordId: row.eventId, category: 'MAINTENANCE', status: 'SKIPPED_INVALID', error: row.errors.join(' ') });
      else if (row.status === 'DUPLICATE') results.push({ recordId: row.eventId, category: 'MAINTENANCE', status: 'DUPLICATE', error: row.errors.join(' ') });
      else {
        const write = eventWrites.find((item) => item.eventId === row.eventId);
        if (write?.status === 'SUCCESS' && row.event) {
          const persistedEvent = toDepotEventRecord(row.event, new Date().toISOString(), firebaseUser.uid);
          if (!persistedMaintenanceHistory.some((event) => event.eventId === row.eventId)) persistedMaintenanceHistory.push(persistedEvent);
          results.push({ recordId: row.eventId, category: 'MAINTENANCE', status: 'SUCCESS' });
        } else results.push({ recordId: row.eventId, category: 'MAINTENANCE', status: write?.status === 'DUPLICATE' ? 'DUPLICATE' : 'FAILED', error: write?.error ?? eventBatchError ?? 'No persistence result was returned.' });
      }
    }
    setMaintenanceHistory(persistedMaintenanceHistory);
    const succeeded = results.filter((item) => item.status === 'SUCCESS').length;
    const failed = results.filter((item) => item.status === 'FAILED' || item.status === 'SKIPPED_CONFLICT' || item.status === 'SKIPPED_INVALID').length;
    if (succeeded) showToast(`Persisted ${succeeded} synthetic demo records to Firestore${failed ? `; ${failed} failed or were skipped` : ''}.`);
    return { fleet: persistedFleet, maintenanceEvents: persistedMaintenanceHistory, results };
  };

  if (!firebaseAuthInitialized) {
    return <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-600" role="status">Restoring Firebase sign-in state…</div>;
  }

  // If not logged in, render LoginPage
  if (!currentUser) {
    return <LoginPage onLoginSuccess={handleLoginSuccess} authError={firebaseAuthError} />;
  }

  // If first login, render OnboardingWizard
  if (currentUser.firstLogin) {
    return <OnboardingWizard onComplete={handleOnboardingComplete} />;
  }

  return (
      <div className="min-h-screen bg-slate-50 text-slate-800 font-sans">
        {notification && <div className="fixed right-5 top-5 z-[70] flex items-center gap-2 rounded-xl border border-blue-200 bg-white px-4 py-3 text-sm font-semibold text-blue-900 shadow-lg" role="status"><Sparkles className="h-4 w-4 text-blue-600" />{notification}</div>}
        <div className="flex min-h-screen">
          {mobileMenuOpen && <button aria-label="Close navigation drawer" onClick={() => setMobileMenuOpen(false)} className="fixed inset-0 z-40 bg-slate-950/30 lg:hidden" />}
          <aside aria-label="Application sidebar" className={`fixed inset-y-0 left-0 z-50 flex h-screen w-64 shrink-0 flex-col border-r border-slate-200 bg-white shadow-sm transition-[width,transform] duration-200 lg:sticky lg:top-0 lg:translate-x-0 ${sidebarCollapsed ? 'lg:w-[72px]' : 'lg:w-60'} ${mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'}`}>
            <div className={`flex min-h-[76px] items-center border-b border-slate-100 px-4 ${sidebarCollapsed ? 'lg:justify-center lg:px-2' : 'gap-3'}`} title={`RailSync · ${depot.name} (${depot.code})`}>
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white"><Train className="h-5 w-5" /></div>
              <div className={sidebarCollapsed ? 'lg:hidden' : ''}>
                <p className="whitespace-nowrap text-base font-bold tracking-tight text-slate-900">RailSync</p>
                <p className="max-w-40 truncate text-xs text-slate-500" title={depot.name}>{depot.code} · {depot.name}</p>
              </div>
            </div>
            <div className={`flex items-center px-3 py-3 ${sidebarCollapsed ? 'lg:justify-center lg:px-2' : 'justify-end'}`}>
              <button onClick={() => setSidebarCollapsed((value) => !value)} title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-pressed={sidebarCollapsed} className="hidden rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 lg:inline-flex">
                {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
              </button>
            </div>
            <nav aria-label="Primary navigation" className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 pb-4">
              {APP_NAV_ITEMS.map(({ key, label, icon: Icon }) => (
                <button key={key} onClick={() => { setActiveTab(key); setMobileMenuOpen(false); }} aria-current={activeTab === key ? 'page' : undefined} title={sidebarCollapsed ? label : undefined} className={`flex min-h-11 w-full items-center gap-3 rounded-r-lg border-l-[3px] px-3 py-2.5 text-left text-sm font-semibold transition-colors ${sidebarCollapsed ? 'lg:justify-center lg:px-0' : ''} ${activeTab === key ? 'border-blue-700 bg-blue-50 text-blue-800' : 'border-transparent text-slate-600 hover:bg-slate-50 hover:text-slate-950'}`}>
                  <Icon className="h-[18px] w-[18px] shrink-0" /><span className={sidebarCollapsed ? 'lg:sr-only' : ''}>{label}</span>
                </button>
              ))}
            </nav>
            <div className="space-y-1 border-t border-slate-100 px-3 py-4">
              <p className={`px-3 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 ${sidebarCollapsed ? 'lg:sr-only' : ''}`}>Tools</p>
              <button onClick={() => { setIsScannerOpen(true); setMobileMenuOpen(false); }} title={sidebarCollapsed ? 'OCR Ingestion' : undefined} className={`flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 ${sidebarCollapsed ? 'lg:justify-center lg:px-0' : ''}`}><Scan className="h-4 w-4 shrink-0" /><span className={sidebarCollapsed ? 'lg:sr-only' : ''}>OCR Ingestion</span></button>
              <button onClick={() => { setIsChatbotOpen(true); setMobileMenuOpen(false); }} title={sidebarCollapsed ? 'AI Assistant' : undefined} className={`flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 ${sidebarCollapsed ? 'lg:justify-center lg:px-0' : ''}`}><Bot className="h-4 w-4 shrink-0" /><span className={sidebarCollapsed ? 'lg:sr-only' : ''}>AI Assistant</span></button>
            </div>
          </aside>

          <div className="flex min-h-screen min-w-0 flex-1 flex-col">
            <header className="sticky top-0 z-30 flex min-h-[72px] items-center justify-between gap-3 border-b border-slate-200 bg-white/95 px-4 shadow-sm backdrop-blur sm:px-6 lg:px-8">
              <div className="flex min-w-0 items-center gap-3">
                <button onClick={() => setMobileMenuOpen(true)} aria-label="Open navigation drawer" aria-expanded={mobileMenuOpen} className="rounded-lg p-2 text-slate-600 transition hover:bg-slate-100 lg:hidden"><Menu className="h-5 w-5" /></button>
                <div className="min-w-0"><p className="truncate text-base font-bold tracking-tight text-slate-900 sm:text-lg">Planning snapshot</p><p className="hidden text-xs text-slate-500 sm:block">{depot.code} · {activeDecision.timePeriod}</p></div>
              </div>
              <div className="flex min-w-0 items-center gap-2 sm:gap-4">
                <div className="hidden min-w-0 text-right sm:block md:hidden"><p className="max-w-24 truncate text-[11px] font-semibold text-slate-800">{currentUser.displayName}</p></div>
                <div className="hidden min-w-0 text-right md:block"><p className="truncate text-xs font-semibold text-slate-800">{currentUser.displayName}</p></div>
                <span title={firebaseUser ? 'Firebase authenticated' : 'Local demo profile'} className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-semibold text-slate-700 sm:hidden">{firebaseUser ? 'Firebase' : 'Demo'}</span>
                <span className={`hidden rounded-full px-2.5 py-1 text-[10px] font-semibold sm:inline-flex ${firebaseUser ? trustedDepotWriter ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-700' : 'bg-amber-50 text-amber-800'}`}>
                  {firebaseUser ? (trustedDepotWriter ? 'FIREBASE · WRITE CLAIM' : 'FIREBASE · READ ONLY') : 'LOCAL DEMO · NOT SIGNED IN'}
                </span>
                <button onClick={handleLogout} title="Sign out" aria-label="Sign out" className="rounded-lg p-2 text-slate-500 transition hover:bg-rose-50 hover:text-rose-700"><LogOut className="h-4 w-4" /></button>
              </div>
            </header>

            <main className="mx-auto w-full max-w-[1720px] flex-1 space-y-7 overflow-x-hidden px-4 py-6 sm:px-6 sm:py-8 xl:px-10">
        {/* Dashboard overview */}
        {activeTab === 'overview' && (
          <DashboardOverview
            fleet={fleet}
            demandCycles={demandCycles}
            decision={activeDecision}
            schedule={currentSchedule}
            maintenanceMetrics={maintenanceMetrics}
            planningSummary={planningSummary}
            depot={depot}
            selectedHour={selectedHour}
            onSelectHour={setSelectedHour}
            onOpenFleet={() => setActiveTab('fleetAllocation')}
            onOpenDemandForecast={() => setActiveTab('demandForecast')}
            onOpenSchedulePlanning={() => setActiveTab('schedulePlanning')}
            onOpenRouteAnalysis={() => setActiveTab('routeAnalysis')}
            onOpenModelEvaluation={() => setActiveTab('modelEvaluation')}
            canUpdateFleet={Boolean(firebaseUser && trustedDepotWriter)}
            onUpdateTrainState={handleUpdateTrainState}
            onOpenChatbotWithQuery={handleOpenChatbotWithQuery}
          />
        )}

        {activeTab === 'schedulePlanning' && (
          <SchedulePlanningWorkspace
            fleet={fleet}
            demandCycles={demandCycles}
            currentCycle={scheduleCycle}
            decision={scheduleDecision}
            maintenanceMetrics={maintenanceMetrics}
            planningSummary={schedulePlanningSummary}
            depot={depot}
            selectedHour={selectedHour}
            onSelectHour={setSelectedHour}
            schedule={currentSchedule}
            scheduleVersions={scheduleVersions}
            scheduleWritePending={scheduleWritePending}
            canPersistSchedule={Boolean(firebaseUser && trustedDepotWriter)}
            canCreateSchedule={canCreateSchedule}
            schedulePersistenceSource={localScheduleSnapshot ? 'LOCAL_DEMO' : firebaseUser ? 'FIRESTORE' : 'NONE'}
            savedScheduleIsCurrent={savedLocalScheduleIsCurrent}
            scheduleWriteError={scheduleWriteError}
            onCreateSchedule={() => void handleCreateSimulatedSchedule()}
            onScheduleAction={(action, details) => void handleScheduleLifecycleAction(action, details)}
            onExecuteNextPeriod={handleExecuteNextPeriod}
            onSimulateScenario={(scenario) => void handleSimulateScenario(scenario)}
            isSimulating={isSimulating}
            onOpenReports={() => setActiveTab('reports')}
            decisionSource={currentMappoInference ? 'MAPPO' : 'RULE-BASED'}
          />
        )}

        {activeTab === 'fleetAllocation' && (
          <FleetAllocationPage
            fleet={fleet}
            demandCycles={demandCycles}
            decision={activeDecision}
            planningResult={planningResult}
            maintenanceMetrics={maintenanceMetrics}
            depot={depot}
            selectedHour={selectedHour}
            canUpdateFleet={Boolean(firebaseUser && trustedDepotWriter)}
            onUpdateTrainState={handleUpdateTrainState}
            onOpenChatbotWithQuery={handleOpenChatbotWithQuery}
            onOpenDocumentScanner={() => setIsScannerOpen(true)}
            onOpenSchedulePlanning={() => setActiveTab('schedulePlanning')}
            maintenanceHistory={maintenanceHistory}
            onImportMaintenanceHistory={handleImportMaintenanceHistory}
            firebaseSignedIn={Boolean(firebaseUser)}
            canPersistSyntheticDemoToFirestore={Boolean(firebaseUser && trustedDepotWriter)}
            onApplySyntheticDemoImport={handleApplySyntheticDemoImport}
            mappoInference={currentMappoInference?.result ?? null}
            mappoInferencePending={mappoInferencePending}
            mappoInferenceError={mappoInferenceError}
            onRunMappoInference={() => void handleRunMappoInference()}
            onUseMappoInSchedule={handleUseMappoInSchedule}
          />
        )}

        {activeTab === 'routeAnalysis' && <RouteAnalysisPage />}

        {activeTab === 'depotManagement' && <DepotManagementWorkspace
          depot={depot}
          fleet={fleet}
          decision={activeDecision}
          planningSummary={planningSummary}
          maintenanceMetrics={maintenanceMetrics}
          eligibilityResults={planningResult.plan.eligibilityResults ?? []}
          canUpdateFleet={Boolean(firebaseUser && trustedDepotWriter)}
          maintenanceHistory={maintenanceHistory}
          onOpenDocumentScanner={() => setIsScannerOpen(true)}
          onOpenSchedulePlanning={() => setActiveTab('schedulePlanning')}
          onOpenReports={() => setActiveTab('reports')}
        />}

        {activeTab === 'modelEvaluation' && (
          <ScientificBenchmarks />
        )}

        {/* TAB 4: ADMINISTRATIVE REPORTS & PDF EXPORT */}
        {activeTab === 'reports' && (
          <ReportsView
            depot={depot}
            fleet={fleet}
            decision={activeDecision}
            currentCycle={activeCycle}
            maintenanceMetrics={maintenanceMetrics}
            planningSummary={planningSummary}
            currentUser={currentUser}
            canPersistAudit={Boolean(firebaseUser && trustedDepotWriter)}
            schedule={currentSchedule}
            scheduleVersions={scheduleVersions}
            onOpenRouteAnalysis={() => setActiveTab('routeAnalysis')}
            onOpenModelEvaluation={() => setActiveTab('modelEvaluation')}
          />
        )}

        {/* Keep this local import session mounted while users visit other tabs. */}
        <div className={activeTab === 'demandForecast' ? '' : 'hidden'}>
          <HistoricalDemandDataPage
            isActive={activeTab === 'demandForecast'}
            demandCycles={demandCycles}
            selectedHour={selectedHour}
            onSelectHour={setSelectedHour}
            onOpenFleetAllocation={() => setActiveTab('fleetAllocation')}
          />
        </div>
      </main>

      {/* Document CSV Preview Modal */}
      <DocumentScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        currentFleet={fleet}
        onUnsavedReviewsChange={setHasUnsavedPdfReviews}
        firebaseAuthReady={firebaseAuthInitialized}
        firebaseReviewerUid={firebaseUser?.uid ?? null}
        onApplyMaintenanceBatch={handleApplyMaintenanceBatch}
        canApplyMaintenance={Boolean(firebaseAuthInitialized && (!firebaseUser || trustedDepotWriter))}
        maintenancePersistenceMode={firebaseUser ? 'FIRESTORE' : 'LOCAL_DEMO'}
      />

      {/* AI Operational Confirmation Chatbot */}
      <OperationalChatbot
        isOpen={isChatbotOpen}
        onClose={() => setIsChatbotOpen(false)}
        onOpen={() => setIsChatbotOpen(true)}
        initialQuery={chatbotInitialQuery}
        onClearInitialQuery={() => setChatbotInitialQuery(null)}
      />

      <footer className="border-t border-slate-200 bg-white py-4 text-xs text-slate-500">
        <div className="mx-auto flex max-w-[1720px] flex-col items-center justify-between gap-2 px-4 sm:flex-row sm:px-6 xl:px-10">
          <div>
            AI-Driven Train Induction Planning & Scheduling &bull; Final-Year Major Project
          </div>
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1 text-emerald-700 font-mono font-medium">
              <ShieldCheck className="h-3.5 w-3.5" /> Depot writes require trusted role claims
            </span>
          </div>
        </div>
      </footer>
      </div>
      </div>
    </div>
  );
}
