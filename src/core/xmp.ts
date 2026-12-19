export interface ParsedXmpMetadata {
  hasXmp: boolean;
  dcTitle: string | null;
  pdfUaPart: string | null;
  pdfAPart: string | null;
}

const XPACKET_BEGIN = '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>';
const XPACKET_END = '<?xpacket end="w"?>';

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function unescapeXml(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

export function parseXmpMetadata(xml: string | null | undefined): ParsedXmpMetadata {
  if (!xml || !xml.trim()) {
    return { hasXmp: false, dcTitle: null, pdfUaPart: null, pdfAPart: null };
  }

  // Extract <dc:title> ... <rdf:li ...>Title</rdf:li> ... </dc:title>
  let dcTitle: string | null = null;
  const dcTitleBlockMatch = xml.match(/<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/i);
  if (dcTitleBlockMatch) {
    const inner = dcTitleBlockMatch[1];
    const xDefaultLi = inner.match(
      /<rdf:li\b[^>]*xml:lang=["']x-default["'][^>]*>([\s\S]*?)<\/rdf:li>/i,
    );
    const anyLi = inner.match(/<rdf:li\b[^>]*>([\s\S]*?)<\/rdf:li>/i);
    const rawTitle = xDefaultLi?.[1] ?? anyLi?.[1] ?? '';
    const cleaned = unescapeXml(rawTitle).trim();
    dcTitle = cleaned || null;
  } else {
    // Also support attribute-form dc:title="..." if produced by non-standard tools
    const attrTitleMatch = xml.match(/\bdc:title=["']([^"']*)["']/i);
    if (attrTitleMatch?.[1]) {
      dcTitle = unescapeXml(attrTitleMatch[1]).trim() || null;
    }
  }

  // Extract pdfuaid:part (element or attribute)
  let pdfUaPart: string | null = null;
  const uaElemMatch = xml.match(/<pdfuaid:part\b[^>]*>([^<]+)<\/pdfuaid:part>/i);
  const uaAttrMatch = xml.match(/\bpdfuaid:part=["']([^"']+)["']/i);
  const rawUa = (uaElemMatch?.[1] ?? uaAttrMatch?.[1] ?? '').trim();
  if (rawUa) pdfUaPart = rawUa;

  // Extract pdfaid:part (PDF/A conformance indicator)
  let pdfAPart: string | null = null;
  const aElemMatch = xml.match(/<pdfaid:part\b[^>]*>([^<]+)<\/pdfaid:part>/i);
  const aAttrMatch = xml.match(/\bpdfaid:part=["']([^"']+)["']/i);
  const rawA = (aElemMatch?.[1] ?? aAttrMatch?.[1] ?? '').trim();
  if (rawA) pdfAPart = rawA;

  return {
    hasXmp: true,
    dcTitle,
    pdfUaPart,
    pdfAPart,
  };
}

/**
 * Updates or inserts <dc:title> in an existing XMP XML packet while preserving all
 * existing namespaces and RDF nodes (e.g., pdfaid, pdfuaid, dc:creator, xmp:*).
 * Returns raw UTF-8 bytes so callers write an UNCOMPRESSED /Metadata stream.
 */
export function upsertXmpDcTitle(existingXml: string | null | undefined, newTitle: string): Uint8Array {
  const escaped = escapeXml(newTitle.trim());
  const titleBlock = `<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${escaped}</rdf:li></rdf:Alt></dc:title>`;

  if (!existingXml || !existingXml.trim() || !/<rdf:RDF\b/i.test(existingXml)) {
    const packet = [
      XPACKET_BEGIN,
      '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
      '  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
      '    <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">',
      `      ${titleBlock}`,
      '    </rdf:Description>',
      '  </rdf:RDF>',
      '</x:xmpmeta>',
      XPACKET_END,
    ].join('\n');
    return new TextEncoder().encode(packet);
  }

  let updated = existingXml.trim();
  // Remove obsolete attribute-form dc:title="..." so element <dc:title> is canonical
  updated = updated.replace(/\s+\bdc:title=["'][^"']*["']/gi, '');

  // Mutate in place while using function callbacks so `$` / `$&` in titles never trigger JS replace tokens.
  if (/<dc:title\b[^>]*>[\s\S]*?<\/dc:title>/i.test(updated)) {
    updated = updated.replace(/<dc:title\b[^>]*>[\s\S]*?<\/dc:title>/i, () => titleBlock);
  } else if (/<dc:title\s*\/>/i.test(updated)) {
    updated = updated.replace(/<dc:title\s*\/>/i, () => titleBlock);
  } else if (/<rdf:Description\b[^>]*xmlns:dc=[^>]*\/>/i.test(updated)) {
    updated = updated.replace(
      /<rdf:Description\b([^>]*xmlns:dc=[^>]*?)\s*\/>/i,
      (_m, attrs: string) => `<rdf:Description${attrs}>\n      ${titleBlock}\n    </rdf:Description>`,
    );
  } else if (/<rdf:Description\b[^>]*xmlns:dc=/i.test(updated)) {
    updated = updated.replace(
      /(<rdf:Description\b[^>]*xmlns:dc=[^>]*>)/i,
      (_m, openTag: string) => `${openTag}\n      ${titleBlock}`,
    );
  } else if (/<\/rdf:RDF>/i.test(updated)) {
    const newDescription = [
      '    <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">',
      `      ${titleBlock}`,
      '    </rdf:Description>',
    ].join('\n');
    updated = updated.replace(/<\/rdf:RDF>/i, () => `${newDescription}\n  </rdf:RDF>`);
  }

  if (!updated.includes('<?xpacket begin=')) {
    updated = `${XPACKET_BEGIN}\n${updated}`;
  }
  if (!updated.includes('<?xpacket end=')) {
    updated = `${updated}\n${XPACKET_END}`;
  }

  return new TextEncoder().encode(updated);
}
