/**
 * Strict BCP 47 language tag validator for PDF `/Catalog -> /Lang`.
 * Rejects common broken generator outputs like `"English"`, `"en_US"`, `"123"`, or `""`.
 */
const BCP47_REGEX = /^(?:[a-z]{2,3}(?:-[a-z]{3}){0,3}|[a-z]{4}|[a-z]{5,8})(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|[0-9]{3}))?(?:-(?:[a-z0-9]{5,8}|[0-9][a-z0-9]{3}))*(?:-[a-wy-z0-9](?:-[a-z0-9]{2,8})+)*(?:-x(?:-[a-z0-9]{1,8})+)?$/i;
const KNOWN_LANGUAGE_NAMES = {
    english: 'en-US',
    'us english': 'en-US',
    'uk english': 'en-GB',
    'british english': 'en-GB',
    spanish: 'es-ES',
    espanol: 'es-ES',
    español: 'es-ES',
    french: 'fr-FR',
    german: 'de-DE',
    italian: 'it-IT',
    portuguese: 'pt-PT',
    dutch: 'nl-NL',
    polish: 'pl-PL',
    chinese: 'zh-Hans',
    japanese: 'ja-JP',
    korean: 'ko-KR',
};
export const COMMON_BCP47_LANGUAGES = [
    { code: 'en-US', label: 'English (United States) — en-US' },
    { code: 'en-GB', label: 'English (United Kingdom) — en-GB' },
    { code: 'en-CA', label: 'English (Canada) — en-CA' },
    { code: 'en-AU', label: 'English (Australia) — en-AU' },
    { code: 'es-US', label: 'Spanish (United States) — es-US' },
    { code: 'es-ES', label: 'Spanish (Spain) — es-ES' },
    { code: 'fr-FR', label: 'French (France) — fr-FR' },
    { code: 'fr-CA', label: 'French (Canada) — fr-CA' },
    { code: 'de-DE', label: 'German (Germany) — de-DE' },
    { code: 'it-IT', label: 'Italian (Italy) — it-IT' },
    { code: 'nl-NL', label: 'Dutch (Netherlands) — nl-NL' },
    { code: 'pt-PT', label: 'Portuguese (Portugal) — pt-PT' },
    { code: 'zh-Hans', label: 'Chinese (Simplified) — zh-Hans' },
];
export function isValidBcp47(tag) {
    if (!tag)
        return false;
    const trimmed = tag.trim();
    if (!trimmed || trimmed.includes('_') || /\s/.test(trimmed))
        return false;
    // Reject bare numeric strings or overly short 1-char tags.
    if (trimmed.length < 2 || /^[0-9]+$/.test(trimmed))
        return false;
    // Enforce canonical primary subtag length (2-3 letter ISO 639 code) for practical PDF/UA tags
    const parts = trimmed.split('-');
    const primary = parts[0];
    if (!/^[a-zA-Z]{2,3}$/.test(primary))
        return false;
    // Reject uncanonical multi-word language names or random tokens like "eng1"
    if (!BCP47_REGEX.test(trimmed))
        return false;
    // If 2nd subtag exists, validate script (4 alpha), region (2 alpha or 3 digit), or variant (5-8 alnum)
    for (let i = 1; i < parts.length; i++) {
        const part = parts[i];
        if (!part)
            return false;
        if (part === 'x' || part === 'X')
            break;
        const isScript = /^[a-zA-Z]{4}$/.test(part);
        const isRegion = /^[a-zA-Z]{2}$/.test(part) || /^[0-9]{3}$/.test(part);
        const isVariant = /^[a-zA-Z0-9]{5,8}$/.test(part) || /^[0-9][a-zA-Z0-9]{3}$/.test(part);
        if (!isScript && !isRegion && !isVariant)
            return false;
    }
    return true;
}
export function normalizeBcp47(tag) {
    const parts = tag.trim().split('-');
    return parts
        .map((part, idx) => {
        if (idx === 0)
            return part.toLowerCase();
        if (part.length === 4 && /^[a-zA-Z]+$/.test(part)) {
            return part[0].toUpperCase() + part.slice(1).toLowerCase();
        }
        if (part.length === 2 && /^[a-zA-Z]+$/.test(part)) {
            return part.toUpperCase();
        }
        return part.toLowerCase();
    })
        .join('-');
}
export function suggestBcp47Fix(raw) {
    if (!raw)
        return null;
    const trimmed = raw.trim();
    if (!trimmed)
        return null;
    const lower = trimmed.toLowerCase();
    if (KNOWN_LANGUAGE_NAMES[lower]) {
        return KNOWN_LANGUAGE_NAMES[lower];
    }
    const hyphenated = trimmed.replace(/_/g, '-');
    if (isValidBcp47(hyphenated)) {
        return normalizeBcp47(hyphenated);
    }
    return null;
}
