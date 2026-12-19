# `paritypdf-check`

Read-only, zero-upload CI/CD CLI for deterministic **PDF/UA-1 (ISO 14289-1)**, **WCAG 2.1 Level AA**, and **ADA Title II** accessibility checks.

- **License:** MIT (read-only audit engine only)
- **Privacy:** 0 bytes leave your machine or CI runner (no API keys, no telemetry, no cloud uploads)
- **Runtime:** Node.js `>=22.13.0`
- **Formats:** `text`, `json`, `sarif` (SARIF 2.1.0 for GitHub Code Scanning), `markdown` (`$GITHUB_STEP_SUMMARY`)

Need **non-destructive Quick-Fix ZIP** (`/Lang`, `/Title` + XMP `dc:title`, `DisplayDocTitle`, `/Tabs /S`), **32-column ADA Title II Excel CSV**, **White-Label Executive HTML Reports**, or the **HECVAT 4 / VPAT 2.5 Procurement Kit**? Use the browser-local app at **[paritypdf.com](https://paritypdf.com/)**.

## Quickstart

Runs directly from GitHub with Node.js `>=22.13.0` (no npm account or separate build step required):

```bash
# Audit a folder of PDFs (exits 1 if any check fails)
npx github:paritypdf/paritypdf-check docs/pdfs/

# Output SARIF 2.1.0 for GitHub Code Scanning
npx github:paritypdf/paritypdf-check docs/pdfs/ --format sarif --output paritypdf.sarif --fail-on none

# Verify exact parity against github.com/paritypdf/pdf-accessibility-fixtures
npx github:paritypdf/paritypdf-check fixtures/ --verify-expected expected-results.json
```

## Options

| Flag | Default | Description |
| :--- | :--- | :--- |
| `--format <text\|json\|sarif\|markdown>` | `text` | Report output format |
| `--output <file>` | stdout | Write output to a file path |
| `--fail-on <fail\|warn\|none>` | `fail` | Minimum severity that triggers exit code `1` |
| `--min-score <0-100>` | — | Fail if any PDF scores below threshold |
| `--ignore-check <id,...>` | — | Comma-separated check IDs to ignore |
| `--max-lowlevel-mb <number>` | `40` | Skip `@cantoo/pdf-lib` deep inspection above file size (MB) |
| `--verify-expected <path>` | — | Verify exact parity against `expected-results.json` |
| `--quiet` | `false` | Suppress passing files in `text` mode |

Exit codes: `0` pass, `1` gate/verification failure, `2` usage or I/O error.

## 13 Deterministic Checks

| Check ID | Name | Standard Reference |
| :--- | :--- | :--- |
| `tagged_pdf` | Tagged PDF Structure | ISO 14289-1 §7.1 / WCAG 1.3.1 |
| `scanned_ocr` | Scanned / Image-Only & OCR Detection | WCAG 1.4.5 / Matterhorn 08-001 |
| `document_language` | Document Language (`/Lang`) | ISO 14289-1 §7.2 / WCAG 3.1.1 (PDF16) |
| `document_title` | Document Title & `DisplayDocTitle` | ISO 14289-1 §7.1 / WCAG 2.4.2 (PDF18) |
| `heading_hierarchy` | Heading Hierarchy (`H1`–`H6`) | ISO 14289-1 §7.4.2 / WCAG 1.3.1 (PDF9) |
| `figure_alt_text` | Figure Alternative Text (`/Alt`) | ISO 14289-1 §7.3 / WCAG 1.1.1 (PDF1) |
| `table_headers` | Table Headers (`<TH>` & Scope) | ISO 14289-1 §7.5 / WCAG 1.3.1 (PDF6) |
| `links_annotations` | Links & Form Annotations | ISO 14289-1 §7.18 / WCAG 2.4.4 (PDF11) |
| `page_tab_order` | Page Tab Order (`/Tabs /S`) | ISO 14289-1 §7.18.3 |
| `accessibility_permissions` | Accessibility Permission Flag | ISO 14289-1 §7.16 |
| `bookmarks_outlines` | Bookmarks / Outlines (>9 Pages) | WCAG 2.1 PDF2 / Sec. 508 (Advisory) |
| `font_embedding` | Font Embedding & `ToUnicode` CMap | ISO 14289-1 §7.21 (Partial check) |
| `pdfua_identifier` | PDF/UA XMP Identifier (`pdfuaid:part`) | ISO 14289-1 §5 / ISO 14289-2 |

## GitHub Actions + SARIF Code Scanning Example

```yaml
name: PDF Accessibility Check
on: [push, pull_request]

permissions:
  security-events: write
  contents: read

jobs:
  pdf-a11y:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: paritypdf/paritypdf-check@v1
        with:
          paths: 'docs/pdfs'
          format: sarif
          output: paritypdf.sarif
          fail-on: none
          write-step-summary: 'true'
      - uses: github/codeql-action/upload-sarif@v3
        with:
          sarif_file: paritypdf.sarif
```

## Build from Source

```bash
npm run build
node dist/cli.js --help
```

## Open-Source vs. ParityPDF Web App

This CLI is strictly **read-only** and MIT-licensed. It never modifies PDFs, never requires an account, and never connects to any server. For safe incremental Quick-Fixes with post-fix verification, Screen Reader Reading-Order Preview, White-Label agency reports, and HECVAT 4 / VPAT 2.5 procurement documentation, visit **[paritypdf.com](https://paritypdf.com/)**.
