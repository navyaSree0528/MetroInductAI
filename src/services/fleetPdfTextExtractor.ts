export interface FleetPdfLimits {
  maxFileSizeBytes: number;
  maxPageCount: number;
  maxExtractedTextCharacters: number;
}

export const FLEET_PDF_LIMITS: Readonly<FleetPdfLimits> = Object.freeze({
  maxFileSizeBytes: 20 * 1024 * 1024,
  maxPageCount: 100,
  maxExtractedTextCharacters: 500_000,
});

export type PdfPageTextStatus = 'TEXT_EXTRACTED' | 'NO_TEXT_FOUND';
export type PdfTextExtractionStatus = 'COMPLETE' | 'PARTIAL' | 'FAILED';

export interface FleetPdfPageText {
  fileName: string;
  pageNumber: number;
  text: string;
  status: PdfPageTextStatus;
}

export interface FleetPdfExtractionIssue {
  code: string;
  message: string;
  pageNumber?: number;
  pageNumbers?: number[];
}

export interface FleetPdfTextExtractionResult {
  fileName: string;
  pageCount: number | null;
  pages: FleetPdfPageText[];
  status: PdfTextExtractionStatus;
  warnings: FleetPdfExtractionIssue[];
  errors: FleetPdfExtractionIssue[];
}

export interface FleetPdfTextExtractionOptions {
  signal?: AbortSignal;
  onProgress?: (currentPage: number, totalPages: number) => void;
  limits?: Partial<FleetPdfLimits>;
}

interface PdfTextItem {
  str: string;
  hasEOL?: boolean;
}

interface PdfPageLike {
  streamTextContent(): ReadableStream<unknown>;
}

interface PdfDocumentLike {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfPageLike>;
}

interface PdfLoadingTaskLike {
  promise: Promise<PdfDocumentLike>;
  destroy(): Promise<void>;
}

export interface FleetPdfJsAdapter {
  getDocument(source: { data: Uint8Array }): PdfLoadingTaskLike;
  isPasswordException(error: unknown): boolean;
}

export type FleetPdfJsLoader = () => Promise<FleetPdfJsAdapter>;

class ExtractionCancelledError extends Error {}

async function loadPdfJsAdapter(): Promise<FleetPdfJsAdapter> {
  const [pdfjs, workerModule] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;
  return {
    getDocument: (source) => pdfjs.getDocument(source),
    isPasswordException: (error) => error instanceof pdfjs.PasswordException,
  };
}

function result(fileName: string, fields: Partial<FleetPdfTextExtractionResult> = {}): FleetPdfTextExtractionResult {
  return {
    fileName,
    pageCount: null,
    pages: [],
    status: 'FAILED',
    warnings: [],
    errors: [],
    ...fields,
  };
}

function hasPdfHeader(bytes: Uint8Array): boolean {
  const headerWindow = bytes.subarray(0, Math.min(bytes.length, 1024));
  return new TextDecoder().decode(headerWindow).includes('%PDF-');
}

function getTextItems(chunk: unknown): PdfTextItem[] {
  if (typeof chunk !== 'object' || chunk === null || !('items' in chunk) || !Array.isArray(chunk.items)) {
    throw new Error('PDF.js returned a malformed text-content chunk.');
  }
  return chunk.items.filter((item): item is PdfTextItem =>
    typeof item === 'object' && item !== null && 'str' in item && typeof item.str === 'string',
  );
}

async function readPageText(
  page: PdfPageLike,
  remainingCharacters: number,
  signal?: AbortSignal,
): Promise<{ text: string; characters: number; limitReached: boolean }> {
  const reader = page.streamTextContent().getReader();
  const textParts: string[] = [];
  let characters = 0;
  let limitReached = false;
  try {
    while (true) {
      if (signal?.aborted) throw new ExtractionCancelledError();
      const { done, value } = await reader.read();
      if (done) break;
      for (const item of getTextItems(value)) {
        const text = `${item.str}${item.hasEOL ? '\n' : ' '}`;
        if (characters + text.length > remainingCharacters) {
          limitReached = true;
          break;
        }
        textParts.push(text);
        characters += text.length;
      }
      if (limitReached) {
        await reader.cancel();
        break;
      }
    }
  } finally {
    reader.releaseLock();
  }
  return { text: textParts.join('').trim(), characters, limitReached };
}

function isCancellation(error: unknown, signal?: AbortSignal): boolean {
  return signal?.aborted === true || error instanceof ExtractionCancelledError;
}

export async function extractFleetPdfTextWithLoader(
  file: File,
  loader: FleetPdfJsLoader,
  options: FleetPdfTextExtractionOptions = {},
): Promise<FleetPdfTextExtractionResult> {
  const limits = { ...FLEET_PDF_LIMITS, ...options.limits };
  const output = result(file.name);

  if (options.signal?.aborted) {
    output.errors.push({ code: 'CANCELLED', message: 'PDF extraction was cancelled.' });
    return output;
  }
  if (file.size === 0) {
    output.errors.push({ code: 'EMPTY_FILE', message: 'The selected PDF file is empty.' });
    return output;
  }
  if (file.size > limits.maxFileSizeBytes) {
    output.errors.push({ code: 'FILE_TOO_LARGE', message: `The PDF exceeds the ${limits.maxFileSizeBytes}-byte project limit.` });
    return output;
  }

  let loadingTask: PdfLoadingTaskLike | null = null;
  let pdfjs: FleetPdfJsAdapter | null = null;
  let phase: 'loading_pdfjs' | 'opening_pdf' | 'extracting_pages' = 'loading_pdfjs';
  let cleanupPromise: Promise<void> | null = null;
  const cleanup = () => {
    if (!loadingTask) return Promise.resolve();
    cleanupPromise ??= loadingTask.destroy();
    return cleanupPromise;
  };
  const cancelLoading = () => { void cleanup().catch(() => undefined); };
  options.signal?.addEventListener('abort', cancelLoading, { once: true });

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    options.signal?.removeEventListener('abort', cancelLoading);
    output.errors.push({ code: 'READ_FAILED', message: 'The selected PDF could not be read.' });
    return output;
  }

  try {
    if (options.signal?.aborted) throw new ExtractionCancelledError();
    if (bytes.byteLength !== file.size) {
      output.errors.push({ code: 'READ_FAILED', message: 'The selected PDF could not be read completely.' });
      return output;
    }
    if (!hasPdfHeader(bytes)) {
      output.errors.push({ code: 'INVALID_PDF_SIGNATURE', message: 'The file contents do not contain a PDF header.' });
      return output;
    }

    pdfjs = await loader();
    phase = 'opening_pdf';
    if (options.signal?.aborted) throw new ExtractionCancelledError();
    loadingTask = pdfjs.getDocument({ data: bytes });
    const document = await loadingTask.promise;
    output.pageCount = document.numPages;
    if (!Number.isInteger(document.numPages) || document.numPages < 1) {
      output.errors.push({ code: 'EMPTY_PDF', message: 'The PDF contains no readable pages.' });
      return output;
    }
    if (document.numPages > limits.maxPageCount) {
      output.errors.push({ code: 'PAGE_LIMIT_EXCEEDED', message: `The PDF has ${document.numPages} pages; the project limit is ${limits.maxPageCount}.` });
      return output;
    }

    output.warnings.push({
      code: 'OCR_NOT_SUPPORTED',
      message: 'Only selectable PDF text is extracted. Embedded images and scanned content are not processed by OCR.',
    });

    phase = 'extracting_pages';
    let textCharacters = 0;
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      if (options.signal?.aborted) throw new ExtractionCancelledError();
      options.onProgress?.(pageNumber, document.numPages);
      if (options.signal?.aborted) throw new ExtractionCancelledError();
      const page = await document.getPage(pageNumber);
      const pageResult = await readPageText(page, limits.maxExtractedTextCharacters - textCharacters, options.signal);
      if (options.signal?.aborted) throw new ExtractionCancelledError();
      if (pageResult.limitReached) {
        output.status = 'PARTIAL';
        output.warnings.push({
          code: 'TEXT_LIMIT_EXCEEDED',
          message: `Text limit reached before page ${pageNumber}; that page and later pages were not added. No text was silently truncated.`,
          pageNumber,
        });
        break;
      }
      textCharacters += pageResult.characters;
      output.pages.push({
        fileName: file.name,
        pageNumber,
        text: pageResult.text,
        status: pageResult.text.length > 0 ? 'TEXT_EXTRACTED' : 'NO_TEXT_FOUND',
      });
    }

    if (output.status !== 'PARTIAL') {
      const pagesWithoutText = output.pages.filter((page) => page.status === 'NO_TEXT_FOUND');
      output.status = pagesWithoutText.length === 0 || pagesWithoutText.length === output.pageCount ? 'COMPLETE' : 'PARTIAL';
      if (pagesWithoutText.length > 0) {
        const pageNumbers = pagesWithoutText.map((page) => page.pageNumber);
        output.warnings.push({
          code: 'PAGES_WITHOUT_TEXT',
          message: pagesWithoutText.length === output.pageCount
            ? `No extractable text was found on pages ${pageNumbers.join(', ')}. The PDF may be scanned or image-only; OCR is not supported.`
            : `Pages ${pageNumbers.join(', ')} contain no extractable text and may be scanned or image-only; OCR is not supported.`,
          pageNumbers,
        });
      }
    }
    return output;
  } catch (error) {
    if (pdfjs?.isPasswordException(error)) {
      output.errors.push({ code: 'PASSWORD_REQUIRED', message: 'This PDF is password-protected; password entry is not supported.' });
    } else if (isCancellation(error, options.signal)) {
      output.status = output.pages.length > 0 ? 'PARTIAL' : 'FAILED';
      output.errors.push({ code: 'CANCELLED', message: 'PDF extraction was cancelled.' });
    } else if (loadingTask && output.pageCount !== null) {
      output.status = output.pages.length > 0 ? 'PARTIAL' : 'FAILED';
      output.errors.push({ code: 'PAGE_EXTRACTION_FAILED', message: 'PDF text extraction stopped before all pages were processed.', pageNumber: output.pages.length + 1 });
    } else if (phase === 'loading_pdfjs') {
      output.errors.push({ code: 'PDFJS_UNAVAILABLE', message: 'The PDF text extraction engine or its worker could not be loaded.' });
    } else {
      output.errors.push({ code: 'INVALID_OR_CORRUPT_PDF', message: 'The PDF could not be opened or parsed.' });
    }
    return output;
  } finally {
    options.signal?.removeEventListener('abort', cancelLoading);
    await cleanup().catch(() => undefined);
  }
}

export function extractFleetPdfText(
  file: File,
  options: FleetPdfTextExtractionOptions = {},
): Promise<FleetPdfTextExtractionResult> {
  return extractFleetPdfTextWithLoader(file, loadPdfJsAdapter, options);
}
