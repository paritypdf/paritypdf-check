import type { CheckId, PdfAuditResult } from './core/types.js';
export declare const CLI_VERSION = "1.0.0";
export declare const CLI_ENGINE = "ParityPDF deterministic read-only auditor (pdfjs-dist + @cantoo/pdf-lib)";
export interface CliSummary {
    totalFiles: number;
    totalPages: number;
    passedFiles: number;
    failedChecksTotal: number;
    warningChecksTotal: number;
    quickFixEligibleCount: number;
    skippedSafetyCount: number;
    estimatedMinUsd: number;
    estimatedMaxUsd: number;
    averageScore: number;
    ignoredChecks: CheckId[];
}
export interface SarifRule {
    id: string;
    name: string;
    shortDescription: {
        text: string;
    };
    fullDescription: {
        text: string;
    };
    help: {
        text: string;
        markdown: string;
    };
    defaultConfiguration: {
        level: 'error' | 'warning' | 'note';
    };
    properties: {
        tags: string[];
        standardRef: string;
        matterhornIds: string[];
    };
}
export interface SarifReport {
    $schema: string;
    version: '2.1.0';
    runs: Array<{
        tool: {
            driver: {
                name: string;
                version: string;
                informationUri: string;
                rules: SarifRule[];
            };
        };
        results: Array<{
            ruleId: string;
            level: 'error' | 'warning';
            message: {
                text: string;
            };
            locations: Array<{
                physicalLocation: {
                    artifactLocation: {
                        uri: string;
                    };
                };
            }>;
        }>;
    }>;
}
export declare function buildSummary(results: PdfAuditResult[], ignoredChecks?: CheckId[]): CliSummary;
export declare function formatText(results: PdfAuditResult[], summary: CliSummary, quiet?: boolean): string;
export declare function formatJson(results: PdfAuditResult[], summary: CliSummary): string;
export declare function formatMarkdown(results: PdfAuditResult[], summary: CliSummary): string;
export declare function formatSarif(results: PdfAuditResult[], ignoredChecks?: CheckId[]): string;
