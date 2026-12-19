export declare const COMMON_BCP47_LANGUAGES: Array<{
    code: string;
    label: string;
}>;
export declare function isValidBcp47(tag: string | null | undefined): boolean;
export declare function normalizeBcp47(tag: string): string;
export declare function suggestBcp47Fix(raw: string | null | undefined): string | null;
