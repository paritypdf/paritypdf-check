export function verifyExpectedResults(actualResults, expected) {
    const byFileName = new Map();
    for (const r of actualResults) {
        byFileName.set(r.fileName, r);
    }
    const mismatches = [];
    let matchedCount = 0;
    for (const exp of expected.fixtures) {
        const actual = byFileName.get(exp.fileName);
        if (!actual) {
            mismatches.push(`${exp.fileName}: missing from audited files`);
            continue;
        }
        const diffs = [];
        if (actual.classification !== exp.classification) {
            diffs.push(`classification expected=${exp.classification} actual=${actual.classification}`);
        }
        if (actual.score !== exp.score) {
            diffs.push(`score expected=${exp.score} actual=${actual.score}`);
        }
        if (actual.quickFixEligible !== exp.quickFixEligible) {
            diffs.push(`quickFixEligible expected=${exp.quickFixEligible} actual=${actual.quickFixEligible}`);
        }
        const safetyKeys = [
            'isSigned',
            'isEncrypted',
            'isXfa',
            'isPdfA',
        ];
        for (const key of safetyKeys) {
            if (actual.safetyFlags[key] !== exp.safetyFlags[key]) {
                diffs.push(`safetyFlags.${key} expected=${exp.safetyFlags[key]} actual=${actual.safetyFlags[key]}`);
            }
        }
        const expSkip = [...exp.safetyFlags.skipReasons].sort().join(',');
        const actSkip = [...actual.safetyFlags.skipReasons].sort().join(',');
        if (actSkip !== expSkip) {
            diffs.push(`safetyFlags.skipReasons expected=[${expSkip}] actual=[${actSkip}]`);
        }
        const actualChecks = Object.fromEntries(actual.checks.map((c) => [c.id, c.status]));
        for (const [checkId, expStatus] of Object.entries(exp.checks)) {
            if (actualChecks[checkId] !== expStatus) {
                diffs.push(`checks.${checkId} expected=${expStatus} actual=${actualChecks[checkId] ?? 'missing'}`);
            }
        }
        if (diffs.length > 0) {
            mismatches.push(`${exp.fileName}: ${diffs.join('; ')}`);
        }
        else {
            matchedCount += 1;
        }
    }
    return {
        passed: mismatches.length === 0,
        matchedCount,
        totalExpected: expected.fixtures.length,
        mismatches,
    };
}
