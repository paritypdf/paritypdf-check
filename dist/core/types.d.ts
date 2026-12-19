export type CheckId = 'tagged_pdf' | 'scanned_ocr' | 'document_language' | 'document_title' | 'heading_hierarchy' | 'figure_alt_text' | 'table_headers' | 'links_annotations' | 'page_tab_order' | 'accessibility_permissions' | 'bookmarks_outlines' | 'font_embedding' | 'pdfua_identifier';
export type CheckStatus = 'pass' | 'fail' | 'warn' | 'na' | 'skipped';
export interface PdfCheckResult {
    id: CheckId;
    name: string;
    standardRef: string;
    matterhornIds: string[];
    status: CheckStatus;
    summary: string;
    details?: string[];
    autoFixable: boolean;
}
export type DocumentClassification = 'scanned_no_ocr' | 'scanned_ocr_untagged' | 'untagged_searchable' | 'tagged_partial' | 'tagged_pass' | 'password_locked';
export type SkipReason = 'digitally_signed' | 'encrypted' | 'xfa_form' | 'password_locked';
export interface ReadingOrderNode {
    role: string;
    text: string;
    alt?: string;
    page?: number;
    warning?: string;
}
export interface RemediationEstimate {
    complexityTier: 'none' | 'simple' | 'moderate' | 'complex';
    rateMinUsd: number;
    rateMaxUsd: number;
    totalMinUsd: number;
    totalMaxUsd: number;
    archiveCandidate: boolean;
    priorityTier: 'Tier 1 — High' | 'Tier 2 — Medium' | 'Tier 3 — Archive/Low';
}
export interface SafetyFlags {
    isSigned: boolean;
    isEncrypted: boolean;
    isXfa: boolean;
    isPdfA: boolean;
    skipReasons: SkipReason[];
}
export interface MetadataSnapshot {
    infoTitle: string | null;
    xmpTitle: string | null;
    lang: string | null;
    displayDocTitle: boolean;
    pdfUaPart: string | null;
    pdfAPart: string | null;
    producer: string | null;
    creationDate: string | null;
    modDate: string | null;
}
export interface PdfAuditResult {
    fileName: string;
    relativePath: string;
    fileSizeBytes: number;
    pageCount: number;
    score: number;
    classification: DocumentClassification;
    checks: PdfCheckResult[];
    safetyFlags: SafetyFlags;
    metadataSnapshot: MetadataSnapshot;
    readingOrderPreview: ReadingOrderNode[];
    readingOrderTotalNodes: number;
    remediationEstimate: RemediationEstimate;
    quickFixEligible: boolean;
    auditDurationMs: number;
    engineNotes?: string[];
}
export interface QuickFixOptions {
    lang?: string;
    title?: string;
    autoTitleFromFileName?: boolean;
    setDisplayDocTitle?: boolean;
    setTabsToStructure?: boolean;
    simulateVerificationFailure?: boolean;
}
export interface QuickFixResult {
    status: 'fixed' | 'skipped' | 'unchanged' | 'aborted_verification_failed';
    skipReasons: SkipReason[];
    appliedFixes: string[];
    warnings: string[];
    bytes: Uint8Array | null;
    error?: string;
}
export interface BatchAuditProgress {
    completed: number;
    total: number;
    currentFileName: string;
}
