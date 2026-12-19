import type { CheckId, PdfAuditResult } from './core/types.js';

export const CLI_VERSION = '1.0.0';
export const CLI_ENGINE = 'ParityPDF deterministic read-only auditor (pdfjs-dist + @cantoo/pdf-lib)';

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
  shortDescription: { text: string };
  fullDescription: { text: string };
  help: { text: string; markdown: string };
  defaultConfiguration: { level: 'error' | 'warning' | 'note' };
  properties: { tags: string[]; standardRef: string; matterhornIds: string[] };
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
      message: { text: string };
      locations: Array<{
        physicalLocation: {
          artifactLocation: { uri: string };
        };
      }>;
    }>;
  }>;
}

const KNOWN_RULES: Array<{
  id: CheckId;
  name: string;
  standardRef: string;
  matterhornIds: string[];
  defaultLevel: 'error' | 'warning';
}> = [
  { id: 'tagged_pdf', name: 'Tagged PDF Structure', standardRef: 'ISO 14289-1 §7.1 / WCAG 1.3.1', matterhornIds: ['01-005', '01-007'], defaultLevel: 'error' },
  { id: 'scanned_ocr', name: 'Scanned / Image-Only & OCR Detection', standardRef: 'WCAG 1.4.5 / Matterhorn Checkpoint 08', matterhornIds: ['08-001'], defaultLevel: 'error' },
  { id: 'document_language', name: 'Document Language (/Lang)', standardRef: 'ISO 14289-1 §7.2 / WCAG 3.1.1 (PDF16)', matterhornIds: ['11-001', '11-006'], defaultLevel: 'error' },
  { id: 'document_title', name: 'Document Title & DisplayDocTitle', standardRef: 'ISO 14289-1 §7.1 / WCAG 2.4.2 (PDF18)', matterhornIds: ['06-001', '06-003', '07-001', '07-002'], defaultLevel: 'error' },
  { id: 'heading_hierarchy', name: 'Heading Hierarchy (H1-H6)', standardRef: 'ISO 14289-1 §7.4.2 / WCAG 1.3.1 (PDF9)', matterhornIds: ['14-002', '14-003', '14-006', '14-007'], defaultLevel: 'error' },
  { id: 'figure_alt_text', name: 'Figure Alternative Text (/Alt)', standardRef: 'ISO 14289-1 §7.3 / WCAG 1.1.1 (PDF1)', matterhornIds: ['13-004'], defaultLevel: 'error' },
  { id: 'table_headers', name: 'Table Headers (<TH> & Scope)', standardRef: 'ISO 14289-1 §7.5 / WCAG 1.3.1 (PDF6)', matterhornIds: ['15-003'], defaultLevel: 'error' },
  { id: 'links_annotations', name: 'Links & Form Annotations', standardRef: 'ISO 14289-1 §7.18 / WCAG 2.4.4 (PDF11)', matterhornIds: ['28-004', '28-010', '28-011', '28-012'], defaultLevel: 'error' },
  { id: 'page_tab_order', name: 'Page Tab Order (/Tabs /S)', standardRef: 'ISO 14289-1 §7.18.3', matterhornIds: ['28-008', '28-009'], defaultLevel: 'error' },
  { id: 'accessibility_permissions', name: 'Accessibility Permission Flag', standardRef: 'ISO 14289-1 §7.16', matterhornIds: ['26-001', '26-002'], defaultLevel: 'error' },
  { id: 'bookmarks_outlines', name: 'Bookmarks / Outlines (>9 Pages)', standardRef: 'WCAG 2.1 PDF2 / Sec. 508 (Advisory)', matterhornIds: [], defaultLevel: 'warning' },
  { id: 'font_embedding', name: 'Font Embedding & ToUnicode CMap', standardRef: 'ISO 14289-1 §7.21 (Partial structural check)', matterhornIds: ['10-001', '31-007', '31-028'], defaultLevel: 'warning' },
  { id: 'pdfua_identifier', name: 'PDF/UA XMP Identifier (pdfuaid:part)', standardRef: 'ISO 14289-1 §5 / ISO 14289-2', matterhornIds: ['06-002'], defaultLevel: 'warning' },
];

export function buildSummary(results: PdfAuditResult[], ignoredChecks: CheckId[] = []): CliSummary {
  const ignoredSet = new Set(ignoredChecks);
  let totalPages = 0;
  let passedFiles = 0;
  let failedChecksTotal = 0;
  let warningChecksTotal = 0;
  let quickFixEligibleCount = 0;
  let skippedSafetyCount = 0;
  let estimatedMinUsd = 0;
  let estimatedMaxUsd = 0;
  let scoreSum = 0;

  for (const r of results) {
    totalPages += r.pageCount;
    scoreSum += r.score;
    if (r.quickFixEligible) quickFixEligibleCount += 1;
    if (r.safetyFlags.skipReasons.length > 0) skippedSafetyCount += 1;
    estimatedMinUsd += r.remediationEstimate.totalMinUsd;
    estimatedMaxUsd += r.remediationEstimate.totalMaxUsd;

    let fileFails = 0;
    for (const c of r.checks) {
      if (ignoredSet.has(c.id)) continue;
      if (c.status === 'fail') {
        failedChecksTotal += 1;
        fileFails += 1;
      } else if (c.status === 'warn') {
        warningChecksTotal += 1;
      }
    }
    if (fileFails === 0) passedFiles += 1;
  }

  return {
    totalFiles: results.length,
    totalPages,
    passedFiles,
    failedChecksTotal,
    warningChecksTotal,
    quickFixEligibleCount,
    skippedSafetyCount,
    estimatedMinUsd: Math.round(estimatedMinUsd),
    estimatedMaxUsd: Math.round(estimatedMaxUsd),
    averageScore: results.length > 0 ? Math.round((scoreSum / results.length) * 10) / 10 : 0,
    ignoredChecks,
  };
}

function escapeMd(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function normalizeUri(relativePath: string): string {
  return relativePath.replace(/\\/g, '/').replace(/^\.\//, '');
}

export function formatText(
  results: PdfAuditResult[],
  summary: CliSummary,
  quiet = false,
): string {
  const ignoredSet = new Set(summary.ignoredChecks);
  const lines: string[] = [];

  for (const r of results) {
    const fails = r.checks.filter((c) => !ignoredSet.has(c.id) && c.status === 'fail');
    const warns = r.checks.filter((c) => !ignoredSet.has(c.id) && c.status === 'warn');

    if (quiet && fails.length === 0 && warns.length === 0) {
      continue;
    }

    const badge = fails.length > 0 ? 'FAIL' : warns.length > 0 ? 'WARN' : 'PASS';
    lines.push(
      `[${badge}] ${normalizeUri(r.relativePath)} | score=${r.score}/100 | class=${r.classification} | pages=${r.pageCount} | est=$${r.remediationEstimate.totalMinUsd}-$${r.remediationEstimate.totalMaxUsd}`,
    );

    if (r.safetyFlags.skipReasons.length > 0) {
      lines.push(`  skip: ${r.safetyFlags.skipReasons.join(', ')}`);
    }
    for (const c of fails) {
      lines.push(`  fail ${c.id}: ${c.summary}`);
    }
    for (const c of warns) {
      lines.push(`  warn ${c.id}: ${c.summary}`);
    }
  }

  lines.push('');
  lines.push(
    `Summary: ${summary.totalFiles} PDF(s), ${summary.totalPages} page(s), ${summary.passedFiles} pass, ${summary.failedChecksTotal} fail check(s), ${summary.warningChecksTotal} warning(s), avg score ${summary.averageScore}/100, est. remediation $${summary.estimatedMinUsd}-$${summary.estimatedMaxUsd}.`,
  );

  if (summary.quickFixEligibleCount > 0) {
    lines.push(
      `Tip: ${summary.quickFixEligibleCount} PDF(s) have auto-fixable metadata issues (/Lang, /Title, DisplayDocTitle, /Tabs /S). Run zero-upload Quick-Fix ZIP & ADA budget export at https://paritypdf.com/`,
    );
  }

  return lines.join('\n') + '\n';
}

export function formatJson(results: PdfAuditResult[], summary: CliSummary): string {
  return (
    JSON.stringify(
      {
        schemaVersion: '1.0',
        tool: 'paritypdf-check',
        version: CLI_VERSION,
        engine: CLI_ENGINE,
        summary,
        results,
      },
      null,
      2,
    ) + '\n'
  );
}

export function formatMarkdown(results: PdfAuditResult[], summary: CliSummary): string {
  const ignoredSet = new Set(summary.ignoredChecks);
  const lines: string[] = [
    '## ParityPDF Accessibility Audit Report',
    '',
    `- **Files audited:** ${summary.totalFiles} (${summary.totalPages} pages)`,
    `- **Passed (0 failed checks):** ${summary.passedFiles}/${summary.totalFiles}`,
    `- **Average score:** ${summary.averageScore}/100`,
    `- **Failed checks:** ${summary.failedChecksTotal} | **Warnings:** ${summary.warningChecksTotal}`,
    `- **Estimated remediation range:** $${summary.estimatedMinUsd}–$${summary.estimatedMaxUsd}`,
    '',
    '| File | Class | Score | Failed Checks | Warnings | Safety Skip | Est. USD | Quick-Fix |',
    '| :--- | :--- | ---: | :--- | :--- | :--- | ---: | :---: |',
  ];

  for (const r of results) {
    const fails = r.checks
      .filter((c) => !ignoredSet.has(c.id) && c.status === 'fail')
      .map((c) => `\`${c.id}\``)
      .join(', ');
    const warns = r.checks
      .filter((c) => !ignoredSet.has(c.id) && c.status === 'warn')
      .map((c) => `\`${c.id}\``)
      .join(', ');
    const skips = r.safetyFlags.skipReasons.join(', ') || 'None';
    lines.push(
      `| \`${escapeMd(normalizeUri(r.relativePath))}\` | \`${r.classification}\` | ${r.score} | ${fails || 'None'} | ${warns || 'None'} | ${escapeMd(skips)} | $${r.remediationEstimate.totalMinUsd}–$${r.remediationEstimate.totalMaxUsd} | ${r.quickFixEligible ? 'Yes' : 'No'} |`,
    );
  }

  if (summary.quickFixEligibleCount > 0) {
    lines.push('');
    lines.push(
      `> **Tip:** ${summary.quickFixEligibleCount} PDF(s) have safe auto-fixable metadata issues. Run zero-upload Quick-Fix ZIP & ADA Title II CSV export at [paritypdf.com](https://paritypdf.com/).`,
    );
  }

  return lines.join('\n') + '\n';
}

export function formatSarif(
  results: PdfAuditResult[],
  ignoredChecks: CheckId[] = [],
): string {
  const ignoredSet = new Set(ignoredChecks);
  const rules: SarifRule[] = KNOWN_RULES.map((rule) => ({
    id: rule.id,
    name: rule.name,
    shortDescription: { text: rule.name },
    fullDescription: { text: `${rule.name} (${rule.standardRef})` },
    help: {
      text: `Standard: ${rule.standardRef}${rule.matterhornIds.length ? ` | Matterhorn: ${rule.matterhornIds.join(', ')}` : ''}`,
      markdown: `**Standard:** ${rule.standardRef}${rule.matterhornIds.length ? `  \n**Matterhorn 1.1:** ${rule.matterhornIds.join(', ')}` : ''}`,
    },
    defaultConfiguration: { level: rule.defaultLevel },
    properties: {
      tags: ['accessibility', 'pdf-ua', 'wcag', 'ada-title-ii'],
      standardRef: rule.standardRef,
      matterhornIds: rule.matterhornIds,
    },
  }));

  const sarifResults: SarifReport['runs'][0]['results'] = [];

  for (const r of results) {
    const uri = normalizeUri(r.relativePath);
    for (const c of r.checks) {
      if (ignoredSet.has(c.id)) continue;
      if (c.status !== 'fail' && c.status !== 'warn') continue;
      sarifResults.push({
        ruleId: c.id,
        level: c.status === 'fail' ? 'error' : 'warning',
        message: { text: `${c.name}: ${c.summary}` },
        locations: [
          {
            physicalLocation: {
              artifactLocation: { uri },
            },
          },
        ],
      });
    }
  }

  const report: SarifReport = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'paritypdf-check',
            version: CLI_VERSION,
            informationUri: 'https://paritypdf.com/',
            rules,
          },
        },
        results: sarifResults,
      },
    ],
  };

  return JSON.stringify(report, null, 2) + '\n';
}
