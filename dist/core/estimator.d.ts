import type { DocumentClassification, PdfCheckResult, RemediationEstimate } from './types.js';
export declare function computeAuditScore(checks: PdfCheckResult[]): number;
/**
 * Verified 2025-2026 remediation market rates:
 * - Simple text PDFs: $4.00 - $7.50 / page
 * - Moderate multi-heading/images: $5.00 - $15.00 / page
 * - Complex tables/forms/scanned OCR: $11.50 - $50.00 / page
 */
export declare function estimateRemediationBudget(params: {
    pageCount: number;
    classification: DocumentClassification;
    checks: PdfCheckResult[];
    hasFormsOrComplexTables: boolean;
    creationYear?: number | null;
}): RemediationEstimate;
