import type * as PdfjsTypes from 'pdfjs-dist';
import type { PdfAuditResult } from './types.js';
export interface AuditMeta {
    fileName: string;
    relativePath?: string;
    fileSizeBytes?: number;
    maxLowLevelBytes?: number;
}
export declare function auditPdfBytes(bytes: Uint8Array, meta: AuditMeta): Promise<PdfAuditResult>;
export declare function auditPdfFile(file: File, worker?: PdfjsTypes.PDFWorker): Promise<PdfAuditResult>;
