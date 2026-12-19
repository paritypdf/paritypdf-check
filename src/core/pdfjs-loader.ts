import type * as PdfjsTypes from 'pdfjs-dist';

export type PdfjsModule = typeof PdfjsTypes;

let cachedModule: Promise<PdfjsModule> | null = null;

interface NodeProcessLike {
  versions?: { node?: string };
  cwd?: () => string;
}

function getNodeProcess(): NodeProcessLike | undefined {
  return (globalThis as { process?: NodeProcessLike }).process;
}

function isNodeRuntime(): boolean {
  const proc = getNodeProcess();
  return Boolean(proc?.versions?.node);
}

/**
 * Loads `pdfjs-dist` cleanly in Browser or Node.js (Vitest)
 * with self-hosted worker paths (zero external CDN requests).
 */
export async function getPdfjs(): Promise<PdfjsModule> {
  if (cachedModule) return cachedModule;

  cachedModule = (async () => {
    if (isNodeRuntime()) {
      const legacySpecifier = 'pdfjs-dist/legacy/build/pdf.mjs';
      const legacyMod = (await import(
        /* @vite-ignore */ legacySpecifier
      )) as unknown as PdfjsModule;
      const fsSpecifier = 'node:fs';
      const pathSpecifier = 'node:path';
      const urlSpecifier = 'node:url';
      const moduleSpecifier = 'node:module';
      const { existsSync } = (await import(/* @vite-ignore */ fsSpecifier)) as {
        existsSync: (p: string) => boolean;
      };
      const { resolve } = (await import(/* @vite-ignore */ pathSpecifier)) as {
        resolve: (...args: string[]) => string;
      };
      const { pathToFileURL } = (await import(/* @vite-ignore */ urlSpecifier)) as {
        pathToFileURL: (p: string) => URL;
      };
      const { createRequire } = (await import(/* @vite-ignore */ moduleSpecifier)) as {
        createRequire: (url: string | URL) => { resolve: (id: string) => string };
      };

      let workerPath: string | null = null;
      try {
        const req = createRequire(import.meta.url);
        const candidate = req.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs');
        if (existsSync(candidate)) {
          workerPath = candidate;
        }
      } catch {
        // Fall back to process.cwd() lookup below (e.g. bundled or dev SSR contexts).
      }

      if (!workerPath) {
        const cwd = getNodeProcess()?.cwd?.() ?? '.';
        const cwdCandidate = resolve(cwd, 'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs');
        if (existsSync(cwdCandidate)) {
          workerPath = cwdCandidate;
        }
      }

      if (workerPath) {
        legacyMod.GlobalWorkerOptions.workerSrc = pathToFileURL(workerPath).href;
      }
      return legacyMod;
    }

    const browserMod = (await import('pdfjs-dist')) as unknown as PdfjsModule;
    const workerFile = `/workers/pdf.worker.min.mjs?v=${encodeURIComponent(browserMod.version || '1')}`;
    const origin = (globalThis as { location?: { origin?: string } }).location?.origin;
    browserMod.GlobalWorkerOptions.workerSrc = origin
      ? new URL(workerFile, origin).href
      : workerFile;
    return browserMod;
  })();

  return cachedModule;
}

const DIRECT_BUFFER_THRESHOLD_BYTES = 2 * 1024 * 1024;

/**
 * Opens a `File` cleanly with PDF.js:
 * - Files <= 2 MB pass direct bytes (avoiding range-transport overhead on small PDFs).
 * - Files > 2 MB stream byte slices via `file.slice(begin, end)` so read-only audits
 *   skip multi-MB embedded image streams in RAM.
 */
export async function openPdfjsDocumentFromFile(
  file: File,
  options?: { password?: string; worker?: PdfjsTypes.PDFWorker },
): Promise<{
  pdfjs: PdfjsModule;
  loadingTask: PdfjsTypes.PDFDocumentLoadingTask;
  doc: PdfjsTypes.PDFDocumentProxy;
}> {
  const pdfjs = await getPdfjs();

  if (file.size <= DIRECT_BUFFER_THRESHOLD_BYTES) {
    const buf = new Uint8Array(await file.arrayBuffer());
    const loadingTask = pdfjs.getDocument({
      data: buf,
      password: options?.password,
      worker: options?.worker,
      useSystemFonts: false,
      useWorkerFetch: false,
      disableFontFace: true,
      isOffscreenCanvasSupported: false,
      verbosity: pdfjs.VerbosityLevel.ERRORS,
    });
    const doc = await loadingTask.promise;
    return { pdfjs, loadingTask, doc };
  }

  const initialEnd = Math.min(file.size, 131072);
  const initialBuf = new Uint8Array(await file.slice(0, initialEnd).arrayBuffer());

  class LocalFileRangeTransport extends pdfjs.PDFDataRangeTransport {
    constructor(length: number, initialData: Uint8Array) {
      super(length, initialData, initialEnd >= length, file.name);
    }

    override requestDataRange(begin: number, end: number): void {
      const safeBegin = Math.max(0, begin);
      const safeEnd = Math.min(file.size, end);
      file
        .slice(safeBegin, safeEnd)
        .arrayBuffer()
        .then((buf) => {
          this.onDataRange(safeBegin, new Uint8Array(buf));
        })
        .catch(() => {
          this.abort();
        });
    }
  }

  const transport = new LocalFileRangeTransport(file.size, initialBuf);
  const loadingTask = pdfjs.getDocument({
    range: transport,
    rangeChunkSize: 131072,
    password: options?.password,
    worker: options?.worker,
    useSystemFonts: false,
    useWorkerFetch: false,
    disableFontFace: true,
    isOffscreenCanvasSupported: false,
    verbosity: pdfjs.VerbosityLevel.ERRORS,
  });

  const doc = await loadingTask.promise;
  return { pdfjs, loadingTask, doc };
}

/**
 * Opens a PDF from raw bytes. Always clones the Uint8Array with `.slice()`
 * so PDF.js worker transfer never detaches the caller's buffer.
 */
export async function openPdfjsDocumentFromBytes(
  bytes: Uint8Array,
  password?: string,
): Promise<{
  pdfjs: PdfjsModule;
  loadingTask: PdfjsTypes.PDFDocumentLoadingTask;
  doc: PdfjsTypes.PDFDocumentProxy;
}> {
  const pdfjs = await getPdfjs();
  const loadingTask = pdfjs.getDocument({
    data: bytes.slice(),
    password,
    useSystemFonts: false,
    useWorkerFetch: false,
    disableFontFace: true,
    isOffscreenCanvasSupported: false,
    verbosity: pdfjs.VerbosityLevel.ERRORS,
  });

  const doc = await loadingTask.promise;
  return { pdfjs, loadingTask, doc };
}
