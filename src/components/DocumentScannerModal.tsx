import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, FileText, RotateCcw, Scan, X, XCircle } from 'lucide-react';
import { auth } from '../firebase';
import type { TrainSet } from '../types';
import {
  parseFleetDocumentCsv,
  type FleetDocumentParseResult,
} from '../services/fleetDocumentParser';
import { compareFleetDocumentToCurrentFleet } from '../services/fleetDocumentReview';
import { extractFleetPdfText, type FleetPdfTextExtractionResult } from '../services/fleetPdfTextExtractor';
import {
  extractFleetPdfMaintenanceFindings,
  type FleetPdfMaintenanceFinding,
} from '../services/fleetPdfMaintenanceFindings';
import {
  applyPdfMaintenanceFindingReview,
  getPdfMaintenanceFindingReview,
  type PdfMaintenanceFindingReview,
  type PdfMaintenanceReviewAction,
} from '../services/fleetPdfMaintenanceReview';
import {
  getPdfMaintenanceFindingLocalKey,
  hashPdfDocument,
  loadSavedPdfMaintenanceReviews,
  savePdfMaintenanceReview,
  toPdfMaintenanceFindingReview,
} from '../services/fleetPdfMaintenanceReviewPersistence';
import { classifyFleetDocumentUpload } from '../services/fleetDocumentUploadType';

interface DocumentScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentFleet: TrainSet[];
  onUnsavedReviewsChange?: (hasUnsaved: boolean) => void;
  firebaseAuthReady: boolean;
  firebaseReviewerUid: string | null;
}

type DemoSample = { name: string; text: string; findings: Array<{ trainId: string; field: string; value: string }> };

const DEMO_SAMPLES: Record<'daily_maint' | 'post_service', DemoSample> = {
  daily_maint: {
    name: 'Daily_Depot_Maintenance_Shift_Report_DEMO.pdf',
    text: 'DEMO SAMPLE — fabricated illustration, not an uploaded or verified document.\nTrain ID: T-102\nOdometer / Mileage: 48,250 km\nMaintenance Condition: DUE\nCleaning: CLEAN\nOperational Readiness: false',
    findings: [
      { trainId: 'T-102', field: 'mileage', value: '48,250 (illustrative)' },
      { trainId: 'T-102', field: 'maintenanceStatus', value: 'DUE (illustrative)' },
      { trainId: 'T-102', field: 'operationalReadiness', value: 'false (illustrative)' },
    ],
  },
  post_service: {
    name: 'Bogie_Overhaul_Clearance_DEMO.pdf',
    text: 'DEMO SAMPLE — fabricated illustration, not an uploaded or verified document.\nTrain Set: T-110\nMaintenance Sign-Off: OK\nCleaning: CLEAN\nReadiness: true',
    findings: [
      { trainId: 'T-110', field: 'maintenanceStatus', value: 'OK (illustrative)' },
      { trainId: 'T-110', field: 'cleaningStatus', value: 'CLEAN (illustrative)' },
      { trainId: 'T-110', field: 'operationalReadiness', value: 'true (illustrative)' },
    ],
  },
};

const CSV_EXAMPLE = `trainId,mileage,maintenanceStatus,cleaningStatus,operationalReadiness\nT-101,125000,OK,CLEAN,true\nT-102,138500,IN_PROGRESS,DIRTY,false`;

export const DocumentScannerModal: React.FC<DocumentScannerModalProps> = ({ isOpen, onClose, currentFleet, onUnsavedReviewsChange, firebaseAuthReady, firebaseReviewerUid }) => {
  const [parseResult, setParseResult] = useState<FleetDocumentParseResult | null>(null);
  const [selectedFileName, setSelectedFileName] = useState('');
  const [readError, setReadError] = useState('');
  const [isReading, setIsReading] = useState(false);
  const [isExtractingPdf, setIsExtractingPdf] = useState(false);
  const [pdfResult, setPdfResult] = useState<FleetPdfTextExtractionResult | null>(null);
  const [pdfProgress, setPdfProgress] = useState<{ currentPage: number; totalPages: number | null } | null>(null);
  const [pdfCancelled, setPdfCancelled] = useState(false);
  const [pdfFindingReviews, setPdfFindingReviews] = useState<Record<string, PdfMaintenanceFindingReview>>({});
  const [pdfCorrectionDrafts, setPdfCorrectionDrafts] = useState<Record<string, string>>({});
  const [pdfDocumentHash, setPdfDocumentHash] = useState<string | null>(null);
  const [pdfReviewPersistenceError, setPdfReviewPersistenceError] = useState<string | null>(null);
  const [pdfReviewPersistenceLoading, setPdfReviewPersistenceLoading] = useState(false);
  const [pdfReviewSaveStates, setPdfReviewSaveStates] = useState<Record<string, 'SAVING' | 'SAVED' | 'ERROR' | 'LOCAL'>>({});
  const [pdfReviewSaveErrors, setPdfReviewSaveErrors] = useState<Record<string, string>>({});
  const [pdfReviewRetryActions, setPdfReviewRetryActions] = useState<Record<string, { action: PdfMaintenanceReviewAction; correctedValue?: string }>>({});
  const previousFirebaseReviewerUid = useRef(firebaseReviewerUid);
  const [demoSample, setDemoSample] = useState<DemoSample | null>(null);
  const pdfAbortController = useRef<AbortController | null>(null);
  const fleetReview = useMemo(
    () => parseResult ? compareFleetDocumentToCurrentFleet(parseResult, currentFleet) : null,
    [parseResult, currentFleet],
  );
  const pdfMaintenance = useMemo(
    () => pdfResult ? extractFleetPdfMaintenanceFindings(pdfResult) : null,
    [pdfResult],
  );

  useEffect(() => {
    if (!isOpen) {
      pdfAbortController.current?.abort();
      pdfAbortController.current = null;
      setIsExtractingPdf(false);
      setPdfProgress(null);
    }
  }, [isOpen]);

  useEffect(() => () => pdfAbortController.current?.abort(), []);

  useEffect(() => {
    if (!firebaseAuthReady) return;
    if (previousFirebaseReviewerUid.current === firebaseReviewerUid) return;
    previousFirebaseReviewerUid.current = firebaseReviewerUid;
    // Do not leave one Firebase user's saved decisions visible after sign-out/account change.
    setPdfResult(null);
    setPdfFindingReviews({});
    setPdfCorrectionDrafts({});
    setPdfDocumentHash(null);
    setSelectedFileName('');
    setPdfReviewSaveStates({});
    setPdfReviewSaveErrors({});
    setPdfReviewRetryActions({});
    setPdfReviewPersistenceError(firebaseReviewerUid
      ? 'Firebase account changed. Re-upload the PDF to load this account’s saved review records.'
      : 'Signed out of Firebase. Sign in and re-upload the PDF to access saved review records.');
    setPdfReviewPersistenceLoading(false);
  }, [firebaseAuthReady, firebaseReviewerUid]);

  useEffect(() => {
    onUnsavedReviewsChange?.(Object.values(pdfReviewSaveStates).some((state) => state === 'SAVING' || state === 'ERROR' || state === 'LOCAL'));
  }, [pdfReviewSaveStates, onUnsavedReviewsChange]);

  if (!isOpen) return null;

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const uploadedFile = input.files?.[0];
    input.value = '';
    if (!uploadedFile) return;

    if (Object.values(pdfReviewSaveStates).includes('SAVING')) {
      setReadError('A maintenance review save is still in progress. Wait for it to finish before switching documents.');
      return;
    }
    if (Object.values(pdfReviewSaveStates).includes('ERROR')
      && !window.confirm('Some PDF review changes are not saved. Switching documents will discard those local changes. Continue?')) return;

    setParseResult(null);
    setPdfResult(null);
    setPdfFindingReviews({});
    setPdfCorrectionDrafts({});
    setPdfDocumentHash(null);
    setPdfReviewPersistenceError(null);
    setPdfReviewPersistenceLoading(false);
    setPdfReviewSaveStates({});
    setPdfReviewSaveErrors({});
    setPdfReviewRetryActions({});
    setPdfProgress(null);
    setPdfCancelled(false);
    setDemoSample(null);
    setReadError('');
    setSelectedFileName(uploadedFile.name);

    setIsReading(true);
    try {
      const header = new Uint8Array(await uploadedFile.slice(0, 1024).arrayBuffer());
      const uploadType = classifyFleetDocumentUpload(uploadedFile.name, header);

      if (uploadType === 'UNSUPPORTED') {
        setReadError('This file type is not supported. Upload a CSV or PDF; image and Excel extraction are unavailable.');
        return;
      }

      if (uploadType === 'PDF') {
        if (uploadedFile.size === 0) {
          setReadError('The selected PDF file is empty.');
          return;
        }
        setIsReading(false);
        if (pdfAbortController.current) return;
        const controller = new AbortController();
        pdfAbortController.current = controller;
        setIsExtractingPdf(true);
        setPdfProgress({ currentPage: 0, totalPages: null });
        try {
          const result = await extractFleetPdfText(uploadedFile, {
            signal: controller.signal,
            onProgress: (currentPage, totalPages) => setPdfProgress({ currentPage, totalPages }),
          });
          if (!controller.signal.aborted) {
            setPdfResult(result);
            if (result.pages.length > 0) {
              setPdfReviewPersistenceLoading(true);
              try {
                const documentHash = await hashPdfDocument(uploadedFile);
                if (controller.signal.aborted) return;
                setPdfDocumentHash(documentHash);
                const reviewerUidAtLoad = firebaseAuthReady ? firebaseReviewerUid : null;
                const extractedFindings = extractFleetPdfMaintenanceFindings(result).findings;
                if (extractedFindings.length > 0 && reviewerUidAtLoad) {
                  const savedReviews = await loadSavedPdfMaintenanceReviews(documentHash, extractedFindings);
                  if (controller.signal.aborted || (auth.currentUser?.uid ?? null) !== reviewerUidAtLoad) return;
                  setPdfFindingReviews(savedReviews);
                  setPdfReviewSaveStates(Object.fromEntries(Object.keys(savedReviews).map((key) => [key, 'SAVED' as const])));
                  setPdfReviewPersistenceError(null);
                } else if (extractedFindings.length > 0) {
                  setPdfReviewPersistenceError('Local review only · sign in with Firebase to load or save persistent records.');
                }
              } catch (error) {
                if (!controller.signal.aborted) {
                  setPdfReviewPersistenceError(error instanceof Error ? error.message : 'Saved review records could not be loaded.');
                }
              } finally {
                setPdfReviewPersistenceLoading(false);
              }
            }
          }
        } catch {
          if (!controller.signal.aborted) {
            setReadError('The PDF could not be processed. Please try a readable, unencrypted PDF file.');
          }
        } finally {
          if (pdfAbortController.current === controller) pdfAbortController.current = null;
          setIsExtractingPdf(false);
          setPdfProgress(null);
        }
        return;
      }

      if (uploadedFile.size === 0) {
        setReadError('The selected CSV file is empty.');
        return;
      }
      const bytes = await uploadedFile.arrayBuffer();
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      setParseResult(parseFleetDocumentCsv(text, uploadedFile.name));
    } catch (error) {
      setReadError(error instanceof TypeError
        ? 'The CSV could not be read as valid UTF-8 text.'
        : 'The selected CSV could not be read. Please choose a readable CSV file.');
    } finally {
      setIsReading(false);
    }
  };

  const loadDemo = (sample: DemoSample) => {
    if (Object.values(pdfReviewSaveStates).includes('SAVING')) {
      setReadError('A maintenance review save is still in progress. Wait for it to finish before switching documents.');
      return;
    }
    if (Object.values(pdfReviewSaveStates).includes('ERROR')
      && !window.confirm('Some PDF review changes are not saved. Switching to a demo sample will discard those local changes. Continue?')) return;
    pdfAbortController.current?.abort();
    pdfAbortController.current = null;
    setIsExtractingPdf(false);
    setPdfResult(null);
    setPdfFindingReviews({});
    setPdfCorrectionDrafts({});
    setPdfDocumentHash(null);
    setPdfReviewPersistenceError(null);
    setPdfReviewPersistenceLoading(false);
    setPdfReviewSaveStates({});
    setPdfReviewSaveErrors({});
    setPdfReviewRetryActions({});
    setPdfProgress(null);
    setPdfCancelled(false);
    setParseResult(null);
    setReadError('');
    setSelectedFileName('');
    setDemoSample(sample);
  };

  const cancelPdfExtraction = () => {
    if (!pdfAbortController.current) return;
    setPdfCancelled(true);
    pdfAbortController.current.abort();
  };

  const pdfFindingReviewKey = (finding: FleetPdfMaintenanceFinding) => getPdfMaintenanceFindingLocalKey(finding);

  const recordPdfFindingReview = async (
    finding: FleetPdfMaintenanceFinding,
    action: PdfMaintenanceReviewAction,
    correctedValue?: string,
  ) => {
    const reviewerUidAtSave = firebaseReviewerUid;
    const key = pdfFindingReviewKey(finding);
    const nextReview = applyPdfMaintenanceFindingReview(finding, pdfFindingReviews[key], action, { correctedValue });
    setPdfFindingReviews((current) => ({ ...current, [key]: nextReview }));
    setPdfReviewRetryActions((current) => ({ ...current, [key]: { action, correctedValue } }));
    if (!firebaseAuthReady || !reviewerUidAtSave || auth.currentUser?.uid !== reviewerUidAtSave) {
      setPdfReviewSaveStates((current) => ({ ...current, [key]: 'LOCAL' }));
      setPdfReviewSaveErrors((current) => ({ ...current, [key]: '' }));
      setPdfReviewPersistenceError('Local review only · Firebase sign-in is required for persistence.');
      return;
    }
    setPdfReviewSaveStates((current) => ({ ...current, [key]: 'SAVING' }));
    setPdfReviewSaveErrors((current) => ({ ...current, [key]: '' }));
    try {
      const saved = await savePdfMaintenanceReview(pdfDocumentHash ?? '', finding, nextReview);
      if (!reviewerUidAtSave || auth.currentUser?.uid !== reviewerUidAtSave) return;
      setPdfFindingReviews((current) => ({ ...current, [key]: toPdfMaintenanceFindingReview(saved) }));
      setPdfReviewSaveStates((current) => ({ ...current, [key]: 'SAVED' }));
      setPdfReviewSaveErrors((current) => ({ ...current, [key]: '' }));
      setPdfReviewPersistenceError(null);
    } catch (error) {
      if ((auth.currentUser?.uid ?? null) !== reviewerUidAtSave) return;
      const message = error instanceof Error ? error.message : 'Review save was not confirmed. Your local change remains available to retry.';
      setPdfReviewSaveStates((current) => ({ ...current, [key]: 'ERROR' }));
      setPdfReviewSaveErrors((current) => ({ ...current, [key]: message }));
    }
  };

  const formatIssueLocation = (sourceRow: number | null, column: string | null) => {
    const parts = [sourceRow === null ? null : `row ${sourceRow}`, column ? `column ${column}` : null].filter(Boolean);
    return parts.join(', ') || 'file';
  };

  const formatSourceRows = (references: Array<{ fileName: string; sourceRow: number }>) =>
    `${references.length > 1 ? `Grouped from ${references.length} CSV rows` : 'Source'}: ${references.map((source) => `${source.fileName}, row ${source.sourceRow}`).join('; ')}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4 overflow-y-auto">
      <div className="relative w-full max-w-5xl rounded-2xl bg-white border border-slate-200 shadow-2xl p-4 sm:p-6 text-slate-800 max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between pb-4 border-b border-slate-100">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-sky-100 border border-sky-200 flex items-center justify-center text-sky-700">
              <Scan className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900">Maintenance Document Preview</h2>
              <p className="text-xs text-slate-500">CSV review · local PDF text extraction · no OCR</p>
            </div>
          </div>
          <button onClick={onClose} aria-label="Close document preview" className="p-2 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto py-5 space-y-5">
          <section className="p-4 rounded-xl bg-white border border-slate-200 shadow-sm">
            <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wider mb-2">Document preview</h3>
            <p className="text-xs text-slate-600 mb-3">CSV fleet comparison · local PDF text extraction · preview only</p>
            <label className="text-xs font-semibold text-slate-800 block mb-2" htmlFor="fleet-csv-upload">Upload a CSV or PDF file</label>
            <input id="fleet-csv-upload" type="file" accept=".csv,.pdf,text/csv,application/pdf" onChange={handleFileUpload} disabled={isReading || isExtractingPdf} className="text-xs text-slate-500 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-sky-600 file:text-white hover:file:bg-sky-500 cursor-pointer disabled:opacity-50" />
            <details className="mt-3 text-xs text-slate-600">
              <summary className="cursor-pointer font-semibold">Expected CSV columns and values</summary>
              <p className="mt-2">Required: <code>trainId</code>, plus at least one update column. Optional update columns: <code>mileage</code> (non-negative number), <code>maintenanceStatus</code> (OK, DUE, OVERDUE, IN_PROGRESS), <code>cleaningStatus</code> (CLEAN, DIRTY, IN_PROGRESS), and <code>operationalReadiness</code> (true or false). Leave an update cell blank to propose no change for that field.</p>
              <pre className="mt-2 p-2 rounded bg-white border border-slate-200 overflow-x-auto">{CSV_EXAMPLE}</pre>
            </details>
          </section>

          {isReading && <p role="status" className="text-sm text-sky-800">Reading and validating {selectedFileName}…</p>}
          {readError && <div role="alert" className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-800">{readError}</div>}

          {isExtractingPdf && (
            <section aria-label="PDF extraction progress" className="p-4 rounded-xl bg-sky-50 border border-sky-200">
              <div className="flex items-center justify-between gap-3">
                <p role="status" className="text-sm text-sky-900">{pdfProgress?.totalPages
                  ? `Extracting ${selectedFileName} · processing page ${pdfProgress.currentPage} of ${pdfProgress.totalPages}`
                  : `Opening ${selectedFileName} for local text extraction…`}</p>
                <button type="button" onClick={cancelPdfExtraction} className="shrink-0 px-3 py-1.5 rounded-lg bg-white border border-sky-300 text-xs font-semibold text-sky-900 hover:bg-sky-100">Cancel extraction</button>
              </div>
              {pdfProgress?.totalPages ? <>
                <progress className="w-full mt-3 accent-sky-600" max={pdfProgress.totalPages} value={Math.max(0, pdfProgress.currentPage - 1)} aria-label="PDF pages processed" />
                <p className="mt-1 text-xs text-sky-800">{Math.max(0, pdfProgress.currentPage - 1)} of {pdfProgress.totalPages} pages completed</p>
              </> : <p className="mt-2 text-xs text-sky-800">Waiting for the PDF engine to open the document. Progress will reflect extracted pages.</p>}
            </section>
          )}
          {pdfCancelled && !isExtractingPdf && <p role="status" className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-900">PDF extraction was cancelled. No successful extraction result was recorded.</p>}

          {pdfResult && (
            <section aria-label="PDF text extraction preview" className="space-y-3">
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-violet-950">PDF text extraction · {pdfResult.fileName}</h3>
                  <span className="px-2 py-1 rounded bg-white border border-violet-200 text-xs font-semibold text-violet-900">{pdfResult.status}</span>
                </div>
                <p className="mt-2 text-xs text-violet-900">Pages in document: {pdfResult.pageCount ?? 'unknown'} · Pages with extracted text: {pdfResult.pages.filter((page) => page.status === 'TEXT_EXTRACTED').length} · Pages with no extractable text: {pdfResult.pages.filter((page) => page.status === 'NO_TEXT_FOUND').length}</p>
                <p className="mt-1 text-xs font-semibold text-violet-950">Possible maintenance findings detected: {pdfMaintenance?.findings.filter((finding) => finding.field !== 'trainId').length ?? 0}</p>
                <p className="mt-2 text-xs text-slate-600">Local extraction · findings UNVERIFIED · scanned content not OCR'd</p>
              </div>

              {pdfResult.pages.length > 0 && <details className="rounded-xl border border-slate-200 bg-slate-50">
                <summary className="cursor-pointer p-3 text-xs font-semibold text-slate-700">View extracted text by page</summary>
                <div className="p-3 pt-0 space-y-2">
                  {pdfResult.pages.map((page) => (
                    <article key={`${page.fileName}-${page.pageNumber}`} className="p-3 rounded-xl bg-white border border-slate-200">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-xs font-bold text-slate-800">Page {page.pageNumber}</h4>
                        <span className={`text-xs font-semibold ${page.status === 'TEXT_EXTRACTED' ? 'text-emerald-800' : 'text-amber-800'}`}>{page.status === 'TEXT_EXTRACTED' ? 'Extractable text found' : 'No extractable text'}</span>
                      </div>
                      {page.status === 'TEXT_EXTRACTED'
                        ? <pre className="mt-2 p-2 rounded bg-slate-50 border border-slate-100 text-xs whitespace-pre-wrap break-words text-slate-700">{page.text}</pre>
                        : <p className="mt-2 text-xs text-amber-900">This page may contain scanned or image-only content. OCR is not supported.</p>}
                    </article>
                  ))}
                </div>
              </details>}

              {pdfMaintenance && pdfResult.pages.length > 0 && <section aria-label="PDF maintenance finding review" className="space-y-2">
                <div className="p-4 rounded-xl bg-blue-50/70 border border-blue-200">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-blue-950">Maintenance findings</h4>
                    <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-1 text-[10px] font-bold tracking-wide text-amber-900">SIMULATED REVIEW · UNVERIFIED</span>
                  </div>
                  {pdfReviewPersistenceLoading && <p role="status" className="mt-2 text-xs text-sky-900">Loading saved review records for this document…</p>}
                  {pdfReviewPersistenceError && <div role="alert" className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs text-amber-950">{pdfReviewPersistenceError} Local review edits remain available. Retry a review action after signing in or restoring Firestore access.</div>}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3 text-xs">
                    <div className="p-2 rounded bg-white border">Possible findings: <strong>{pdfMaintenance.findings.filter((finding) => finding.field !== 'trainId').length}</strong></div>
                    <div className="p-2 rounded bg-white border">Extracted: <strong>{pdfMaintenance.findings.filter((finding) => finding.field !== 'trainId' && finding.extractionStatus === 'EXTRACTED').length}</strong></div>
                    <div className="p-2 rounded bg-white border">Needs review: <strong>{pdfMaintenance.findings.filter((finding) => finding.field !== 'trainId' && finding.extractionStatus === 'NEEDS_REVIEW').length}</strong></div>
                    <div className="p-2 rounded bg-white border">Unrecognized excerpts: <strong>{pdfMaintenance.unrecognizedText.length}</strong></div>
                  </div>
                </div>

                {pdfMaintenance.findings.length > 0 ? <div className="space-y-2">
                  {pdfMaintenance.findings.map((finding, index) => {
                    const reviewKey = pdfFindingReviewKey(finding);
                    const review = getPdfMaintenanceFindingReview(finding, pdfFindingReviews[reviewKey]);
                    const saveState = pdfReviewSaveStates[reviewKey];
                    const correctionDraft = pdfCorrectionDrafts[reviewKey] ?? review.correctedValue ?? '';
                    return <article key={`${finding.pageNumber}-${finding.field}-${index}`} className="p-3 sm:p-4 rounded-xl bg-white border border-slate-200 shadow-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h5 className="text-xs font-bold text-slate-900">{finding.trainId ?? 'Train ID needs identification'} · {finding.field}</h5>
                        <span className={`px-2 py-1 rounded border text-xs font-semibold ${finding.extractionStatus === 'EXTRACTED' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
                          {finding.extractionStatus === 'EXTRACTED' ? 'Extracted · unverified' : 'Needs review · unverified'}
                        </span>
                      </div>
                      <p className="mt-2 text-xs text-slate-700"><strong>{finding.value}</strong> · {finding.fileName} · p.{finding.pageNumber} · {finding.verificationStatus}</p>
                      {finding.reviewReason && <p className="mt-1 text-xs text-amber-900">Review: {finding.reviewReason}</p>}
                      <blockquote className="mt-2 p-2 rounded bg-slate-50 border-l-2 border-sky-300 text-xs whitespace-pre-wrap break-words text-slate-700">{finding.sourceText}</blockquote>
                      <div className="mt-3 rounded-lg bg-indigo-50 border border-indigo-100 p-3">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-indigo-950"><span>Review: <strong>{review.reviewStatus}</strong></span><span>Persistence: <strong>{saveState === 'SAVED' ? 'SAVED' : saveState === 'SAVING' ? 'SAVING' : saveState === 'ERROR' ? 'UNSAVED · RETRY AVAILABLE' : saveState === 'LOCAL' ? 'LOCAL · UNSAVED' : 'UNSAVED'}</strong></span></div>
                        {saveState === 'SAVED' && <p className="mt-1 text-[11px] text-indigo-900">Saved {review.reviewedAt ?? 'confirmed'} · Firebase reviewer {review.reviewerId ?? 'unavailable'}</p>}
                        {saveState !== 'SAVED' && review.reviewedAt && <p className="mt-1 text-[11px] text-amber-900">Local action time · not saved</p>}
                        <p className="mt-1 text-xs text-indigo-900">Original: <strong>{review.originalExtractedValue}</strong>{review.correctedValue !== null && <> · Corrected: <strong>{review.correctedValue}</strong> (unverified)</>}</p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <button type="button" disabled={saveState === 'SAVING'} onClick={() => void recordPdfFindingReview(finding, 'ACCEPTED')} className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"><Check className="h-3.5 w-3.5" /> Accept</button>
                          <button type="button" disabled={saveState === 'SAVING'} onClick={() => void recordPdfFindingReview(finding, 'REJECTED')} className="inline-flex items-center gap-1 rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-50"><XCircle className="h-3.5 w-3.5" /> Reject</button>
                          <button type="button" disabled={saveState === 'SAVING'} onClick={() => void recordPdfFindingReview(finding, 'NEEDS_REVIEW')} className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-50 disabled:opacity-50"><RotateCcw className="h-3.5 w-3.5" /> Correction</button>
                        </div>
                        <label htmlFor={`pdf-finding-correction-${index}`} className="mt-3 block text-xs font-semibold text-slate-700">Corrected value (explicit input only)
                          <input id={`pdf-finding-correction-${index}`} type="text" value={correctionDraft} maxLength={500} onChange={(event) => setPdfCorrectionDrafts((current) => ({ ...current, [reviewKey]: event.target.value }))} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-normal" placeholder="Leave blank if no correction is proposed" />
                        </label>
                        <button type="button" onClick={() => void recordPdfFindingReview(finding, 'CORRECTED_PENDING_REVIEW', correctionDraft)} disabled={!correctionDraft.trim() || saveState === 'SAVING'} className="mt-2 rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-900 disabled:cursor-not-allowed disabled:opacity-50">Save corrected value for review</button>
                        {saveState === 'ERROR' && <div role="alert" className="mt-2 rounded border border-rose-200 bg-rose-50 p-2 text-xs text-rose-900">{pdfReviewSaveErrors[reviewKey] ?? 'Review was not saved.'} <button type="button" onClick={() => { const retry = pdfReviewRetryActions[reviewKey]; if (retry) void recordPdfFindingReview(finding, retry.action, retry.correctedValue); }} className="ml-1 font-bold underline">Retry save</button></div>}
                      </div>
                    </article>;
                  })}
                </div> : <p className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">No supported train or maintenance fields were extracted from the text pages.</p>}

                {pdfMaintenance.unrecognizedText.length > 0 && <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
                  <h5 className="text-xs font-bold uppercase text-amber-900">Unrecognized / unsupported excerpts ({pdfMaintenance.unrecognizedText.length})</h5>
                  <p className="mt-1 text-xs text-amber-900">These excerpts were not converted into findings because the text did not match a supported explicit pattern.</p>
                  <ul className="mt-2 space-y-2 text-xs text-amber-900">{pdfMaintenance.unrecognizedText.map((item, index) => <li key={`${item.pageNumber}-${index}`}><strong>{item.fileName}, page {item.pageNumber}</strong> · {item.reason}<blockquote className="mt-1 p-2 rounded bg-white border border-amber-100 whitespace-pre-wrap break-words">{item.sourceText}</blockquote></li>)}</ul>
                </div>}
                {pdfMaintenance.pagesWithoutMaintenanceFindings.length > 0 && <p className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">No supported maintenance fields were found on page{pdfMaintenance.pagesWithoutMaintenanceFindings.length === 1 ? '' : 's'} {pdfMaintenance.pagesWithoutMaintenanceFindings.join(', ')}. This is not a finding that those pages contain no relevant information.</p>}
              </section>}

              {pdfResult.warnings.length > 0 && <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
                <h4 className="text-xs font-bold uppercase text-amber-900">Warnings</h4>
                <ul className="mt-2 space-y-1 text-xs text-amber-900">{pdfResult.warnings.map((warning, index) => <li key={`${warning.code}-${index}`}>{warning.pageNumbers?.length ? `Pages ${warning.pageNumbers.join(', ')}: ` : warning.pageNumber ? `Page ${warning.pageNumber}: ` : ''}{warning.message}</li>)}</ul>
              </div>}
              {pdfResult.errors.length > 0 && <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200">
                <h4 className="text-xs font-bold uppercase text-rose-900">Extraction errors</h4>
                <ul className="mt-2 space-y-1 text-xs text-rose-900">{pdfResult.errors.map((error, index) => <li key={`${error.code}-${index}`}>{error.pageNumber ? `Page ${error.pageNumber}: ` : ''}{error.message}</li>)}</ul>
              </div>}
              {pdfResult.pages.length === 0 && pdfResult.errors.length === 0 && <p className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">No pages were returned by extraction; review the document and try again.</p>}
            </section>
          )}

          {parseResult && fleetReview && (
            <section aria-label="CSV parse results" className="space-y-3">
              <div className="p-3 rounded-xl bg-sky-50 border border-sky-200">
                <div className="text-xs font-bold text-sky-900">CSV PARSE PREVIEW · {parseResult.fileName}</div>
                <p className="text-xs text-sky-800 mt-1">Data rows read: {parseResult.dataRowsRead}. Compared with the current in-memory fleet. Valid duplicate rows are grouped by train ID; invalid count is CSV rows. Each valid train group is counted once as matched, unknown, or conflict (conflict takes precedence, including for unknown IDs). CSV contents are unverified user-provided information; matching a train ID does not authenticate the document.</p>
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 mt-3 text-xs">
                  <div className="p-2 rounded bg-white border">Matched groups: <strong>{fleetReview.summary.matchedRecords}</strong></div>
                  <div className="p-2 rounded bg-white border">With changes: <strong>{fleetReview.summary.recordsWithChanges}</strong></div>
                  <div className="p-2 rounded bg-white border">Unchanged: <strong>{fleetReview.summary.unchangedRecords}</strong></div>
                  <div className="p-2 rounded bg-white border">Unknown IDs: <strong>{fleetReview.summary.unknownTrainIds}</strong></div>
                  <div className="p-2 rounded bg-white border">Conflicts: <strong>{fleetReview.summary.conflicts}</strong></div>
                  <div className="p-2 rounded bg-white border">Invalid rows: <strong>{fleetReview.summary.invalidRows}</strong></div>
                </div>
              </div>

              <section className="rounded-xl border border-slate-200 overflow-hidden">
                  <h3 className="px-4 py-2 bg-slate-100 text-xs font-bold uppercase text-slate-700">Matched — changes detected ({fleetReview.changedRecords.length})</h3>
                  <div className="divide-y divide-slate-100">
                    {fleetReview.changedRecords.length === 0 ? <p className="p-3 text-xs text-slate-600">No matched records with changes.</p> : fleetReview.changedRecords.map((record) => (
                      <div key={`${record.sourceReferences[0].sourceRow}-${record.trainId}`} className="p-3">
                        <p className="text-xs font-semibold text-slate-800">{record.trainId} · {formatSourceRows(record.sourceReferences)}</p>
                        <table className="w-full mt-2 text-xs text-left">
                          <thead><tr className="text-slate-500"><th className="py-1 pr-2">Field</th><th className="py-1 pr-2">Current fleet value</th><th className="py-1">CSV proposed value</th></tr></thead>
                          <tbody>{record.fields.map((field) => (
                            <tr key={field.field} className="border-t border-slate-100"><td className="py-1 pr-2">{field.field}</td><td className="py-1 pr-2">{String(field.currentValue)}</td><td className="py-1">{String(field.proposedValue)} <span className="text-slate-500">(from row{field.proposals.length === 1 ? '' : 's'} {field.proposals.map((proposal) => `${proposal.sourceReference.sourceRow}: “${proposal.rawValue}”`).join('; ')})</span></td></tr>
                          ))}</tbody>
                        </table>
                      </div>
                    ))}
                  </div>
              </section>

              <section className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <h3 className="text-xs font-bold uppercase text-slate-800">Matched — no changes ({fleetReview.unchangedRecords.length})</h3>
                  {fleetReview.unchangedRecords.length === 0 ? <p className="mt-2 text-xs text-slate-600">No matched records with unchanged supplied values.</p> : <ul className="mt-2 space-y-2 text-xs text-slate-700">
                    {fleetReview.unchangedRecords.map((record) => (
                      <li key={`${record.sourceReferences[0].sourceRow}-${record.trainId}`}>
                        <strong>{record.trainId}</strong> · {formatSourceRows(record.sourceReferences)}: {record.fields.map((field) => `${field.field} = ${String(field.currentValue)}`).join('; ')}
                      </li>
                    ))}
                  </ul>}
              </section>

              <section className="p-3 rounded-xl bg-amber-50 border border-amber-200">
                  <h3 className="text-xs font-bold uppercase text-amber-900">Unknown train ID ({fleetReview.unknownRecords.length})</h3>
                  {fleetReview.unknownRecords.length === 0 ? <p className="mt-2 text-xs text-amber-900">No unknown train IDs.</p> : <ul className="mt-2 space-y-2 text-xs text-amber-900">
                    {fleetReview.unknownRecords.map((record) => (
                      <li key={`${record.sourceReferences[0].sourceRow}-${record.trainId}`}><strong>{record.trainId}</strong> is not present in the current in-memory fleet · {formatSourceRows(record.sourceReferences)}. Proposed fields: {record.proposedFields.map((field) => `${field.field} = ${String(field.proposedValue)} (from rows ${field.proposals.map((proposal) => `${proposal.sourceReference.sourceRow}: “${proposal.rawValue}”`).join('; ')})`).join('; ')}</li>
                    ))}
                  </ul>}
              </section>

              <section className="p-3 rounded-xl bg-orange-50 border border-orange-200">
                <h3 className="text-xs font-bold uppercase text-orange-900">Conflicts — no automatic resolution ({fleetReview.conflicts.length})</h3>
                {fleetReview.conflicts.length === 0 ? <p className="mt-2 text-xs text-orange-900">No conflicting duplicate proposals.</p> : <ul className="mt-2 space-y-3 text-xs text-orange-900">
                  {fleetReview.conflicts.map((record) => (
                    <li key={`${record.sourceReferences[0].sourceRow}-${record.trainId}`}>
                      <p><strong>{record.trainId}</strong> · {record.trainExists ? 'Train ID exists in current fleet' : 'Unknown train ID'} · {formatSourceRows(record.sourceReferences)}</p>
                      <ul className="ml-4 mt-1 list-disc space-y-1">{record.conflictingFields.map((conflict) => (
                        <li key={conflict.field}><strong>{conflict.field}</strong>: {conflict.proposals.map((proposal) => `${String(proposal.proposedValue)} from row${proposal.sourceReferences.length === 1 ? '' : 's'} ${proposal.sourceReferences.map((source, index) => `${source.sourceRow}${proposal.rawValues[index] === undefined ? '' : ` (raw “${proposal.rawValues[index]}”)`}`).join(', ')}`).join(' versus ')}</li>
                      ))}</ul>
                      <p className="mt-1 font-semibold">These proposals disagree. The system will not choose a value or compare this group as an unambiguous recommendation.</p>
                    </li>
                  ))}
                </ul>}
              </section>

              <section className="p-3 rounded-xl bg-rose-50 border border-rose-200">
                  <h3 className="text-xs font-bold uppercase text-rose-900">Invalid records ({fleetReview.invalidRecords.length})</h3>
                  {fleetReview.invalidRecords.length === 0 ? <p className="mt-2 text-xs text-rose-800">No invalid data rows.</p> : <ul className="mt-2 space-y-2 text-xs text-rose-800">
                    {fleetReview.invalidRecords.map((record) => (
                      <li key={record.sourceRow}>
                        {record.trainId ? <strong>{record.trainId}</strong> : 'Unidentified train'} · {parseResult.fileName}, row {record.sourceRow}: {record.errors.join(' ')}
                        {record.sourceReference && <details className="ml-4 mt-1"><summary className="cursor-pointer">View original row values</summary><dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1">{Object.entries(record.sourceReference.rawValues).map(([key, value]) => <React.Fragment key={key}><dt className="font-semibold">{key}</dt><dd className="break-all">{value || '(blank)'}</dd></React.Fragment>)}</dl></details>}
                      </li>
                    ))}
                  </ul>}
              </section>

              {parseResult.errors.some((item) => item.sourceRow === null || item.sourceRow === 1) && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
                  <h3 className="text-xs font-bold uppercase text-rose-900">File/header errors</h3>
                  <ul className="mt-2 space-y-1 text-xs text-rose-800">{parseResult.errors.filter((item) => item.sourceRow === null || item.sourceRow === 1).map((item, index) => <li key={`${item.code}-${index}`}>{formatIssueLocation(item.sourceRow, item.column)}: {item.message}</li>)}</ul>
                </div>
              )}

              {parseResult.warnings.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
                  <h3 className="text-xs font-bold uppercase text-amber-900">Review warnings ({parseResult.warnings.length})</h3>
                  <ul className="mt-2 space-y-1 text-xs text-amber-900">
                    {parseResult.warnings.map((item, index) => <li key={`${item.code}-${item.sourceRow}-${index}`}>{formatIssueLocation(item.sourceRow, item.column)}: {item.message}</li>)}
                  </ul>
                </div>
              )}

              {parseResult.records.length === 0 && parseResult.errors.length === 0 && (
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">No valid update rows were found to preview.</div>
              )}
            </section>
          )}

          <section className="p-4 rounded-xl bg-amber-50/70 border border-amber-200">
            <h3 className="text-xs font-semibold text-amber-900 uppercase tracking-wider block mb-2">Demonstration samples — not uploaded documents</h3>
            <p className="text-xs text-amber-900 mb-3">These hard-coded examples are illustrative only. They are not parsed from a file, verified records, or applied to the fleet.</p>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => loadDemo(DEMO_SAMPLES.daily_maint)} className="inline-flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium border bg-white text-slate-700 border-slate-200 hover:bg-slate-50"><FileText className="h-4 w-4" /> Daily maintenance demo</button>
              <button onClick={() => loadDemo(DEMO_SAMPLES.post_service)} className="inline-flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium border bg-white text-slate-700 border-slate-200 hover:bg-slate-50"><FileText className="h-4 w-4" /> Workshop clearance demo</button>
            </div>
            {demoSample && (
              <div className="mt-3 p-3 bg-white border border-amber-200 rounded-lg space-y-2">
                <p className="text-xs font-bold text-amber-900">DEMO SAMPLE ONLY · {demoSample.name}</p>
                <pre className="text-xs whitespace-pre-wrap font-mono text-slate-700">{demoSample.text}</pre>
                <ul className="text-xs text-slate-700 list-disc pl-5">{demoSample.findings.map((item) => <li key={`${item.trainId}-${item.field}`}>{item.trainId} · {item.field}: {item.value}</li>)}</ul>
              </div>
            )}
          </section>

          <div className="flex items-start gap-2 text-xs text-slate-600"><AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" /><p>PDF text is extracted locally only; scanned/image content is not OCR'd. Image and Excel extraction remain unsupported. No preview action creates findings, approves updates, changes train eligibility, or writes to any database.</p></div>
        </div>

        <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
          <span className="text-xs text-slate-500">Preview only · no fleet updates or Firestore writes</span>
          <button onClick={onClose} className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 bg-slate-100 rounded-lg hover:bg-slate-200">Close</button>
        </div>
      </div>
    </div>
  );
};
