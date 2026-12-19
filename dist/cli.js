#!/usr/bin/env node
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { auditPdfBytes } from './core/auditor.js';
import { buildSummary, CLI_VERSION, formatJson, formatMarkdown, formatSarif, formatText, } from './formatters.js';
import { verifyExpectedResults } from './verify.js';
const VALID_CHECK_IDS = new Set([
    'tagged_pdf',
    'scanned_ocr',
    'document_language',
    'document_title',
    'heading_hierarchy',
    'figure_alt_text',
    'table_headers',
    'links_annotations',
    'page_tab_order',
    'accessibility_permissions',
    'bookmarks_outlines',
    'font_embedding',
    'pdfua_identifier',
]);
function printHelp() {
    return [
        `paritypdf-check v${CLI_VERSION} — Read-only PDF/UA-1 & ADA Title II CI/CD auditor`,
        '',
        'Usage:',
        '  paritypdf-check <paths...> [options]',
        '',
        'Options:',
        '  --format <text|json|sarif|markdown>   Output format (default: text)',
        '  --output <file>                       Write report to file instead of stdout',
        '  --fail-on <fail|warn|none>            Minimum severity for exit code 1 (default: fail)',
        '  --min-score <0-100>                   Fail if any PDF scores below threshold',
        '  --ignore-check <checkId,...>          Exclude comma-separated check IDs',
        '  --max-lowlevel-mb <number>            Skip deep parse above size in MB (default: 40)',
        '  --verify-expected <path>              Assert exact parity vs expected-results.json',
        '  --quiet                               Only print violations and summary in text mode',
        '  --version                             Show version and exit',
        '  --help                                Show this help and exit',
        '',
        'Exit codes:',
        '  0  All PDFs pass configured gates (or --verify-expected matches 100%)',
        '  1  Accessibility gate failed or expected-results mismatch detected',
        '  2  Invalid arguments, missing path, or zero PDFs discovered',
        '',
        'Zero-upload Quick-Fix ZIP & ADA Title II CSV reports: https://paritypdf.com/',
        '',
    ].join('\n');
}
function parseCliArgs(argv) {
    const parsed = {
        paths: [],
        format: 'text',
        output: null,
        failOn: 'fail',
        minScore: null,
        ignoreChecks: [],
        maxLowLevelMb: 40,
        verifyExpected: null,
        quiet: false,
        help: false,
        version: false,
    };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--help' || arg === '-h') {
            parsed.help = true;
        }
        else if (arg === '--version' || arg === '-v') {
            parsed.version = true;
        }
        else if (arg === '--quiet' || arg === '-q') {
            parsed.quiet = true;
        }
        else if (arg === '--format') {
            const val = argv[++i];
            if (val !== 'text' && val !== 'json' && val !== 'sarif' && val !== 'markdown') {
                throw new Error(`Invalid --format value: ${val ?? '(missing)'}`);
            }
            parsed.format = val;
        }
        else if (arg === '--output' || arg === '-o') {
            const val = argv[++i];
            if (!val)
                throw new Error('Missing file path for --output');
            parsed.output = val;
        }
        else if (arg === '--fail-on') {
            const val = argv[++i];
            if (val !== 'fail' && val !== 'warn' && val !== 'none') {
                throw new Error(`Invalid --fail-on value: ${val ?? '(missing)'}`);
            }
            parsed.failOn = val;
        }
        else if (arg === '--min-score') {
            const val = Number(argv[++i]);
            if (!Number.isFinite(val) || val < 0 || val > 100) {
                throw new Error('--min-score must be a number between 0 and 100');
            }
            parsed.minScore = val;
        }
        else if (arg === '--max-lowlevel-mb') {
            const val = Number(argv[++i]);
            if (!Number.isFinite(val) || val <= 0) {
                throw new Error('--max-lowlevel-mb must be a positive number');
            }
            parsed.maxLowLevelMb = val;
        }
        else if (arg === '--ignore-check') {
            const raw = argv[++i];
            if (!raw)
                throw new Error('Missing comma-separated check IDs for --ignore-check');
            for (const token of raw.split(',')) {
                const id = token.trim();
                if (!id)
                    continue;
                if (!VALID_CHECK_IDS.has(id)) {
                    throw new Error(`Unknown check ID in --ignore-check: ${id}`);
                }
                parsed.ignoreChecks.push(id);
            }
        }
        else if (arg === '--verify-expected') {
            const val = argv[++i];
            if (!val)
                throw new Error('Missing JSON path for --verify-expected');
            parsed.verifyExpected = val;
        }
        else if (arg === '--') {
            parsed.paths.push(...argv.slice(i + 1));
            break;
        }
        else if (arg.startsWith('-')) {
            throw new Error(`Unknown option: ${arg}`);
        }
        else {
            parsed.paths.push(arg);
        }
    }
    return parsed;
}
function collectPdfFiles(inputPaths, cwd) {
    const seen = new Set();
    const discovered = [];
    const visit = (absTarget) => {
        const stat = statSync(absTarget);
        if (stat.isDirectory()) {
            const entries = readdirSync(absTarget, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
            for (const entry of entries) {
                visit(join(absTarget, entry.name));
            }
            return;
        }
        if (stat.isFile() && extname(absTarget).toLowerCase() === '.pdf') {
            if (!seen.has(absTarget)) {
                seen.add(absTarget);
                const rel = relative(cwd, absTarget) || basename(absTarget);
                discovered.push({ absPath: absTarget, relPath: rel.replace(/\\/g, '/') });
            }
        }
    };
    for (const p of inputPaths) {
        const abs = resolve(cwd, p);
        if (!existsSync(abs)) {
            throw new Error(`Path not found: ${p}`);
        }
        visit(abs);
    }
    return discovered.sort((a, b) => a.relPath.localeCompare(b.relPath));
}
async function main() {
    let args;
    try {
        args = parseCliArgs(process.argv.slice(2));
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        process.stderr.write(`Error: ${msg}\nRun with --help for usage.\n`);
        process.exitCode = 2;
        return;
    }
    if (args.help) {
        process.stdout.write(printHelp());
        return;
    }
    if (args.version) {
        process.stdout.write(`${CLI_VERSION}\n`);
        return;
    }
    if (args.paths.length === 0) {
        process.stderr.write('Error: provide at least one PDF file or directory.\nRun with --help for usage.\n');
        process.exitCode = 2;
        return;
    }
    const cwd = process.cwd();
    let pdfFiles;
    try {
        pdfFiles = collectPdfFiles(args.paths, cwd);
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        process.stderr.write(`Error: ${msg}\n`);
        process.exitCode = 2;
        return;
    }
    if (pdfFiles.length === 0) {
        process.stderr.write('Error: no PDF files found in the specified path(s).\n');
        process.exitCode = 2;
        return;
    }
    const maxLowLevelBytes = Math.round(args.maxLowLevelMb * 1024 * 1024);
    const results = [];
    for (const file of pdfFiles) {
        const raw = readFileSync(file.absPath);
        const bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
        const res = await auditPdfBytes(bytes, {
            fileName: basename(file.absPath),
            relativePath: file.relPath,
            fileSizeBytes: bytes.byteLength,
            maxLowLevelBytes,
        });
        results.push(res);
    }
    const summary = buildSummary(results, args.ignoreChecks);
    let outputText;
    if (args.format === 'json') {
        outputText = formatJson(results, summary);
    }
    else if (args.format === 'sarif') {
        outputText = formatSarif(results, args.ignoreChecks);
    }
    else if (args.format === 'markdown') {
        outputText = formatMarkdown(results, summary);
    }
    else {
        outputText = formatText(results, summary, args.quiet);
    }
    if (args.output) {
        const outAbs = resolve(cwd, args.output);
        mkdirSync(dirname(outAbs), { recursive: true });
        writeFileSync(outAbs, outputText, 'utf-8');
    }
    else {
        process.stdout.write(outputText);
    }
    if (args.verifyExpected) {
        const expAbs = resolve(cwd, args.verifyExpected);
        if (!existsSync(expAbs)) {
            process.stderr.write(`Error: expected-results file not found: ${args.verifyExpected}\n`);
            process.exitCode = 2;
            return;
        }
        const expected = JSON.parse(readFileSync(expAbs, 'utf-8'));
        const verification = verifyExpectedResults(results, expected);
        if (!verification.passed) {
            process.stderr.write(`Verification FAILED (${verification.matchedCount}/${verification.totalExpected} matched):\n` +
                verification.mismatches.map((m) => `  - ${m}`).join('\n') +
                '\n');
            process.exitCode = 1;
            return;
        }
        process.stderr.write(`Verification PASSED: ${verification.matchedCount}/${verification.totalExpected} fixtures matched exactly.\n`);
        process.exitCode = 0;
        return;
    }
    const ignoredSet = new Set(args.ignoreChecks);
    let failedGate = false;
    if (args.failOn === 'fail' && summary.failedChecksTotal > 0) {
        failedGate = true;
    }
    else if (args.failOn === 'warn' &&
        (summary.failedChecksTotal > 0 || summary.warningChecksTotal > 0)) {
        failedGate = true;
    }
    if (args.minScore !== null) {
        for (const r of results) {
            const hasScoreBelow = r.score < args.minScore;
            if (hasScoreBelow && r.checks.some((c) => !ignoredSet.has(c.id))) {
                failedGate = true;
                break;
            }
        }
    }
    process.exitCode = failedGate ? 1 : 0;
}
main().catch((err) => {
    const msg = err instanceof Error ? err.stack ?? err.message : String(err);
    process.stderr.write(`Fatal error: ${msg}\n`);
    process.exitCode = 2;
});
