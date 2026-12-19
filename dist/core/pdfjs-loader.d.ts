import type * as PdfjsTypes from 'pdfjs-dist';
export type PdfjsModule = typeof PdfjsTypes;
/**
 * Loads `pdfjs-dist` cleanly in Browser or Node.js (Vitest)
 * with self-hosted worker paths (zero external CDN requests).
 */
export declare function getPdfjs(): Promise<PdfjsModule>;
/**
 * Opens a `File` cleanly with PDF.js:
 * - Files <= 2 MB pass direct bytes (avoiding range-transport overhead on small PDFs).
 * - Files > 2 MB stream byte slices via `file.slice(begin, end)` so read-only audits
 *   skip multi-MB embedded image streams in RAM.
 */
export declare function openPdfjsDocumentFromFile(file: File, options?: {
    password?: string;
    worker?: PdfjsTypes.PDFWorker;
}): Promise<{
    pdfjs: PdfjsModule;
    loadingTask: PdfjsTypes.PDFDocumentLoadingTask;
    doc: PdfjsTypes.PDFDocumentProxy;
}>;
/**
 * Opens a PDF from raw bytes. Always clones the Uint8Array with `.slice()`
 * so PDF.js worker transfer never detaches the caller's buffer.
 */
export declare function openPdfjsDocumentFromBytes(bytes: Uint8Array, password?: string): Promise<{
    pdfjs: PdfjsModule;
    loadingTask: PdfjsTypes.PDFDocumentLoadingTask;
    doc: PdfjsTypes.PDFDocumentProxy;
}>;
