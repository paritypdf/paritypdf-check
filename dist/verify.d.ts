import type { CheckStatus, DocumentClassification, PdfAuditResult, SafetyFlags } from './core/types.js';
export interface ExpectedFixtureEntry {
    id: string;
    fileName: string;
    category?: string;
    description?: string;
    byteLength?: number;
    classification: DocumentClassification;
    score: number;
    quickFixEligible: boolean;
    safetyFlags: SafetyFlags;
    checks: Record<string, CheckStatus>;
}
export interface ExpectedResultsFile {
    generatedAt?: string;
    engine?: string;
    totalFixtures?: number;
    fixtures: ExpectedFixtureEntry[];
}
export interface VerificationResult {
    passed: boolean;
    matchedCount: number;
    totalExpected: number;
    mismatches: string[];
}
export declare function verifyExpectedResults(actualResults: PdfAuditResult[], expected: ExpectedResultsFile): VerificationResult;
