import { PDFArray, PDFBool, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, PDFString, } from '@cantoo/pdf-lib';
import { unzlibSync } from 'fflate';
import { isValidBcp47 } from './bcp47.js';
import { computeAuditScore, estimateRemediationBudget } from './estimator.js';
import { openPdfjsDocumentFromBytes, openPdfjsDocumentFromFile } from './pdfjs-loader.js';
import { parseXmpMetadata } from './xmp.js';
const STANDARD_14_NAMES = new Set([
    'Courier',
    'Courier-Bold',
    'Courier-Oblique',
    'Courier-BoldOblique',
    'Helvetica',
    'Helvetica-Bold',
    'Helvetica-Oblique',
    'Helvetica-BoldOblique',
    'Times-Roman',
    'Times-Bold',
    'Times-Italic',
    'Times-BoldItalic',
    'Symbol',
    'ZapfDingbats',
]);
function readPdfTextValue(obj) {
    if (!obj)
        return null;
    if (obj instanceof PDFString || obj instanceof PDFHexString) {
        return obj.decodeText();
    }
    if (obj instanceof PDFName) {
        return obj.decodeText();
    }
    return null;
}
function decodeStreamBytes(stream, context) {
    try {
        if (stream instanceof PDFRawStream) {
            const raw = stream.contents;
            let filterObj = stream.dict.get(PDFName.of('Filter'));
            if (context && filterObj) {
                filterObj = context.lookup(filterObj);
            }
            let filterName = null;
            if (filterObj instanceof PDFName) {
                filterName = filterObj.decodeText();
            }
            else if (filterObj instanceof PDFArray && filterObj.size() === 1) {
                const first = context ? context.lookup(filterObj.get(0)) : filterObj.get(0);
                if (first instanceof PDFName) {
                    filterName = first.decodeText();
                }
            }
            if (filterName === 'FlateDecode') {
                return unzlibSync(raw);
            }
            if (!filterName) {
                return raw;
            }
        }
    }
    catch {
        return null;
    }
    return null;
}
function looksLikeFilenameTitle(title, fileName) {
    if (!title)
        return false;
    const trimmed = title.trim();
    if (!trimmed)
        return true;
    if (/\.pdf$/i.test(trimmed))
        return true;
    if (/^(Microsoft Word|Untitled|Document\d*|PowerPoint Presentation|Excel)/i.test(trimmed)) {
        return true;
    }
    const base = fileName.replace(/\.pdf$/i, '').trim().toLowerCase();
    return base.length > 3 && trimmed.toLowerCase() === base;
}
function isSuspiciousAltText(alt) {
    const trimmed = alt.trim();
    if (!trimmed)
        return true;
    return (/\.(png|jpe?g|gif|svg|webp|bmp|tiff?)$/i.test(trimmed) ||
        /^(image|img|figure|picture|photo|graphic)\s*\d*$/i.test(trimmed));
}
function resolveRole(rawRole, roleMap) {
    let current = rawRole;
    const seen = new Set();
    while (roleMap.has(current) && !seen.has(current)) {
        seen.add(current);
        current = roleMap.get(current);
    }
    return current;
}
function parseCreationYear(rawDate) {
    if (!rawDate)
        return null;
    const match = rawDate.match(/(?:D:)?(19\d{2}|20\d{2})/);
    if (!match)
        return null;
    return Number(match[1]);
}
function inspectLowLevelPdf(pdfDoc) {
    const context = pdfDoc.context;
    const catalog = pdfDoc.catalog;
    const isEncrypted = Boolean(context.trailerInfo.Encrypt) || pdfDoc.isEncrypted;
    // Check MarkInfo
    const markInfoObj = context.lookupMaybe(catalog.get(PDFName.of('MarkInfo')), PDFDict);
    const hasMarkInfo = Boolean(markInfoObj);
    const markedObj = markInfoObj ? context.lookup(markInfoObj.get(PDFName.of('Marked'))) : undefined;
    const suspectsObj = markInfoObj
        ? context.lookup(markInfoObj.get(PDFName.of('Suspects')))
        : undefined;
    const markedFlag = markedObj instanceof PDFBool ? markedObj.asBoolean() : false;
    const suspectsFlag = suspectsObj instanceof PDFBool ? suspectsObj.asBoolean() : false;
    // Lang
    const langObj = context.lookup(catalog.get(PDFName.of('Lang')));
    const lang = readPdfTextValue(langObj);
    // Info Title
    const infoTitle = pdfDoc.getTitle()?.trim() || null;
    // ViewerPreferences -> DisplayDocTitle
    const vp = catalog.getViewerPreferences();
    const displayDocTitle = vp ? vp.getDisplayDocTitle() : false;
    // Raw XMP XML
    let rawXmpXml = null;
    const metadataStream = context.lookupMaybe(catalog.get(PDFName.of('Metadata')), PDFStream);
    if (metadataStream) {
        const decoded = decodeStreamBytes(metadataStream, context);
        if (decoded) {
            rawXmpXml = new TextDecoder('utf-8', { fatal: false }).decode(decoded);
        }
    }
    // Signature & XFA detection
    let isSigned = false;
    let isXfa = false;
    let hasForms = false;
    const permsDict = context.lookupMaybe(catalog.get(PDFName.of('Perms')), PDFDict);
    if (permsDict?.get(PDFName.of('DocMDP')) || permsDict?.get(PDFName.of('UR3'))) {
        isSigned = true;
    }
    if (catalog.get(PDFName.of('DSS'))) {
        isSigned = true;
    }
    const acroFormDict = context.lookupMaybe(catalog.get(PDFName.of('AcroForm')), PDFDict);
    if (acroFormDict) {
        if (acroFormDict.get(PDFName.of('XFA'))) {
            isXfa = true;
        }
        const sigFlagsNum = context.lookup(acroFormDict.get(PDFName.of('SigFlags')));
        if (sigFlagsNum instanceof PDFNumber && (sigFlagsNum.asNumber() & 1) !== 0) {
            isSigned = true;
        }
        const seenFields = new Set();
        const scanFieldArray = (arr, depth = 0) => {
            if (!arr || depth > 25)
                return;
            for (let i = 0; i < arr.size(); i++) {
                const fieldDict = context.lookupMaybe(arr.get(i), PDFDict);
                if (!fieldDict || seenFields.has(fieldDict))
                    continue;
                seenFields.add(fieldDict);
                const ft = readPdfTextValue(context.lookup(fieldDict.get(PDFName.of('FT'))));
                if (ft === 'Sig' && fieldDict.get(PDFName.of('V'))) {
                    isSigned = true;
                }
                const kids = context.lookupMaybe(fieldDict.get(PDFName.of('Kids')), PDFArray);
                if (kids)
                    scanFieldArray(kids, depth + 1);
            }
        };
        const fieldsArr = context.lookupMaybe(acroFormDict.get(PDFName.of('Fields')), PDFArray);
        if (fieldsArr && fieldsArr.size() > 0) {
            hasForms = true;
            scanFieldArray(fieldsArr);
        }
    }
    // Pages inspection: /Tabs, annotations (links/widgets & signatures), and Fonts
    const pages = pdfDoc.getPages();
    const pagesWithoutTabsS = [];
    const pagesWithAnnotsWithoutTabsS = [];
    const seenFontRefs = new Set();
    const unembeddedFonts = [];
    const missingToUnicode = [];
    let totalFonts = 0;
    let totalLinks = 0;
    let linksMissingStructOrAlt = 0;
    let widgetsMissingFormOrTooltip = 0;
    const inspectFontDict = (fontDict, refKey) => {
        if (refKey) {
            if (seenFontRefs.has(refKey))
                return;
            seenFontRefs.add(refKey);
        }
        totalFonts++;
        const subtype = readPdfTextValue(context.lookup(fontDict.get(PDFName.of('Subtype')))) ?? '';
        const baseFont = readPdfTextValue(context.lookup(fontDict.get(PDFName.of('BaseFont')))) ?? 'UnnamedFont';
        if (subtype === 'Type3') {
            const toUnicode = context.lookup(fontDict.get(PDFName.of('ToUnicode')));
            if (!toUnicode) {
                missingToUnicode.push(baseFont);
            }
            return;
        }
        if (subtype === 'Type0') {
            const toUnicode = context.lookup(fontDict.get(PDFName.of('ToUnicode')));
            if (!toUnicode) {
                missingToUnicode.push(baseFont);
            }
            const descArr = context.lookupMaybe(fontDict.get(PDFName.of('DescendantFonts')), PDFArray);
            if (descArr && descArr.size() > 0) {
                const descFont = context.lookupMaybe(descArr.get(0), PDFDict);
                const descDescriptor = descFont
                    ? context.lookupMaybe(descFont.get(PDFName.of('FontDescriptor')), PDFDict)
                    : undefined;
                const hasFontFile = Boolean(descDescriptor &&
                    (descDescriptor.get(PDFName.of('FontFile')) ||
                        descDescriptor.get(PDFName.of('FontFile2')) ||
                        descDescriptor.get(PDFName.of('FontFile3'))));
                if (!hasFontFile) {
                    unembeddedFonts.push(baseFont);
                }
            }
            return;
        }
        // Type1 / TrueType / MMType1
        const descriptor = context.lookupMaybe(fontDict.get(PDFName.of('FontDescriptor')), PDFDict);
        const hasEmbeddedProgram = Boolean(descriptor &&
            (descriptor.get(PDFName.of('FontFile')) ||
                descriptor.get(PDFName.of('FontFile2')) ||
                descriptor.get(PDFName.of('FontFile3'))));
        const bareName = baseFont.includes('+') ? baseFont.split('+')[1] : baseFont;
        if (!hasEmbeddedProgram) {
            const label = STANDARD_14_NAMES.has(bareName)
                ? `${bareName} (Standard 14 unembedded)`
                : baseFont;
            unembeddedFonts.push(label);
        }
        const hasToUnicode = Boolean(context.lookup(fontDict.get(PDFName.of('ToUnicode'))));
        const encoding = context.lookup(fontDict.get(PDFName.of('Encoding')));
        if (!hasToUnicode && !encoding && !STANDARD_14_NAMES.has(bareName)) {
            missingToUnicode.push(baseFont);
        }
    };
    const visitedResources = new Set();
    const inspectResources = (resources) => {
        if (!resources || visitedResources.has(resources))
            return;
        visitedResources.add(resources);
        const fontMap = context.lookupMaybe(resources.get(PDFName.of('Font')), PDFDict);
        if (fontMap) {
            for (const [, val] of fontMap.entries()) {
                const refKey = val instanceof PDFRef ? val.toString() : undefined;
                const fontDict = context.lookupMaybe(val, PDFDict);
                if (fontDict) {
                    inspectFontDict(fontDict, refKey);
                }
            }
        }
        const xObjectMap = context.lookupMaybe(resources.get(PDFName.of('XObject')), PDFDict);
        if (xObjectMap) {
            for (const [, val] of xObjectMap.entries()) {
                const stream = context.lookupMaybe(val, PDFStream);
                if (!stream)
                    continue;
                const sub = readPdfTextValue(context.lookup(stream.dict.get(PDFName.of('Subtype'))));
                if (sub === 'Form') {
                    const nestedRes = context.lookupMaybe(stream.dict.get(PDFName.of('Resources')), PDFDict);
                    inspectResources(nestedRes);
                }
            }
        }
    };
    // StructTreeRoot & ParentTree preparation
    const structTreeRoot = context.lookupMaybe(catalog.get(PDFName.of('StructTreeRoot')), PDFDict);
    const hasStructTreeRoot = Boolean(structTreeRoot);
    // Build ParentTree lookup map (StructParent integer -> PDFDict of enclosing StructElem)
    const parentTreeMap = new Map();
    if (structTreeRoot) {
        const parentTreeDict = context.lookupMaybe(structTreeRoot.get(PDFName.of('ParentTree')), PDFDict);
        const collectNumberTree = (node, depth = 0) => {
            if (!node || depth > 25)
                return;
            const nums = context.lookupMaybe(node.get(PDFName.of('Nums')), PDFArray);
            if (nums) {
                for (let i = 0; i + 1 < nums.size(); i += 2) {
                    const keyObj = context.lookup(nums.get(i));
                    const valObj = context.lookupMaybe(nums.get(i + 1), PDFDict);
                    if (keyObj instanceof PDFNumber && valObj) {
                        parentTreeMap.set(keyObj.asNumber(), valObj);
                    }
                }
            }
            const kids = context.lookupMaybe(node.get(PDFName.of('Kids')), PDFArray);
            if (kids) {
                for (let i = 0; i < kids.size(); i++) {
                    collectNumberTree(context.lookupMaybe(kids.get(i), PDFDict), depth + 1);
                }
            }
        };
        collectNumberTree(parentTreeDict);
    }
    // RoleMap & ClassMap
    const roleMap = new Map();
    const classMap = new Map();
    if (structTreeRoot) {
        const rmDict = context.lookupMaybe(structTreeRoot.get(PDFName.of('RoleMap')), PDFDict);
        if (rmDict) {
            for (const [k, v] of rmDict.entries()) {
                const mapped = readPdfTextValue(context.lookup(v));
                if (mapped)
                    roleMap.set(k.decodeText(), mapped);
            }
        }
        const cmDict = context.lookupMaybe(structTreeRoot.get(PDFName.of('ClassMap')), PDFDict);
        if (cmDict) {
            for (const [k, v] of cmDict.entries()) {
                const attrDict = context.lookupMaybe(v, PDFDict);
                if (attrDict)
                    classMap.set(k.decodeText(), attrDict);
            }
        }
    }
    pages.forEach((page, pageIdx) => {
        const pageNum = pageIdx + 1;
        const tabsVal = readPdfTextValue(context.lookup(page.node.get(PDFName.of('Tabs'))));
        const annotsArr = context.lookupMaybe(page.node.get(PDFName.of('Annots')), PDFArray);
        let visibleAnnotCount = 0;
        if (annotsArr) {
            for (let i = 0; i < annotsArr.size(); i++) {
                const annot = context.lookupMaybe(annotsArr.get(i), PDFDict);
                if (!annot)
                    continue;
                // Ignore hidden annotations (F flag bit 2 = 2)
                const fObj = context.lookup(annot.get(PDFName.of('F')));
                const fFlags = fObj instanceof PDFNumber ? fObj.asNumber() : 0;
                if ((fFlags & 2) !== 0)
                    continue;
                visibleAnnotCount++;
                const subtype = readPdfTextValue(context.lookup(annot.get(PDFName.of('Subtype'))));
                const parentDict = context.lookupMaybe(annot.get(PDFName.of('Parent')), PDFDict);
                const ft = readPdfTextValue(context.lookup(annot.get(PDFName.of('FT')) ?? parentDict?.get(PDFName.of('FT'))));
                if (ft === 'Sig' && (annot.get(PDFName.of('V')) ?? parentDict?.get(PDFName.of('V')))) {
                    isSigned = true;
                }
                if (subtype === 'Link') {
                    totalLinks++;
                    const spObj = context.lookup(annot.get(PDFName.of('StructParent')));
                    const spNum = spObj instanceof PDFNumber ? spObj.asNumber() : null;
                    const parentElem = spNum !== null ? parentTreeMap.get(spNum) : undefined;
                    const parentRoleRaw = parentElem
                        ? readPdfTextValue(context.lookup(parentElem.get(PDFName.of('S'))))
                        : null;
                    const parentRole = parentRoleRaw ? resolveRole(parentRoleRaw, roleMap) : null;
                    const contents = readPdfTextValue(context.lookup(annot.get(PDFName.of('Contents'))));
                    const parentAlt = parentElem
                        ? readPdfTextValue(context.lookup(parentElem.get(PDFName.of('Alt'))))
                        : null;
                    const hasValidTag = parentRole === 'Link';
                    const hasDescription = Boolean((contents && contents.trim()) || (parentAlt && parentAlt.trim()));
                    if (!hasValidTag || !hasDescription) {
                        linksMissingStructOrAlt++;
                    }
                }
                else if (subtype === 'Widget') {
                    if (ft !== 'Sig') {
                        hasForms = true;
                        const spObj = context.lookup(annot.get(PDFName.of('StructParent')));
                        const spNum = spObj instanceof PDFNumber ? spObj.asNumber() : null;
                        const parentElem = spNum !== null ? parentTreeMap.get(spNum) : undefined;
                        const parentRoleRaw = parentElem
                            ? readPdfTextValue(context.lookup(parentElem.get(PDFName.of('S'))))
                            : null;
                        const parentRole = parentRoleRaw ? resolveRole(parentRoleRaw, roleMap) : null;
                        const tu = readPdfTextValue(context.lookup(annot.get(PDFName.of('TU')) ?? parentDict?.get(PDFName.of('TU'))));
                        if (parentRole !== 'Form' || !tu || !tu.trim()) {
                            widgetsMissingFormOrTooltip++;
                        }
                    }
                }
            }
        }
        if (tabsVal !== 'S') {
            pagesWithoutTabsS.push(pageNum);
            if (visibleAnnotCount > 0) {
                pagesWithAnnotsWithoutTabsS.push(pageNum);
            }
        }
        const resources = page.node.Resources();
        inspectResources(resources);
    });
    // Walk full StructTreeRoot in logical reading order
    let structNodeCount = 0;
    let structTreeHasChildren = false;
    const headingLevels = [];
    let mixedGenericH = false;
    let multipleH1Count = 0;
    let totalFigures = 0;
    let missingAlt = 0;
    let suspiciousAlt = 0;
    let totalTables = 0;
    let tablesWithoutTh = 0;
    let thWithoutScopeOrHeaders = 0;
    let totalThCount = 0;
    const getAttrDicts = (elem) => {
        const out = [];
        const aObj = context.lookup(elem.get(PDFName.of('A')));
        if (aObj instanceof PDFDict) {
            out.push(aObj);
        }
        else if (aObj instanceof PDFArray) {
            for (let i = 0; i < aObj.size(); i++) {
                const d = context.lookupMaybe(aObj.get(i), PDFDict);
                if (d)
                    out.push(d);
            }
        }
        const cObj = context.lookup(elem.get(PDFName.of('C')));
        if (cObj instanceof PDFName) {
            const mapped = classMap.get(cObj.decodeText());
            if (mapped)
                out.push(mapped);
        }
        else if (cObj instanceof PDFArray) {
            for (let i = 0; i < cObj.size(); i++) {
                const nameObj = context.lookupMaybe(cObj.get(i), PDFName);
                if (nameObj) {
                    const mapped = classMap.get(nameObj.decodeText());
                    if (mapped)
                        out.push(mapped);
                }
            }
        }
        return out;
    };
    const tableStatsStack = [];
    const visitedStructElems = new Set();
    const fallbackReadingOrder = [];
    let fallbackReadingOrderTotal = 0;
    const walkStructElem = (obj, depth = 0) => {
        if (!obj || depth > 120)
            return;
        const resolved = context.lookup(obj);
        if (!resolved)
            return;
        if (resolved instanceof PDFArray) {
            for (let i = 0; i < resolved.size(); i++) {
                walkStructElem(resolved.get(i), depth + 1);
            }
            return;
        }
        if (!(resolved instanceof PDFDict))
            return;
        if (visitedStructElems.has(resolved))
            return;
        visitedStructElems.add(resolved);
        const sRaw = readPdfTextValue(context.lookup(resolved.get(PDFName.of('S'))));
        const role = sRaw ? resolveRole(sRaw, roleMap) : null;
        if (role) {
            structNodeCount++;
            const isReadableLeaf = /^H([1-9]\d*)?$/.test(role) ||
                role === 'P' ||
                role === 'Figure' ||
                role === 'Table' ||
                role === 'LI' ||
                role === 'Lbl' ||
                role === 'LBody' ||
                role === 'Link' ||
                role === 'Caption';
            if (isReadableLeaf) {
                fallbackReadingOrderTotal++;
                if (fallbackReadingOrder.length < 250) {
                    const alt = readPdfTextValue(context.lookup(resolved.get(PDFName.of('Alt')))) ?? undefined;
                    const actualText = readPdfTextValue(context.lookup(resolved.get(PDFName.of('ActualText')))) ?? '';
                    const titleVal = readPdfTextValue(context.lookup(resolved.get(PDFName.of('T')))) ?? '';
                    const text = (actualText || titleVal).replace(/\s+/g, ' ').trim();
                    fallbackReadingOrder.push({
                        role,
                        text: text.slice(0, 220),
                        alt,
                        warning: role === 'Figure' && (!alt || !alt.trim()) ? 'Missing Alt Text' : undefined,
                    });
                }
            }
        }
        if (role === 'H') {
            mixedGenericH = true;
        }
        else if (role && /^H([1-9]\d*)$/.test(role)) {
            const lvl = Number(role.slice(1));
            headingLevels.push(lvl);
            if (lvl === 1)
                multipleH1Count++;
        }
        else if (role === 'Figure') {
            totalFigures++;
            const alt = readPdfTextValue(context.lookup(resolved.get(PDFName.of('Alt'))));
            const actualText = readPdfTextValue(context.lookup(resolved.get(PDFName.of('ActualText'))));
            const candidate = alt ?? actualText;
            if (!candidate || !candidate.trim()) {
                missingAlt++;
            }
            else if (isSuspiciousAltText(candidate)) {
                suspiciousAlt++;
            }
        }
        else if (role === 'Table') {
            totalTables++;
            tableStatsStack.push({ thCount: 0 });
        }
        else if (role === 'TH') {
            totalThCount++;
            if (tableStatsStack.length > 0) {
                tableStatsStack[tableStatsStack.length - 1].thCount++;
            }
            const attrs = getAttrDicts(resolved);
            const hasScopeOrHeaders = attrs.some((attr) => {
                const scope = readPdfTextValue(context.lookup(attr.get(PDFName.of('Scope'))));
                const headers = context.lookup(attr.get(PDFName.of('Headers')));
                return Boolean((scope && (scope === 'Row' || scope === 'Column' || scope === 'Both')) || headers);
            });
            if (!hasScopeOrHeaders) {
                thWithoutScopeOrHeaders++;
            }
        }
        const kObj = resolved.get(PDFName.of('K'));
        if (kObj) {
            walkStructElem(kObj, depth + 1);
        }
        if (role === 'Table') {
            const popped = tableStatsStack.pop();
            if (popped && popped.thCount === 0) {
                tablesWithoutTh++;
            }
        }
    };
    if (structTreeRoot) {
        const rootK = structTreeRoot.get(PDFName.of('K'));
        if (rootK) {
            const resolvedK = context.lookup(rootK);
            if (resolvedK instanceof PDFArray) {
                structTreeHasChildren = resolvedK.size() > 0;
            }
            else if (resolvedK instanceof PDFDict) {
                structTreeHasChildren = true;
            }
            walkStructElem(rootK);
        }
    }
    let firstHeadingNotH1 = null;
    const skippedTransitions = [];
    if (headingLevels.length > 0) {
        if (headingLevels[0] !== 1) {
            firstHeadingNotH1 = `First numbered heading is H${headingLevels[0]} (expected H1)`;
        }
        for (let i = 1; i < headingLevels.length; i++) {
            const prev = headingLevels[i - 1];
            const curr = headingLevels[i];
            if (curr > prev + 1) {
                skippedTransitions.push(`H${prev} -> H${curr}`);
            }
        }
    }
    return {
        isSigned,
        isEncrypted,
        isXfa,
        hasMarkInfo,
        markedFlag,
        suspectsFlag,
        hasStructTreeRoot,
        structTreeHasChildren,
        structNodeCount,
        lang,
        infoTitle,
        displayDocTitle,
        rawXmpXml,
        pagesWithoutTabsS,
        pagesWithAnnotsWithoutTabsS,
        headingIssues: {
            firstHeadingNotH1,
            skippedTransitions,
            mixedGenericH: mixedGenericH && headingLevels.length > 0,
            multipleH1Count,
            headingCount: headingLevels.length + (mixedGenericH ? 1 : 0),
        },
        figureIssues: {
            totalFigures,
            missingAlt,
            suspiciousAlt,
        },
        tableIssues: {
            totalTables,
            tablesWithoutTh,
            thWithoutScopeOrHeaders,
            totalThCount,
        },
        linkAnnotationIssues: {
            totalLinks,
            linksMissingStructOrAlt,
            widgetsMissingFormOrTooltip,
            hasForms,
        },
        fontIssues: {
            totalFonts,
            unembeddedFonts: Array.from(new Set(unembeddedFonts)),
            missingToUnicode: Array.from(new Set(missingToUnicode)),
        },
        fallbackReadingOrder,
        fallbackReadingOrderTotal,
    };
}
function buildReadingOrderFromPage(structTree, textByContentId, pageNum, collector, counter, limit = 250) {
    if (!structTree)
        return;
    const collectText = (node) => {
        if ('type' in node && node.type === 'content' && node.id) {
            return textByContentId.get(node.id) ?? '';
        }
        if ('children' in node && Array.isArray(node.children)) {
            return node.children.map((ch) => collectText(ch)).join(' ').trim();
        }
        return '';
    };
    const visit = (node) => {
        if (!('role' in node))
            return;
        const role = node.role;
        const isLeafRole = /^H[1-6]?$/.test(role) ||
            role === 'P' ||
            role === 'Figure' ||
            role === 'Table' ||
            role === 'LI' ||
            role === 'Lbl' ||
            role === 'LBody' ||
            role === 'Link' ||
            role === 'Caption';
        if (isLeafRole) {
            counter.total++;
            if (collector.length < limit) {
                const text = collectText(node).replace(/\s+/g, ' ').trim();
                const alt = node.alt;
                let warning;
                if (role === 'Figure' && (!alt || !alt.trim())) {
                    warning = 'Missing Alt Text';
                }
                collector.push({
                    role,
                    text: text.slice(0, 220),
                    alt,
                    page: pageNum,
                    warning,
                });
            }
            if (role !== 'Table')
                return;
        }
        if (Array.isArray(node.children)) {
            for (const child of node.children) {
                visit(child);
            }
        }
    };
    visit(structTree);
}
async function runAuditWithOpenDoc(pdfjs, pdfjsModule, lowLevel, meta, startMs) {
    const readingOrderPreview = [];
    const readingOrderCounter = { total: 0 };
    let totalTextChars = 0;
    let pagesWithZeroText = 0;
    let pagesWithImages = 0;
    let hasGarbledUnicode = false;
    let pdfjsStructNodesFound = 0;
    let pdfjsTotalLinks = 0;
    let pdfjsLinksMissingDesc = 0;
    const pageCount = pdfjs.numPages;
    for (let p = 1; p <= pageCount; p++) {
        const page = await pdfjs.getPage(p);
        try {
            const textContent = await page.getTextContent({ includeMarkedContent: true });
            const textByContentId = new Map();
            const mcidStack = [];
            let pageChars = 0;
            for (const item of textContent.items) {
                if ('type' in item) {
                    if (item.type === 'beginMarkedContentProps' && item.id) {
                        mcidStack.push(item.id);
                    }
                    else if (item.type === 'endMarkedContent' && mcidStack.length > 0) {
                        mcidStack.pop();
                    }
                }
                else if ('str' in item) {
                    const str = item.str;
                    if (str.includes('\uFFFD')) {
                        hasGarbledUnicode = true;
                    }
                    const nonSpace = str.replace(/\s+/g, '');
                    pageChars += nonSpace.length;
                    const activeId = mcidStack[mcidStack.length - 1];
                    if (activeId && str) {
                        const prev = textByContentId.get(activeId) ?? '';
                        textByContentId.set(activeId, prev ? `${prev} ${str}` : str);
                    }
                }
            }
            totalTextChars += pageChars;
            if (pageChars < 20)
                pagesWithZeroText++;
            // Check operator list for Image XObjects
            const opList = await page.getOperatorList();
            const OPS = pdfjsModule.OPS;
            let pageHasImage = false;
            for (const fn of opList.fnArray) {
                if (fn === OPS.paintImageXObject ||
                    fn === OPS.paintImageXObjectRepeat ||
                    fn === OPS.paintImageMaskXObject ||
                    fn === OPS.paintInlineImageXObject) {
                    pageHasImage = true;
                    break;
                }
            }
            if (pageHasImage)
                pagesWithImages++;
            // Annotations fallback check
            const annots = await page.getAnnotations();
            for (const annot of annots) {
                if (annot.subtype === 'Link') {
                    pdfjsTotalLinks++;
                    const hasDesc = Boolean((annot.contentsObj?.str && annot.contentsObj.str.trim()) ||
                        (annot.alternativeText && annot.alternativeText.trim()));
                    if (!hasDesc)
                        pdfjsLinksMissingDesc++;
                }
            }
            // Struct tree reading order preview
            try {
                const structTree = (await page.getStructTree());
                if (structTree) {
                    const countNodes = (n) => {
                        let c = 1;
                        if (Array.isArray(n.children)) {
                            for (const ch of n.children) {
                                if ('role' in ch)
                                    c += countNodes(ch);
                            }
                        }
                        return c;
                    };
                    pdfjsStructNodesFound += countNodes(structTree);
                    buildReadingOrderFromPage(structTree, textByContentId, p, readingOrderPreview, readingOrderCounter);
                }
            }
            catch {
                // Ignore per-page struct tree edge failures
            }
        }
        finally {
            page.cleanup();
        }
    }
    const [markInfo, metaRes, vpMap, permissions, outline] = await Promise.all([
        pdfjs.getMarkInfo().catch(() => null),
        pdfjs.getMetadata().catch(() => ({ info: {}, metadata: null })),
        pdfjs.getViewerPreferences().catch(() => null),
        pdfjs.getPermissions().catch(() => null),
        pdfjs.getOutline().catch(() => []),
    ]);
    const infoObj = (metaRes?.info ?? {});
    const rawXmpFromPdfjs = metaRes?.metadata ? String(metaRes.metadata.getRaw?.() ?? '') : '';
    const xmpParsed = parseXmpMetadata(lowLevel?.rawXmpXml || rawXmpFromPdfjs);
    const infoTitle = lowLevel?.infoTitle ??
        (typeof infoObj.Title === 'string' && infoObj.Title.trim() ? infoObj.Title.trim() : null);
    const lang = lowLevel?.lang ??
        (typeof infoObj.Language === 'string' && infoObj.Language.trim()
            ? infoObj.Language.trim()
            : null);
    let vpDisplayDocTitle = lowLevel?.displayDocTitle ?? false;
    if (!vpDisplayDocTitle && vpMap) {
        if (vpMap instanceof Map) {
            vpDisplayDocTitle = Boolean(vpMap.get('DisplayDocTitle'));
        }
        else if (typeof vpMap === 'object') {
            vpDisplayDocTitle = Boolean(vpMap.DisplayDocTitle);
        }
    }
    const isSigned = Boolean(lowLevel?.isSigned) || Boolean(infoObj.IsSignaturesPresent);
    const isEncrypted = Boolean(lowLevel?.isEncrypted) || Boolean(infoObj.EncryptFilterName) || permissions !== null;
    const isXfa = Boolean(lowLevel?.isXfa) || Boolean(infoObj.IsXFAPresent);
    const isPdfA = Boolean(xmpParsed.pdfAPart);
    const skipReasons = [];
    if (isSigned)
        skipReasons.push('digitally_signed');
    if (isEncrypted)
        skipReasons.push('encrypted');
    if (isXfa)
        skipReasons.push('xfa_form');
    const marked = lowLevel ? lowLevel.markedFlag : Boolean(markInfo?.Marked);
    const suspects = lowLevel ? lowLevel.suspectsFlag : Boolean(markInfo?.Suspects);
    const hasStructTree = lowLevel
        ? lowLevel.hasStructTreeRoot && (lowLevel.structTreeHasChildren || lowLevel.structNodeCount > 0)
        : pdfjsStructNodesFound > 0;
    // Build all 13 deterministic checks
    const checks = [];
    // 1. Tagged PDF
    let taggedStatus = 'fail';
    let taggedSummary = 'Document is missing /MarkInfo /Marked true or /StructTreeRoot.';
    if (marked && hasStructTree && !suspects) {
        taggedStatus = 'pass';
        taggedSummary = `Tagged PDF verified (${lowLevel?.structNodeCount ?? pdfjsStructNodesFound} structure elements).`;
    }
    else if (suspects) {
        taggedStatus = 'fail';
        taggedSummary = 'MarkInfo /Suspects is true (tagged structure flagged as suspect).';
    }
    else if (marked && !hasStructTree) {
        taggedStatus = 'fail';
        taggedSummary = 'MarkInfo /Marked is true, but /StructTreeRoot is empty or missing.';
    }
    else if (!marked && hasStructTree) {
        taggedStatus = 'fail';
        taggedSummary = '/StructTreeRoot exists, but /Catalog /MarkInfo /Marked is not true.';
    }
    checks.push({
        id: 'tagged_pdf',
        name: 'Tagged PDF Structure',
        standardRef: 'ISO 14289-1 §7.1 / WCAG 1.3.1',
        matterhornIds: ['01-005', '01-007'],
        status: taggedStatus,
        summary: taggedSummary,
        autoFixable: false,
    });
    // 2. Scanned / Image-Only vs Searchable
    const isMostlyEmptyText = totalTextChars < 20 || pagesWithZeroText === pageCount;
    let scannedStatus = 'pass';
    let scannedSummary = `Searchable text layer detected (${totalTextChars.toLocaleString()} non-whitespace chars across ${pageCount} page(s)).`;
    if (isMostlyEmptyText && pagesWithImages > 0) {
        scannedStatus = 'fail';
        scannedSummary = `Scanned image-only PDF detected (${pagesWithImages}/${pageCount} pages contain images with <20 text chars — OCR required).`;
    }
    else if (isMostlyEmptyText && pagesWithImages === 0) {
        scannedStatus = 'warn';
        scannedSummary = 'Minimal or blank text layer detected (<20 chars total).';
    }
    else if (!hasStructTree && pagesWithImages === pageCount && totalTextChars > 0) {
        scannedStatus = 'warn';
        scannedSummary =
            'Searchable text + full-page images detected without tags (likely OCR-processed untagged scan).';
    }
    checks.push({
        id: 'scanned_ocr',
        name: 'Scanned / Image-Only & OCR Detection',
        standardRef: 'WCAG 1.4.5 / Matterhorn Checkpoint 08',
        matterhornIds: ['08-001'],
        status: scannedStatus,
        summary: scannedSummary,
        autoFixable: false,
    });
    // 3. Document Language
    let langStatus = 'fail';
    let langSummary = 'Missing /Catalog /Lang primary document language.';
    if (lang && isValidBcp47(lang)) {
        langStatus = 'pass';
        langSummary = `Valid BCP 47 language tag: "${lang}".`;
    }
    else if (lang) {
        langStatus = 'fail';
        langSummary = `Invalid BCP 47 language tag "${lang}" (must use standard tag like "en-US").`;
    }
    checks.push({
        id: 'document_language',
        name: 'Document Language (/Lang)',
        standardRef: 'ISO 14289-1 §7.2 / WCAG 3.1.1 (PDF16)',
        matterhornIds: ['11-001', '11-006'],
        status: langStatus,
        summary: langSummary,
        autoFixable: true,
    });
    // 4. Document Title + XMP dc:title + DisplayDocTitle
    const effectiveTitle = xmpParsed.dcTitle ?? infoTitle;
    let titleStatus = 'fail';
    let titleSummary = 'Document title missing in both /Info and XMP dc:title.';
    const titleDetails = [];
    if (!xmpParsed.dcTitle && infoTitle) {
        titleStatus = 'fail';
        titleSummary = `/Info /Title ("${infoTitle}") exists, but PDF/UA-required XMP dc:title is missing.`;
    }
    else if (xmpParsed.dcTitle && infoTitle && xmpParsed.dcTitle !== infoTitle) {
        titleStatus = 'warn';
        titleSummary = `XMP dc:title ("${xmpParsed.dcTitle}") and /Info /Title ("${infoTitle}") are out of sync.`;
    }
    else if (effectiveTitle && looksLikeFilenameTitle(effectiveTitle, meta.fileName)) {
        titleStatus = 'warn';
        titleSummary = `Document title ("${effectiveTitle}") looks like a raw filename or template.`;
    }
    else if (effectiveTitle && !vpDisplayDocTitle) {
        titleStatus = 'fail';
        titleSummary = `Title ("${effectiveTitle}") is set, but /ViewerPreferences /DisplayDocTitle is not true.`;
    }
    else if (effectiveTitle && vpDisplayDocTitle) {
        titleStatus = 'pass';
        titleSummary = `Title ("${effectiveTitle}") synced with XMP dc:title and DisplayDocTitle=true.`;
    }
    if (!vpDisplayDocTitle) {
        titleDetails.push('ViewerPreferences /DisplayDocTitle is false or omitted.');
    }
    checks.push({
        id: 'document_title',
        name: 'Document Title & DisplayDocTitle',
        standardRef: 'ISO 14289-1 §7.1 / WCAG 2.4.2 (PDF18)',
        matterhornIds: ['06-001', '06-003', '07-001', '07-002'],
        status: titleStatus,
        summary: titleSummary,
        details: titleDetails.length ? titleDetails : undefined,
        autoFixable: true,
    });
    // 5. Heading Hierarchy
    let headingStatus = 'na';
    let headingSummary = 'No heading structure tags evaluated (document untagged).';
    const headingDetails = [];
    if (hasStructTree && lowLevel) {
        const hi = lowLevel.headingIssues;
        if (hi.headingCount === 0) {
            headingStatus = pageCount > 1 ? 'warn' : 'na';
            headingSummary =
                pageCount > 1
                    ? 'Multi-page tagged PDF contains zero heading tags (H1-H6).'
                    : 'No headings present in single-page tagged PDF.';
        }
        else if (hi.firstHeadingNotH1 || hi.skippedTransitions.length > 0 || hi.mixedGenericH) {
            headingStatus = 'fail';
            if (hi.firstHeadingNotH1)
                headingDetails.push(hi.firstHeadingNotH1);
            if (hi.skippedTransitions.length > 0) {
                headingDetails.push(`Skipped levels: ${hi.skippedTransitions.join(', ')}`);
            }
            if (hi.mixedGenericH) {
                headingDetails.push('Mixes generic <H> with numbered <H1>-<H6> tags (14-007).');
            }
            headingSummary = `Heading hierarchy errors (${headingDetails.join('; ')}).`;
        }
        else if (hi.multipleH1Count > 1) {
            headingStatus = 'warn';
            headingSummary = `Sequential hierarchy valid, but ${hi.multipleH1Count} H1 tags detected (WCAG best-practice warning; valid in PDF/UA-1).`;
        }
        else {
            headingStatus = 'pass';
            headingSummary = `Valid sequential heading hierarchy (${hi.headingCount} headings, starts at H1).`;
        }
    }
    checks.push({
        id: 'heading_hierarchy',
        name: 'Heading Hierarchy (H1-H6)',
        standardRef: 'ISO 14289-1 §7.4.2 / WCAG 1.3.1 (PDF9)',
        matterhornIds: ['14-002', '14-003', '14-006', '14-007'],
        status: headingStatus,
        summary: headingSummary,
        details: headingDetails.length ? headingDetails : undefined,
        autoFixable: false,
    });
    // 6. Figures Alt Text
    let figStatus = 'na';
    let figSummary = 'No <Figure> tags present (or document untagged).';
    if (hasStructTree && lowLevel) {
        const fi = lowLevel.figureIssues;
        if (fi.totalFigures === 0 && pagesWithImages === 0) {
            figStatus = 'na';
            figSummary = 'No figures or images detected.';
        }
        else if (fi.totalFigures === 0 && pagesWithImages > 0) {
            figStatus = 'warn';
            figSummary = `Images rendered on ${pagesWithImages} page(s), but 0 <Figure> tags found (verify whether decorative /Artifact).`;
        }
        else if (fi.missingAlt > 0) {
            figStatus = 'fail';
            figSummary = `${fi.missingAlt} of ${fi.totalFigures} <Figure> tag(s) are missing non-empty /Alt or /ActualText.`;
        }
        else if (fi.suspiciousAlt > 0) {
            figStatus = 'warn';
            figSummary = `${fi.suspiciousAlt} of ${fi.totalFigures} <Figure> tag(s) have placeholder filename alt text.`;
        }
        else {
            figStatus = 'pass';
            figSummary = `All ${fi.totalFigures} <Figure> tag(s) have non-empty Alt text.`;
        }
    }
    else if (!hasStructTree && pagesWithImages > 0) {
        figStatus = 'fail';
        figSummary = `Document has images on ${pagesWithImages} page(s) and no tag tree for Alt text.`;
    }
    checks.push({
        id: 'figure_alt_text',
        name: 'Figure Alternative Text (/Alt)',
        standardRef: 'ISO 14289-1 §7.3 / WCAG 1.1.1 (PDF1)',
        matterhornIds: ['13-004'],
        status: figStatus,
        summary: figSummary,
        autoFixable: false,
    });
    // 7. Table Headers & Scope
    let tableStatus = 'na';
    let tableSummary = 'No <Table> tags found.';
    if (hasStructTree && lowLevel) {
        const ti = lowLevel.tableIssues;
        if (ti.totalTables === 0) {
            tableStatus = 'na';
            tableSummary = 'No <Table> structure elements present.';
        }
        else if (ti.tablesWithoutTh > 0) {
            tableStatus = 'fail';
            tableSummary = `${ti.tablesWithoutTh} of ${ti.totalTables} <Table> tag(s) have zero <TH> header cells.`;
        }
        else if (ti.thWithoutScopeOrHeaders > 0) {
            tableStatus = 'warn';
            tableSummary = `${ti.totalTables} table(s) have <TH> cells, but ${ti.thWithoutScopeOrHeaders}/${ti.totalThCount} lack explicit /Scope or /Headers attributes.`;
        }
        else {
            tableStatus = 'pass';
            tableSummary = `All ${ti.totalTables} table(s) have <TH> header cells with /Scope or /Headers.`;
        }
    }
    checks.push({
        id: 'table_headers',
        name: 'Table Headers (<TH> & Scope)',
        standardRef: 'ISO 14289-1 §7.5 / WCAG 1.3.1 (PDF6)',
        matterhornIds: ['15-003'],
        status: tableStatus,
        summary: tableSummary,
        autoFixable: false,
    });
    // 8. Links & Annotations
    const totalLinks = lowLevel ? lowLevel.linkAnnotationIssues.totalLinks : pdfjsTotalLinks;
    const linksBad = lowLevel
        ? lowLevel.linkAnnotationIssues.linksMissingStructOrAlt
        : pdfjsLinksMissingDesc;
    const widgetsBad = lowLevel ? lowLevel.linkAnnotationIssues.widgetsMissingFormOrTooltip : 0;
    let linkStatus = 'na';
    let linkSummary = 'No visible link or form widget annotations found.';
    if (totalLinks > 0 || lowLevel?.linkAnnotationIssues.hasForms) {
        if (linksBad > 0 || widgetsBad > 0) {
            linkStatus = 'fail';
            const parts = [];
            if (linksBad > 0)
                parts.push(`${linksBad}/${totalLinks} links missing <Link> parent or /Contents`);
            if (widgetsBad > 0)
                parts.push(`${widgetsBad} form widgets missing <Form> parent or /TU tooltip`);
            linkSummary = parts.join('; ') + '.';
        }
        else {
            linkStatus = 'pass';
            linkSummary = `All ${totalLinks} link annotation(s) and form widgets are tagged with descriptions.`;
        }
    }
    checks.push({
        id: 'links_annotations',
        name: 'Links & Form Annotations',
        standardRef: 'ISO 14289-1 §7.18 / WCAG 2.4.4 (PDF11)',
        matterhornIds: ['28-004', '28-010', '28-011', '28-012'],
        status: linkStatus,
        summary: linkSummary,
        autoFixable: false,
    });
    // 9. Page Tab Order (/Tabs /S)
    let tabsStatus = 'pass';
    let tabsSummary = `All ${pageCount} page(s) set /Tabs /S (Structure order).`;
    if (!lowLevel) {
        tabsStatus = 'skipped';
        tabsSummary = 'Low-level /Tabs /S check skipped for oversized PDF (>40 MB range-only mode).';
    }
    else {
        if (lowLevel.pagesWithAnnotsWithoutTabsS.length > 0) {
            tabsStatus = 'fail';
            tabsSummary = `${lowLevel.pagesWithAnnotsWithoutTabsS.length} annotated page(s) lack /Tabs /S (pages: ${lowLevel.pagesWithAnnotsWithoutTabsS.slice(0, 8).join(', ')}).`;
        }
        else if (lowLevel.pagesWithoutTabsS.length > 0 && hasStructTree) {
            tabsStatus = 'warn';
            tabsSummary = `${lowLevel.pagesWithoutTabsS.length} tagged page(s) omit /Tabs /S (recommended on all tagged pages).`;
        }
        else if (lowLevel.pagesWithoutTabsS.length > 0) {
            tabsStatus = 'na';
            tabsSummary = 'Page /Tabs /S skipped (document is not tagged).';
        }
    }
    checks.push({
        id: 'page_tab_order',
        name: 'Page Tab Order (/Tabs /S)',
        standardRef: 'ISO 14289-1 §7.18.3',
        matterhornIds: ['28-008', '28-009'],
        status: tabsStatus,
        summary: tabsSummary,
        autoFixable: hasStructTree,
    });
    // 10. Accessibility Permissions
    const copyAccessBit = 512; // PermissionFlag.COPY_FOR_ACCESSIBILITY = 0x0200
    const permsSet = permissions ? new Set(Array.from(permissions)) : null;
    let permStatus = 'pass';
    let permSummary = 'Unencrypted document — assistive technology extraction permitted.';
    if (permsSet !== null) {
        if (permsSet.has(copyAccessBit)) {
            permStatus = 'pass';
            permSummary = 'Encrypted PDF allows accessibility extraction (/P bit 10 enabled).';
        }
        else {
            permStatus = 'fail';
            permSummary = 'Encrypted PDF blocks accessibility extraction (/P bit 10 disabled).';
        }
    }
    checks.push({
        id: 'accessibility_permissions',
        name: 'Accessibility Permission Flag',
        standardRef: 'ISO 14289-1 §7.16',
        matterhornIds: ['26-001', '26-002'],
        status: permStatus,
        summary: permSummary,
        autoFixable: false,
    });
    // 11. Bookmarks / Outlines (Explicitly WCAG 2.1 PDF2 / Sec 508, NOT PDF/UA-1)
    const hasOutline = Array.isArray(outline) && outline.length > 0;
    let bookmarkStatus = 'na';
    let bookmarkSummary = `Document has ${pageCount} page(s) (<=9 pages threshold; bookmarks optional).`;
    if (pageCount > 9) {
        if (hasOutline) {
            bookmarkStatus = 'pass';
            bookmarkSummary = `Bookmarks/Outlines present (${outline.length} top-level entries).`;
        }
        else {
            bookmarkStatus = 'warn';
            bookmarkSummary = `Document has ${pageCount} pages (>9) with zero Bookmarks (/Outlines) — WCAG 2.1 PDF2 / Section 508 guidance (not a PDF/UA-1 hard error).`;
        }
    }
    checks.push({
        id: 'bookmarks_outlines',
        name: 'Bookmarks / Outlines (>9 Pages)',
        standardRef: 'WCAG 2.1 PDF2 / Sec. 508 (Advisory — not PDF/UA-1)',
        matterhornIds: [],
        status: bookmarkStatus,
        summary: bookmarkSummary,
        autoFixable: false,
    });
    // 12. Font Embedding & ToUnicode
    let fontStatus = 'pass';
    let fontSummary = 'Font resources appear embedded with Unicode mappings (structural check).';
    const fontDetails = [
        'Scope note: Checks /FontFile* embedding & /ToUnicode presence without parsing raw TTF/CFF glyph tables.',
    ];
    if (!lowLevel) {
        if (hasGarbledUnicode) {
            fontStatus = 'fail';
            fontDetails.push('Replacement character (U+FFFD) observed in text extraction.');
            fontSummary = 'Garbled Unicode text (U+FFFD) detected; low-level font table skipped (>40 MB).';
        }
        else {
            fontStatus = 'skipped';
            fontSummary = 'Low-level font dictionary check skipped for oversized PDF (>40 MB range-only mode).';
        }
    }
    else {
        const fi = lowLevel.fontIssues;
        if (fi.totalFonts === 0 && isMostlyEmptyText) {
            fontStatus = 'na';
            fontSummary = 'No font resources detected (image-only PDF).';
        }
        else if (fi.unembeddedFonts.length > 0 || fi.missingToUnicode.length > 0 || hasGarbledUnicode) {
            fontStatus = fi.unembeddedFonts.length > 0 || hasGarbledUnicode ? 'fail' : 'warn';
            if (fi.unembeddedFonts.length > 0) {
                fontDetails.push(`Unembedded fonts: ${fi.unembeddedFonts.slice(0, 5).join(', ')}`);
            }
            if (fi.missingToUnicode.length > 0) {
                fontDetails.push(`Missing /ToUnicode: ${fi.missingToUnicode.slice(0, 5).join(', ')}`);
            }
            if (hasGarbledUnicode) {
                fontDetails.push('Replacement character (U+FFFD) observed in text extraction.');
            }
            fontSummary = `${fi.unembeddedFonts.length} unembedded font(s), ${fi.missingToUnicode.length} missing /ToUnicode.`;
        }
        else {
            fontSummary = `All ${fi.totalFonts} inspected font(s) have embedded font programs & Unicode maps.`;
        }
    }
    checks.push({
        id: 'font_embedding',
        name: 'Font Embedding & ToUnicode CMap',
        standardRef: 'ISO 14289-1 §7.21 (Partial structural check)',
        matterhornIds: ['10-001', '31-007', '31-028'],
        status: fontStatus,
        summary: fontSummary,
        details: fontDetails,
        autoFixable: false,
    });
    // 13. PDF/UA XMP Identifier
    let uaStatus = 'warn';
    let uaSummary = 'No pdfuaid:part identifier in XMP metadata.';
    if (xmpParsed.pdfUaPart === '1' || xmpParsed.pdfUaPart === '2') {
        const anyStructuralFail = checks.some((c) => c.status === 'fail');
        if (anyStructuralFail) {
            uaStatus = 'warn';
            uaSummary = `XMP declares pdfuaid:part=${xmpParsed.pdfUaPart}, yet other structural checks failed.`;
        }
        else {
            uaStatus = 'pass';
            uaSummary = `XMP declares pdfuaid:part=${xmpParsed.pdfUaPart} (${xmpParsed.pdfAPart ? `also PDF/A-${xmpParsed.pdfAPart}` : 'PDF/UA'}).`;
        }
    }
    checks.push({
        id: 'pdfua_identifier',
        name: 'PDF/UA XMP Identifier (pdfuaid:part)',
        standardRef: 'ISO 14289-1 §5 / ISO 14289-2',
        matterhornIds: ['06-002'],
        status: uaStatus,
        summary: uaSummary,
        autoFixable: false,
    });
    // Classification
    const hardFails = checks.filter((c) => c.status === 'fail').length;
    let classification = 'untagged_searchable';
    if (isMostlyEmptyText && pagesWithImages > 0) {
        classification = 'scanned_no_ocr';
    }
    else if (!hasStructTree && pagesWithImages === pageCount && totalTextChars > 0) {
        classification = 'scanned_ocr_untagged';
    }
    else if (!marked || !hasStructTree) {
        classification = 'untagged_searchable';
    }
    else if (hardFails === 0) {
        classification = 'tagged_pass';
    }
    else {
        classification = 'tagged_partial';
    }
    const score = computeAuditScore(checks);
    const creationDate = typeof infoObj.CreationDate === 'string' ? infoObj.CreationDate : null;
    const modDate = typeof infoObj.ModDate === 'string' ? infoObj.ModDate : null;
    const producer = typeof infoObj.Producer === 'string' ? infoObj.Producer : null;
    const hasFormsOrComplexTables = Boolean(lowLevel?.linkAnnotationIssues.hasForms) ||
        (lowLevel?.tableIssues.tablesWithoutTh ?? 0) > 0;
    const remediationEstimate = estimateRemediationBudget({
        pageCount,
        classification,
        checks,
        hasFormsOrComplexTables,
        creationYear: parseCreationYear(creationDate),
    });
    const safetyFlags = {
        isSigned,
        isEncrypted,
        isXfa,
        isPdfA,
        skipReasons,
    };
    const metadataSnapshot = {
        infoTitle,
        xmpTitle: xmpParsed.dcTitle,
        lang,
        displayDocTitle: vpDisplayDocTitle,
        pdfUaPart: xmpParsed.pdfUaPart,
        pdfAPart: xmpParsed.pdfAPart,
        producer,
        creationDate,
        modDate,
    };
    const quickFixEligible = skipReasons.length === 0 &&
        (langStatus !== 'pass' ||
            titleStatus !== 'pass' ||
            (hasStructTree && tabsStatus !== 'pass'));
    const finalReadingOrder = readingOrderPreview.length > 0
        ? readingOrderPreview
        : lowLevel?.fallbackReadingOrder ?? [];
    const finalReadingOrderTotal = readingOrderCounter.total > 0
        ? readingOrderCounter.total
        : lowLevel?.fallbackReadingOrderTotal ?? 0;
    return {
        fileName: meta.fileName,
        relativePath: meta.relativePath ?? meta.fileName,
        fileSizeBytes: meta.fileSizeBytes ?? 0,
        pageCount,
        score,
        classification,
        checks,
        safetyFlags,
        metadataSnapshot,
        readingOrderPreview: finalReadingOrder,
        readingOrderTotalNodes: finalReadingOrderTotal,
        remediationEstimate,
        quickFixEligible,
        auditDurationMs: Math.max(1, Math.round(performance.now() - startMs)),
    };
}
function buildPasswordLockedResult(meta, startMs) {
    const lockedCheck = (id, name, standardRef, matterhornIds, autoFixable = false) => ({
        id,
        name,
        standardRef,
        matterhornIds,
        status: id === 'accessibility_permissions' ? 'fail' : 'skipped',
        summary: id === 'accessibility_permissions'
            ? 'Document requires a user password to open; cannot evaluate or extract text.'
            : 'Skipped because document is user-password locked.',
        autoFixable,
    });
    const checks = [
        lockedCheck('tagged_pdf', 'Tagged PDF Structure', 'ISO 14289-1 §7.1', ['01-005']),
        lockedCheck('scanned_ocr', 'Scanned / Image-Only & OCR Detection', 'WCAG 1.4.5', ['08-001']),
        lockedCheck('document_language', 'Document Language (/Lang)', 'ISO 14289-1 §7.2', ['11-001'], true),
        lockedCheck('document_title', 'Document Title & DisplayDocTitle', 'ISO 14289-1 §7.1', ['06-001'], true),
        lockedCheck('heading_hierarchy', 'Heading Hierarchy (H1-H6)', 'ISO 14289-1 §7.4.2', ['14-002']),
        lockedCheck('figure_alt_text', 'Figure Alternative Text (/Alt)', 'ISO 14289-1 §7.3', ['13-004']),
        lockedCheck('table_headers', 'Table Headers (<TH> & Scope)', 'ISO 14289-1 §7.5', ['15-003']),
        lockedCheck('links_annotations', 'Links & Form Annotations', 'ISO 14289-1 §7.18', ['28-011']),
        lockedCheck('page_tab_order', 'Page Tab Order (/Tabs /S)', 'ISO 14289-1 §7.18.3', ['28-008']),
        lockedCheck('accessibility_permissions', 'Accessibility Permission Flag', 'ISO 14289-1 §7.16', ['26-001']),
        lockedCheck('bookmarks_outlines', 'Bookmarks / Outlines (>9 Pages)', 'WCAG 2.1 PDF2', []),
        lockedCheck('font_embedding', 'Font Embedding & ToUnicode CMap', 'ISO 14289-1 §7.21', ['10-001']),
        lockedCheck('pdfua_identifier', 'PDF/UA XMP Identifier (pdfuaid:part)', 'ISO 14289-1 §5', ['06-002']),
    ];
    return {
        fileName: meta.fileName,
        relativePath: meta.relativePath ?? meta.fileName,
        fileSizeBytes: meta.fileSizeBytes ?? 0,
        pageCount: 0,
        score: 0,
        classification: 'password_locked',
        checks,
        safetyFlags: {
            isSigned: false,
            isEncrypted: true,
            isXfa: false,
            isPdfA: false,
            skipReasons: ['password_locked', 'encrypted'],
        },
        metadataSnapshot: {
            infoTitle: null,
            xmpTitle: null,
            lang: null,
            displayDocTitle: false,
            pdfUaPart: null,
            pdfAPart: null,
            producer: null,
            creationDate: null,
            modDate: null,
        },
        readingOrderPreview: [],
        readingOrderTotalNodes: 0,
        remediationEstimate: {
            complexityTier: 'complex',
            rateMinUsd: 11.5,
            rateMaxUsd: 50,
            totalMinUsd: 0,
            totalMaxUsd: 0,
            archiveCandidate: false,
            priorityTier: 'Tier 1 — High',
        },
        quickFixEligible: false,
        auditDurationMs: Math.max(1, Math.round(performance.now() - startMs)),
    };
}
async function loadLowLevelSafe(bytes) {
    try {
        const doc = await PDFDocument.load(bytes, {
            ignoreEncryption: true,
            updateMetadata: false,
            preserveXFA: true,
        });
        return inspectLowLevelPdf(doc);
    }
    catch {
        try {
            const doc = await PDFDocument.load(bytes, {
                password: '',
                updateMetadata: false,
                preserveXFA: true,
            });
            return inspectLowLevelPdf(doc);
        }
        catch {
            return null;
        }
    }
}
export async function auditPdfBytes(bytes, meta) {
    const startMs = performance.now();
    const maxLowLevelBytes = meta.maxLowLevelBytes ?? 40 * 1024 * 1024;
    let opened = null;
    try {
        opened = await openPdfjsDocumentFromBytes(bytes);
        const lowLevel = bytes.byteLength <= maxLowLevelBytes ? await loadLowLevelSafe(bytes) : null;
        return await runAuditWithOpenDoc(opened.doc, opened.pdfjs, lowLevel, { ...meta, fileSizeBytes: meta.fileSizeBytes ?? bytes.byteLength }, startMs);
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const name = err instanceof Error ? err.name : '';
        if (name === 'PasswordException' || /password/i.test(msg)) {
            return buildPasswordLockedResult({ ...meta, fileSizeBytes: meta.fileSizeBytes ?? bytes.byteLength }, startMs);
        }
        throw err;
    }
    finally {
        if (opened) {
            await opened.doc.cleanup().catch(() => { });
            await opened.loadingTask.destroy().catch(() => { });
        }
    }
}
export async function auditPdfFile(file, worker) {
    const startMs = performance.now();
    const relPath = file.webkitRelativePath || file.name;
    const meta = {
        fileName: file.name,
        relativePath: relPath,
        fileSizeBytes: file.size,
    };
    let opened = null;
    try {
        opened = await openPdfjsDocumentFromFile(file, { worker });
        let lowLevel = null;
        // Skip full-buffer low-level parse on giant files (>40 MB) to stay inside <250 MB RAM budget.
        if (file.size <= 40 * 1024 * 1024) {
            const buf = new Uint8Array(await file.arrayBuffer());
            lowLevel = await loadLowLevelSafe(buf);
        }
        return await runAuditWithOpenDoc(opened.doc, opened.pdfjs, lowLevel, meta, startMs);
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const name = err instanceof Error ? err.name : '';
        if (name === 'PasswordException' || /password/i.test(msg)) {
            return buildPasswordLockedResult(meta, startMs);
        }
        throw err;
    }
    finally {
        if (opened) {
            await opened.doc.cleanup().catch(() => { });
            await opened.loadingTask.destroy().catch(() => { });
        }
    }
}
