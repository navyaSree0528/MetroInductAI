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
} from 'lucide-react';
import {
  UserProfile,
  TrainSet,
  DepotConfig,
  HourlyDemandCycle,
  InductionDecisionPlan,
  DemandForecastScenario,
  InductionScheduleRecord,
  InductionScheduleVersion,
  ScheduleLifecycleAction,
} from './types';
import {
  DEFAULT_DEPOT,
  INITIAL_DEMO_FLEET,
  generate24HourCycles,
  executeInductionPlanning,
} from './services/aiInductionEngine';
import {
  seedInitialDepotData,
  subscribeToFleet,
  createSimulatedSchedule,
  transitionSimulatedSchedule,
  subscribeToLatestSimulatedSchedule,
  subscribeToScheduleVersions,
  recordAuditLog,
  updateTrainState,
} from './services/dataService';
import { LoginPage } from './components/LoginPage';
import { OnboardingWizard } from './components/OnboardingWizard';
import { DemandChart } from './components/DemandChart';
import { InductionOutputView } from './components/InductionOutputView';
import { DocumentScannerModal } from './components/DocumentScannerModal';
import { PerformanceMetrics } from './components/PerformanceMetrics';
import { HighMileageModule } from './components/HighMileageModule';
import { TicketBookingRushModule } from './components/TicketBookingRushModule';
import { computeTicketRushTelemetry } from './services/ticketService';
import { addOperatingDays, DEMO_OPERATING_DATE } from './services/operatingPeriod';
import { OperationalChatbot } from './components/OperationalChatbot';
import { ReportsView } from './components/ReportsView';
import { HistoricalDemandDataPage } from './components/HistoricalDemandDataPage';
import ScientificBenchmarks from './components/ScientificBenchmarks';
import { getFleetDataStatus, getFleetDataStatusLabel, getFleetDataStatusNotice } from './services/fleetDataStatus';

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
  const [operatingDate, setOperatingDate] = useState<string>(DEMO_OPERATING_DATE);
  const [selectedHour, setSelectedHour] = useState<number>(8); // Default 08:00 AM Morning Peak
  const [demandScenario, setDemandScenario] = useState<DemandForecastScenario>('BASELINE');
  const [activeTab, setActiveTab] = useState<'overview' | 'rush' | 'fleet' | 'reports' | 'ablation' | 'demandData'>('overview');

  // Interactive Modals and Drawers
  const [isScannerOpen, setIsScannerOpen] = useState<boolean>(false);
  const [hasUnsavedPdfReviews, setHasUnsavedPdfReviews] = useState(false);
  const [isChatbotOpen, setIsChatbotOpen] = useState<boolean>(false);
  const [chatbotInitialQuery, setChatbotInitialQuery] = useState<string | null>(null);
  const [ticketSurgeBonus, setTicketSurgeBonus] = useState<number>(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const [notification, setNotification] = useState<string | null>(null);
  const [currentSchedule, setCurrentSchedule] = useState<InductionScheduleRecord | null>(null);
  const [scheduleVersions, setScheduleVersions] = useState<InductionScheduleVersion[]>([]);
  const [scheduleWritePending, setScheduleWritePending] = useState(false);
  const [scheduleWriteError, setScheduleWriteError] = useState<string | null>(null);
  const fleetDataStatus = getFleetDataStatus(fleet);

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

  // Computed Demand Cycles & Active Decision
  const demandCycles: HourlyDemandCycle[] = generate24HourCycles(fleet, depot, { operatingDate, scenario: demandScenario });
  const activeCycle = demandCycles[selectedHour] || demandCycles[8];
  const activeDecision: InductionDecisionPlan = executeInductionPlanning(fleet, selectedHour, depot, { demandCycles, operatingDate });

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
    if (!firebaseAuthInitialized || !firebaseUser) {
      setFleet(INITIAL_DEMO_FLEET);
      return;
    }
    let active = true;
    const uid = firebaseUser.uid;
    if (trustedDepotWriter) void seedInitialDepotData(depot.id, uid);
    const unsubscribe = subscribeToFleet(depot.id, uid, (updatedFleet) => {
      if (active && auth.currentUser?.uid === uid) setFleet(updatedFleet);
    }, () => {
      if (active && auth.currentUser?.uid === uid) setScheduleWriteError('Fleet data could not be loaded. Showing local synthetic fleet data.');
    });
    return () => { active = false; unsubscribe(); };
  }, [depot.id, firebaseAuthInitialized, firebaseUser?.uid, trustedDepotWriter]);

  useEffect(() => {
    setCurrentSchedule(null);
    if (!firebaseAuthInitialized || !firebaseUser) return;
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
    setScheduleVersions([]);
    if (!firebaseAuthInitialized || !firebaseUser || !currentSchedule) return;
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
    if (!firebaseAuthInitialized || !firebaseUser || !trustedDepotWriter) {
      setScheduleWriteError('A Firebase-authenticated user with a trusted depot write claim is required. Demo profiles cannot save schedules.');
      return;
    }
    setScheduleWritePending(true);
    setScheduleWriteError(null);
    try {
      const result = await createSimulatedSchedule(depot.id, activeDecision, {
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
      <div className="min-h-screen bg-slate-50 text-slate-800 flex flex-col font-sans">
      {/* Toast Notification */}
      {notification && (
        <div className="fixed top-20 right-6 z-50 bg-white/95 border border-sky-300 text-sky-900 px-4 py-2.5 rounded-xl shadow-xl text-xs font-semibold flex items-center gap-2 backdrop-blur-md animate-bounce">
          <Sparkles className="h-4 w-4 text-sky-500" />
          <span>{notification}</span>
        </div>
      )}

      {/* Top Application Header */}
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur-md shadow-sm">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 xl:px-8">
          <div className="flex items-center justify-between min-h-[80px] gap-3 py-2">
            {/* Left: Brand Identity */}
            <div className="flex min-w-0 shrink-0 items-center gap-3">
              <div className="h-10 w-10 rounded-xl bg-slate-900 flex items-center justify-center shadow-sm">
                <Train className="h-5 w-5 text-white" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                    <span className="font-bold tracking-tight text-lg sm:text-xl text-slate-900">
                    MetroInduct<span className="text-sky-600">AI</span>
                  </span>
                  <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-sky-50 text-sky-800 border border-sky-200">
                    {depot.code}
                  </span>
                </div>
                <p className="max-w-40 truncate text-xs text-slate-500 hidden sm:block" title={depot.name}>
                  {depot.name}
                </p>
              </div>
            </div>

            {/* Middle: Desktop Navigation */}
            <nav aria-label="Main navigation" className="hidden xl:flex min-w-0 items-center justify-center gap-1">
              <button
                onClick={() => setActiveTab('overview')}
                aria-current={activeTab === 'overview' ? 'page' : undefined}
                  className={`inline-flex items-center gap-2 whitespace-nowrap px-3 py-2.5 text-sm font-semibold border-b-2 transition ${
                  activeTab === 'overview'
                    ? 'border-blue-600 text-blue-700'
                    : 'border-transparent text-slate-600 hover:text-slate-950'
                }`}
              >
                <LayoutDashboard className="h-3.5 w-3.5" /> Dashboard
              </button>
              <button
                onClick={() => setActiveTab('fleet')}
                aria-current={activeTab === 'fleet' ? 'page' : undefined}
                  className={`inline-flex items-center gap-2 whitespace-nowrap px-3 py-2.5 text-sm font-semibold border-b-2 transition ${
                  activeTab === 'fleet'
                    ? 'border-blue-600 text-blue-700'
                    : 'border-transparent text-slate-600 hover:text-slate-950'
                }`}
              >
                <TrainFront className="h-3.5 w-3.5" /> Fleet <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px]">{fleet.length}</span>
              </button>
              <button
                onClick={() => setActiveTab('ablation')}
                aria-current={activeTab === 'ablation' ? 'page' : undefined}
                  className={`inline-flex items-center gap-2 whitespace-nowrap px-3 py-2.5 text-sm font-semibold border-b-2 transition ${
                  activeTab === 'ablation'
                    ? 'border-blue-600 text-blue-700'
                    : 'border-transparent text-slate-600 hover:text-slate-950'
                }`}
              >
                <FlaskConical className="h-3.5 w-3.5" /> Benchmarks
              </button>
              <button
                onClick={() => setActiveTab('reports')}
                aria-current={activeTab === 'reports' ? 'page' : undefined}
                  className={`inline-flex items-center gap-2 whitespace-nowrap px-3 py-2.5 text-sm font-semibold border-b-2 transition ${
                  activeTab === 'reports'
                    ? 'border-blue-600 text-blue-700'
                    : 'border-transparent text-slate-600 hover:text-slate-950'
                }`}
              >
                <FileBarChart className="h-3.5 w-3.5" /> Reports
              </button>
              <button
                onClick={() => setActiveTab('demandData')}
                aria-current={activeTab === 'demandData' ? 'page' : undefined}
                  className={`inline-flex items-center gap-2 whitespace-nowrap px-3 py-2.5 text-sm font-semibold border-b-2 transition ${
                  activeTab === 'demandData'
                    ? 'border-blue-600 text-blue-700'
                    : 'border-transparent text-slate-600 hover:text-slate-950'
                }`}
              >
                <Database className="h-3.5 w-3.5" /> Demand data
              </button>
            </nav>

            {/* Right: Operational Actions & User Profile */}
            <div className="flex shrink-0 items-center gap-1.5">
              {/* PDF Quick Export Button */}
              <button
                onClick={() => setActiveTab('reports')}
                className="hidden xl:flex items-center gap-1.5 whitespace-nowrap px-2.5 py-2 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
                title="Export Induction & Fleet PDF Report"
              >
                <FileText className="h-3.5 w-3.5 text-sky-600" />
                <span className="hidden 2xl:inline">Export PDF</span>
              </button>
              {/* OCR Scanner Trigger */}
              <button
                onClick={() => setIsScannerOpen(true)}
                className="hidden xl:flex items-center gap-1.5 whitespace-nowrap px-2.5 py-2 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
              >
                <Scan className="h-3.5 w-3.5 text-sky-600" />
                <span className="hidden 2xl:inline">OCR Ingest Report</span>
              </button>

              {/* Local MetroInductAI Agent Trigger */}
              <button
                onClick={() => setIsChatbotOpen(true)}
                className="hidden xl:flex items-center gap-1.5 whitespace-nowrap px-2.5 py-2 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                title="Ask the local MetroInductAI agent"
              >
                <Bot className="h-3.5 w-3.5 text-purple-600" />
                <span className="hidden 2xl:inline">AI Agent</span>
              </button>

              {/* User Dropdown / Logout */}
              <div className="flex items-center gap-2 pl-2 border-l border-slate-200">
                <div className="text-right hidden lg:block">
                  <span className="text-xs font-bold text-slate-800 block leading-tight">
                    {currentUser.displayName}
                  </span>
                  <span className="text-[10px] text-amber-700 font-medium">
                    {firebaseUser ? (trustedDepotWriter ? 'FIREBASE · WRITE CLAIM' : 'FIREBASE · READ ONLY') : 'LOCAL DEMO · NOT SIGNED IN'}
                  </span>
                </div>
                <button
                  onClick={handleLogout}
                  title="Logout"
                  className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>

              {/* Mobile menu button */}
              <button
                onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                className="p-2 xl:hidden text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-100"
              >
                {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
              </button>
            </div>
          </div>
        </div>

        {/* Mobile Navigation Dropdown */}
        {mobileMenuOpen && (
          <div className="xl:hidden border-b border-sky-100 bg-white px-4 py-3 space-y-1">
            <button
              onClick={() => {
                setActiveTab('overview');
                setMobileMenuOpen(false);
              }}
              aria-current={activeTab === 'overview' ? 'page' : undefined}
              className={`w-full text-left px-3 py-2 rounded-lg text-xs font-semibold ${activeTab === 'overview' ? 'bg-blue-50 text-blue-900' : 'text-slate-700 hover:bg-slate-50'}`}
            >
              <LayoutDashboard className="mr-2 inline h-4 w-4" /> Dashboard
            </button>
            <button
              onClick={() => {
                setActiveTab('fleet');
                setMobileMenuOpen(false);
              }}
              aria-current={activeTab === 'fleet' ? 'page' : undefined}
              className={`w-full text-left px-3 py-2 rounded-lg text-xs font-semibold ${activeTab === 'fleet' ? 'bg-blue-50 text-blue-900' : 'text-slate-700 hover:bg-slate-50'}`}
            >
              <TrainFront className="mr-2 inline h-4 w-4" /> Fleet ({fleet.length})
            </button>
            <button
              onClick={() => {
                setActiveTab('ablation');
                setMobileMenuOpen(false);
              }}
              aria-current={activeTab === 'ablation' ? 'page' : undefined}
              className={`w-full text-left px-3 py-2 rounded-lg text-xs font-semibold ${activeTab === 'ablation' ? 'bg-blue-50 text-blue-900' : 'text-slate-700 hover:bg-slate-50'}`}
            >
              <FlaskConical className="mr-2 inline h-4 w-4" /> Benchmarks
            </button>
            <button
              onClick={() => {
                setActiveTab('reports');
                setMobileMenuOpen(false);
              }}
              aria-current={activeTab === 'reports' ? 'page' : undefined}
              className={`w-full text-left px-3 py-2 rounded-lg text-xs font-semibold ${activeTab === 'reports' ? 'bg-blue-50 text-blue-900' : 'text-slate-700 hover:bg-slate-50'}`}
            >
              <FileBarChart className="mr-2 inline h-4 w-4" /> Reports
            </button>
            <button
              onClick={() => {
                setActiveTab('demandData');
                setMobileMenuOpen(false);
              }}
              aria-current={activeTab === 'demandData' ? 'page' : undefined}
              className={`w-full text-left px-3 py-2 rounded-lg text-xs font-semibold ${activeTab === 'demandData' ? 'bg-blue-50 text-blue-900' : 'text-slate-700 hover:bg-slate-50'}`}
            >
              <Database className="mr-2 inline h-4 w-4" /> Demand data
            </button>
          </div>
        )}
      </header>

      {/* Main Container */}
      <main className="flex-1 max-w-[1720px] w-full mx-auto px-5 sm:px-8 xl:px-10 py-7 sm:py-9 space-y-7">
        <div className={`rounded-xl border px-4 py-3 text-xs ${fleetDataStatus === 'VERIFIED' ? 'border-sky-200 bg-sky-50 text-sky-900' : 'border-amber-300 bg-amber-50 text-amber-950'}`} role="status">
          <strong>Fleet data: {getFleetDataStatusLabel(fleetDataStatus)}.</strong>{' '}
          {getFleetDataStatusNotice(fleetDataStatus)}
        </div>
        {/* TAB 1: OVERVIEW & INDUCTION OUTPUT */}
        {activeTab === 'overview' && (
          <div className="space-y-6">
            {/* Real-time Operational Performance Metrics */}
            <PerformanceMetrics
              fleet={fleet}
              demandCycles={demandCycles}
              decision={activeDecision}
              depot={depot}
              selectedHour={selectedHour}
            />

            {/* 50,000 km Maintenance Interval Radar & Prioritized Needs-Service List */}
            <HighMileageModule
              fleet={fleet}
              depot={depot}
              canUpdateFleet={Boolean(firebaseUser && trustedDepotWriter)}
              onUpdateTrainState={handleUpdateTrainState}
              onOpenChatbotWithQuery={handleOpenChatbotWithQuery}
            />

            {/* 24-Hour Passenger Demand vs. Train Induction Recharts Visualization */}
            <DemandChart
              data={demandCycles}
              selectedHour={selectedHour}
              onSelectHour={(hour) => setSelectedHour(hour)}
            />

            {/* AI Decision Output Component */}
            <InductionOutputView
              decision={activeDecision}
              currentCycle={activeCycle}
              fleet={fleet}
              schedule={currentSchedule}
              scheduleVersions={scheduleVersions}
              scheduleWritePending={scheduleWritePending}
              canPersistSchedule={Boolean(firebaseUser && trustedDepotWriter)}
              scheduleWriteError={scheduleWriteError}
              onCreateSchedule={() => void handleCreateSimulatedSchedule()}
              onScheduleAction={(action, details) => void handleScheduleLifecycleAction(action, details)}
              onExecuteNextPeriod={handleExecuteNextPeriod}
              onSimulateScenario={(scenario) => void handleSimulateScenario(scenario)}
              isSimulating={isSimulating}
              onOpenReports={() => setActiveTab('reports')}
            />
          </div>
        )}

        {/* TAB 2: FLEET TELEMETRY & MANAGEMENT in Pastel Style */}
        {activeTab === 'fleet' && (
          <div className="rounded-2xl bg-white/95 border border-sky-100 p-6 shadow-sm shadow-sky-100/50 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <Train className="h-5 w-5 text-sky-600" />
                  Depot Fleet Telemetry & Physical Status
                </h2>
              </div>
              <button
                onClick={() => setIsScannerOpen(true)}
                className="flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold bg-sky-500 hover:bg-sky-400 text-white shadow-md shadow-sky-200 transition self-start sm:self-auto"
              >
                <Scan className="h-4 w-4" />
                <span>Upload Maintenance Scan</span>
              </button>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-sky-50/70 text-slate-700 font-semibold uppercase tracking-wider border-b border-sky-100">
                  <tr>
                    <th className="py-3 px-4">Train ID</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">Track</th>
                    <th className="py-3 px-4">Accumulated Mileage</th>
                    <th className="py-3 px-4">Maintenance</th>
                    <th className="py-3 px-4">Cleaning</th>
                    <th className="py-3 px-4">Readiness</th>
                    <th className="py-3 px-4">Current Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {fleet.map((t) => (
                    <tr key={t.id} className="hover:bg-sky-50/30 transition font-mono">
                      <td className="py-3 px-4 font-bold text-slate-900">{t.trainId}</td>
                      <td className="py-3 px-4 text-slate-600 font-sans">{t.trainType}</td>
                      <td className="py-3 px-4 text-slate-600">Track #{t.trackNumber}</td>
                      <td className="py-3 px-4 text-slate-700">
                        {t.mileage.toLocaleString()} km
                        {t.mileage >= 48000 && (
                          <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 font-sans border border-rose-200 font-bold">
                            Threshold Near
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-sans">
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                            t.maintenanceStatus === 'OK'
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-rose-50 text-rose-800 border border-rose-200'
                          }`}
                        >
                          {t.maintenanceStatus}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-sans">
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                            t.cleaningStatus === 'CLEAN'
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {t.cleaningStatus}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-sans">
                        {t.operationalReadiness ? (
                          <span className="text-emerald-700 font-bold flex items-center gap-1">
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Ready
                          </span>
                        ) : (
                          <span className="text-rose-700 font-bold flex items-center gap-1">
                            <AlertTriangle className="h-3.5 w-3.5 text-rose-500" /> Not Ready
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-sans">
                        <span
                          className={`px-2.5 py-1 rounded text-xs font-bold ${
                            t.currentStatus === 'DEPLOYED'
                              ? 'bg-emerald-100 text-emerald-900 border border-emerald-200'
                              : t.currentStatus === 'STANDBY'
                              ? 'bg-amber-100 text-amber-900 border border-amber-200'
                              : 'bg-rose-100 text-rose-900 border border-rose-200'
                          }`}
                        >
                          {t.currentStatus}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'ablation' && <ScientificBenchmarks />}

        {/* TAB 4: ADMINISTRATIVE REPORTS & PDF EXPORT */}
        {activeTab === 'reports' && (
          <ReportsView
            depot={depot}
            fleet={fleet}
            decision={activeDecision}
            currentCycle={activeCycle}
            currentUser={currentUser}
            canPersistAudit={Boolean(firebaseUser && trustedDepotWriter)}
          />
        )}

        {/* Keep this local import session mounted while users visit other tabs. */}
        <div className={activeTab === 'demandData' ? '' : 'hidden'}>
          <HistoricalDemandDataPage />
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
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 xl:px-8 flex flex-col sm:flex-row items-center justify-between gap-2">
          <div>
            AI-Driven Train Induction Planning & Scheduling &bull; Final-Year Major Project
          </div>
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1 text-emerald-700 font-mono font-medium">
              <ShieldCheck className="h-3.5 w-3.5" /> Depot writes require trusted role claims
            </span>
            <span className="text-slate-500">Synthetic baseline • rule-based allocation</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
