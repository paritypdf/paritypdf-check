export interface ParsedXmpMetadata {
    hasXmp: boolean;
    dcTitle: string | null;
    pdfUaPart: string | null;
    pdfAPart: string | null;
}
export declare function escapeXml(value: string): string;
export declare function unescapeXml(value: string): string;
export declare function parseXmpMetadata(xml: string | null | undefined): ParsedXmpMetadata;
/**
 * Updates or inserts <dc:title> in an existing XMP XML packet while preserving all
 * existing namespaces and RDF nodes (e.g., pdfaid, pdfuaid, dc:creator, xmp:*).
 * Returns raw UTF-8 bytes so callers write an UNCOMPRESSED /Metadata stream.
 */
export declare function upsertXmpDcTitle(existingXml: string | null | undefined, newTitle: string): Uint8Array;
