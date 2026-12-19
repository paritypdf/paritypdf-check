export { auditPdfBytes } from './core/auditor.js';
export type { AuditMeta } from './core/auditor.js';
export { computeAuditScore, estimateRemediationBudget } from './core/estimator.js';
export {
  buildSummary,
  CLI_ENGINE,
  CLI_VERSION,
  formatJson,
  formatMarkdown,
  formatSarif,
  formatText,
} from './formatters.js';
export type { CliSummary, SarifReport, SarifRule } from './formatters.js';
export { verifyExpectedResults } from './verify.js';
export type {
  ExpectedFixtureEntry,
  ExpectedResultsFile,
  VerificationResult,
} from './verify.js';
export type {
  CheckId,
  CheckStatus,
  DocumentClassification,
  MetadataSnapshot,
  PdfAuditResult,
  PdfCheckResult,
  ReadingOrderNode,
  RemediationEstimate,
  SafetyFlags,
  SkipReason,
} from './core/types.js';
