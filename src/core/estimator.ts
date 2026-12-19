import type {
  DocumentClassification,
  PdfCheckResult,
  RemediationEstimate,
} from './types.js';

/**
 * Deterministic scoring across the 13 Matterhorn / WCAG checks.
 * Weighted toward core accessibility blockers (tags, OCR, headings, alt text, tables, permissions).
 */
const CHECK_WEIGHTS: Record<string, number> = {
  tagged_pdf: 20,
  scanned_ocr: 15,
  document_language: 8,
  document_title: 8,
  heading_hierarchy: 10,
  figure_alt_text: 10,
  table_headers: 8,
  links_annotations: 6,
  page_tab_order: 4,
  accessibility_permissions: 5,
  bookmarks_outlines: 2,
  font_embedding: 2,
  pdfua_identifier: 2,
};

export function computeAuditScore(checks: PdfCheckResult[]): number {
  let earned = 0;
  let possible = 0;

  for (const check of checks) {
    if (check.status === 'na' || check.status === 'skipped') {
      continue;
    }
    const weight = CHECK_WEIGHTS[check.id] ?? 5;
    possible += weight;
    if (check.status === 'pass') {
      earned += weight;
    } else if (check.status === 'warn') {
      earned += weight * 0.5;
    }
  }

  if (possible === 0) return 0;
  return Math.round((earned / possible) * 100);
}

/**
 * Verified 2025-2026 remediation market rates:
 * - Simple text PDFs: $4.00 - $7.50 / page
 * - Moderate multi-heading/images: $5.00 - $15.00 / page
 * - Complex tables/forms/scanned OCR: $11.50 - $50.00 / page
 */
export function estimateRemediationBudget(params: {
  pageCount: number;
  classification: DocumentClassification;
  checks: PdfCheckResult[];
  hasFormsOrComplexTables: boolean;
  creationYear?: number | null;
}): RemediationEstimate {
  const { pageCount, classification, checks, hasFormsOrComplexTables, creationYear } = params;
  const pages = Math.max(1, pageCount);

  const hardFails = checks.filter((c) => c.status === 'fail');
  const onlyMetadataFails =
    hardFails.length > 0 &&
    hardFails.every(
      (c) =>
        c.id === 'document_language' ||
        c.id === 'document_title' ||
        c.id === 'page_tab_order' ||
        c.id === 'pdfua_identifier',
    );

  if (classification === 'tagged_pass' && hardFails.length === 0) {
    return {
      complexityTier: 'none',
      rateMinUsd: 0,
      rateMaxUsd: 0,
      totalMinUsd: 0,
      totalMaxUsd: 0,
      archiveCandidate: false,
      priorityTier: 'Tier 3 — Archive/Low',
    };
  }

  let complexityTier: RemediationEstimate['complexityTier'] = 'simple';
  let rateMinUsd = 4;
  let rateMaxUsd = 7.5;

  if (
    classification === 'scanned_no_ocr' ||
    classification === 'scanned_ocr_untagged' ||
    classification === 'password_locked' ||
    hasFormsOrComplexTables
  ) {
    complexityTier = 'complex';
    rateMinUsd = 11.5;
    rateMaxUsd = 50;
  } else if (classification === 'untagged_searchable' || !onlyMetadataFails) {
    complexityTier = 'moderate';
    rateMinUsd = 5;
    rateMaxUsd = 15;
  } else {
    // Only metadata issues -> fast quick-fix candidate, minimal remediation cost
    complexityTier = 'simple';
    rateMinUsd = 4;
    rateMaxUsd = 7.5;
  }

  // Priority & 28 CFR § 35.201 archive review heuristics
  const archiveCandidate =
    classification === 'scanned_no_ocr' ||
    (creationYear !== null && creationYear !== undefined && creationYear < 2024 && !hasFormsOrComplexTables);

  let priorityTier: RemediationEstimate['priorityTier'] = 'Tier 2 — Medium';
  if (hasFormsOrComplexTables || (classification === 'untagged_searchable' && !archiveCandidate)) {
    priorityTier = 'Tier 1 — High';
  } else if (archiveCandidate) {
    priorityTier = 'Tier 3 — Archive/Low';
  }

  return {
    complexityTier,
    rateMinUsd,
    rateMaxUsd,
    totalMinUsd: Math.round(pages * rateMinUsd),
    totalMaxUsd: Math.round(pages * rateMaxUsd),
    archiveCandidate,
    priorityTier,
  };
}
