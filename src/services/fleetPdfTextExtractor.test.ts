import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test from 'node:test';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  extractFleetPdfTextWithLoader,
  FLEET_PDF_LIMITS,
  type FleetPdfJsAdapter,
  type FleetPdfJsLoader,
} from './fleetPdfTextExtractor';

const validPdfBytes = '%PDF-1.7\nsynthetic test fixture';

function makeSyntheticTextPdf(pageTexts: string[]): string {
  const escapePdfString = (value: string) => value.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)');
  const pageObjectNumbers = pageTexts.map((_, index) => 3 + index * 2);
  const fontObjectNumber = 3 + pageTexts.length * 2;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pageObjectNumbers.map((number) => `${number} 0 R`).join(' ')}] /Count ${pageTexts.length} >>`,
  ];
  pageTexts.forEach((pageText, index) => {
    const pageObjectNumber = 3 + index * 2;
    const contentObjectNumber = pageObjectNumber + 1;
    const stream = pageText ? `BT /F1 12 Tf 72 720 Td (${escapePdfString(pageText)}) Tj ET` : '';
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontObjectNumber} 0 R >> >> /Contents ${contentObjectNumber} 0 R >>`);
    objects.push(`<< /Length ${Buffer.byteLength(stream, 'ascii')} >>\nstream\n${stream}\nendstream`);
  });
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const crossReferenceOffset = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${crossReferenceOffset}\n%%EOF`;
  return pdf;
}

const realPdfJsLoader: FleetPdfJsLoader = async () => ({
  getDocument: ({ data }) => pdfjs.getDocument({ data, verbosity: pdfjs.VerbosityLevel.ERRORS }),
  isPasswordException: (error) => error instanceof pdfjs.PasswordException,
});

function makeFile(bytes = validPdfBytes, name = 'fixture.pdf'): File {
  return new File([bytes], name, { type: 'application/pdf' });
}

function makeLoader(
  pageTexts: Array<string | null>,
  options: { loadError?: Error; passwordError?: boolean } = {},
): { loader: FleetPdfJsLoader; destroyed: () => number; readPages: () => number[] } {
  let destroyCount = 0;
  const readPageNumbers: number[] = [];
  const document = {
    numPages: pageTexts.length,
    async getPage(pageNumber: number) {
      readPageNumbers.push(pageNumber);
      const pageText = pageTexts[pageNumber - 1] ?? '';
      return {
        streamTextContent() {
          return new ReadableStream({
            start(controller) {
              controller.enqueue({ items: pageText ? [{ str: pageText, hasEOL: true }] : [] });
              controller.close();
            },
          });
        },
      };
    },
  };
  const task = {
    promise: options.loadError
      ? Promise.reject(options.loadError)
      : options.passwordError
        ? Promise.reject(new PasswordRequiredFixtureError())
        : Promise.resolve(document),
    async destroy() { destroyCount += 1; },
  };
  const api: FleetPdfJsAdapter = {
    getDocument: () => task,
    isPasswordException: (error) => error instanceof PasswordRequiredFixtureError,
  };
  return {
    loader: async () => api,
    destroyed: () => destroyCount,
    readPages: () => readPageNumbers,
  };
}

class PasswordRequiredFixtureError extends Error {}

test('extracts text from a valid synthetic PDF using the installed PDF.js engine', async () => {
  const file = makeFile(makeSyntheticTextPdf(['Maintenance log text']), 'synthetic-maintenance.pdf');
  const result = await extractFleetPdfTextWithLoader(file, realPdfJsLoader);
  assert.equal(result.status, 'COMPLETE');
  assert.equal(result.fileName, 'synthetic-maintenance.pdf');
  assert.equal(result.pageCount, 1);
  assert.equal(result.pages[0].pageNumber, 1);
  assert.equal(result.pages[0].fileName, 'synthetic-maintenance.pdf');
  assert.match(result.pages[0].text, /Maintenance log text/);
  assert.equal(result.pages[0].status, 'TEXT_EXTRACTED');
  assert.deepEqual(result.errors, []);
});

test('processes multiple pages sequentially and returns one-based page numbers', async () => {
  const fixture = makeLoader(['page one', 'page two', 'page three']);
  const progress: Array<[number, number]> = [];
  const result = await extractFleetPdfTextWithLoader(makeFile(), fixture.loader, {
    onProgress: (current, total) => progress.push([current, total]),
  });
  assert.deepEqual(fixture.readPages(), [1, 2, 3]);
  assert.deepEqual(result.pages.map((page) => page.pageNumber), [1, 2, 3]);
  assert.deepEqual(progress, [[1, 3], [2, 3], [3, 3]]);
});

test('marks pages with no meaningful text without claiming OCR succeeded', async () => {
  const fixture = makeLoader(['  \n ', null]);
  const result = await extractFleetPdfTextWithLoader(makeFile(), fixture.loader);
  assert.equal(result.status, 'COMPLETE');
  assert.deepEqual(result.pages.map((page) => page.status), ['NO_TEXT_FOUND', 'NO_TEXT_FOUND']);
  assert.ok(result.warnings.some((warning) => warning.code === 'OCR_NOT_SUPPORTED'));
  assert.ok(result.warnings.some((warning) => warning.code === 'PAGES_WITHOUT_TEXT' && warning.pageNumbers?.join(',') === '1,2' && /OCR is not supported/.test(warning.message)));
});

test('reports mixed text and no-text pages as partial and retains each page result', async () => {
  const fixture = makeLoader(['selectable page text', '']);
  const result = await extractFleetPdfTextWithLoader(makeFile(), fixture.loader);
  assert.equal(result.status, 'PARTIAL');
  assert.deepEqual(result.pages.map((page) => [page.pageNumber, page.status]), [[1, 'TEXT_EXTRACTED'], [2, 'NO_TEXT_FOUND']]);
  assert.ok(result.warnings.some((warning) => warning.code === 'OCR_NOT_SUPPORTED'));
  assert.ok(result.warnings.some((warning) => warning.code === 'PAGES_WITHOUT_TEXT' && warning.pageNumbers?.join(',') === '2'));
});

test('rejects invalid file signatures before loading PDF.js', async () => {
  let loaderCalled = false;
  const result = await extractFleetPdfTextWithLoader(makeFile('not a PDF'), async () => {
    loaderCalled = true;
    return makeLoader([]).loader();
  });
  assert.equal(result.status, 'FAILED');
  assert.equal(result.errors[0].code, 'INVALID_PDF_SIGNATURE');
  assert.equal(loaderCalled, false);
});

test('rejects an empty PDF file', async () => {
  const result = await extractFleetPdfTextWithLoader(makeFile(''), makeLoader([]).loader);
  assert.equal(result.errors[0].code, 'EMPTY_FILE');
});

test('rejects files over the configurable size cap before parsing', async () => {
  const fixture = makeLoader(['unused']);
  const result = await extractFleetPdfTextWithLoader(makeFile(), fixture.loader, {
    limits: { maxFileSizeBytes: 4 },
  });
  assert.equal(result.errors[0].code, 'FILE_TOO_LARGE');
  assert.equal(fixture.readPages().length, 0);
  assert.equal(fixture.destroyed(), 0);
});

test('rejects page counts over the configured limit and cleans up the loading task', async () => {
  const fixture = makeLoader(['one', 'two']);
  const result = await extractFleetPdfTextWithLoader(makeFile(), fixture.loader, {
    limits: { maxPageCount: 1 },
  });
  assert.equal(result.status, 'FAILED');
  assert.equal(result.pageCount, 2);
  assert.equal(result.errors[0].code, 'PAGE_LIMIT_EXCEEDED');
  assert.equal(fixture.readPages().length, 0);
  assert.equal(fixture.destroyed(), 1);
});

test('stops before adding a page that would exceed the text limit and marks the result partial', async () => {
  const fixture = makeLoader(['12345', '67890']);
  const result = await extractFleetPdfTextWithLoader(makeFile(), fixture.loader, {
    limits: { maxExtractedTextCharacters: 7 },
  });
  assert.equal(result.status, 'PARTIAL');
  assert.deepEqual(result.pages.map((page) => page.pageNumber), [1]);
  assert.ok(result.warnings.some((warning) => warning.code === 'TEXT_LIMIT_EXCEEDED' && warning.pageNumber === 2));
});

test('returns a safe failure for corrupt PDF data and releases the loading task', async () => {
  const fixture = makeLoader([], { loadError: new Error('sensitive provider detail') });
  const result = await extractFleetPdfTextWithLoader(makeFile(), fixture.loader);
  assert.equal(result.errors[0].code, 'INVALID_OR_CORRUPT_PDF');
  assert.equal(result.errors[0].message.includes('sensitive'), false);
  assert.equal(fixture.destroyed(), 1);
});

test('reports a worker or PDF.js load failure without leaking the loader error', async () => {
  const result = await extractFleetPdfTextWithLoader(makeFile(), async () => {
    throw new Error('worker path and internal details');
  });
  assert.equal(result.errors[0].code, 'PDFJS_UNAVAILABLE');
  assert.equal(result.errors[0].message.includes('internal details'), false);
});

test('reports password-protected PDFs without exposing the PDF.js error', async () => {
  const fixture = makeLoader([], { passwordError: true });
  const result = await extractFleetPdfTextWithLoader(makeFile(), fixture.loader);
  assert.equal(result.errors[0].code, 'PASSWORD_REQUIRED');
  assert.equal(result.errors[0].message.includes('fixture error'), false);
  assert.equal(fixture.destroyed(), 1);
});

test('supports cancellation and destroys the loading task', async () => {
  const fixture = makeLoader(['must not be read']);
  const controller = new AbortController();
  const result = await extractFleetPdfTextWithLoader(makeFile(), fixture.loader, {
    signal: controller.signal,
    onProgress: () => controller.abort(),
  });
  assert.equal(result.errors[0].code, 'CANCELLED');
  assert.deepEqual(fixture.readPages(), []);
  assert.equal(fixture.destroyed(), 1);
});

test('exports the approved configurable project safety limits', () => {
  assert.deepEqual(FLEET_PDF_LIMITS, {
    maxFileSizeBytes: 20 * 1024 * 1024,
    maxPageCount: 100,
    maxExtractedTextCharacters: 500_000,
  });
});
