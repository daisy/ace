// input: unzipped book directory
// returns: collection of spine items, title, identifier
// caveat: doesn't filter for uniqueness

// uses node libraries:
// https://github.com/goto100/xpath
// https://github.com/jindw/xmldom

import { DOMParser, XMLSerializer, type Node as XmlNode } from '@xmldom/xmldom';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import winston from 'winston';
import xpath from 'xpath';

// A single metadata/link value, or several of them when a name is repeated.
export type MetaValue = string | string[];

// Metadata and link maps are keyed by name (e.g. "dc:title", "dcterms:conformsTo").
export type Metadata = Record<string, MetaValue>;
export type Links = Record<string, MetaValue>;

export interface DocId {
  id: string;
  epubType: string | undefined;
  role: string | undefined;
}

export interface SmilTextRef {
  src: string;
  full: string;
  epubType: string | undefined;
}

export interface MediaOverlay {
  smilRelPath: string;
  smilFilePath: string;
  smilRefs: SmilTextRef[];
}

export interface PackageDoc {
  src: string;
  path: string;
}

export interface NavDoc {
  src: string;
  pageListHrefs: string[] | undefined;
  tocHrefs: string[] | undefined;
  tocHTML: string;
  hasPageList: boolean;
  // Set by `EpubParser.parseData()` once the nav doc has been located in the package document.
  relpath?: string;
  filepath?: string;
  url?: string;
}

// An XPath `select` function narrowed to the node-set results we actually query for.
type Selector = <T extends Node = Node>(expression: string, context: Node) => T[];

const A11Y_META = [
  'schema:accessMode',
  'schema:accessibilityFeature',
  'schema:accessibilityHazard',
  'schema:accessibilitySummary',
  'schema:accessModeSufficient',

  'schema:accessibilityAPI',
  'schema:accessibilityControl',

  'a11y:certifiedBy',
  'a11y:certifierCredential',
  'a11y:certifierReport',
  'dcterms:conformsTo',
];

const EPUB_A11Y_PREFIX = 'http://www.idpf.org/epub/a11y/';
const OPS_NS = 'http://www.idpf.org/2007/ops';
const XHTML_NS = 'http://www.w3.org/1999/xhtml';

function removeUTF8BOM(str: string): string {
  // UTF-8 BOM removal (EFBBBF)
  // because Buffer.toString converts to UTF-16 BOM (FEFF)
  // str.charCodeAt(0) === 0xFEFF || str.charCodeAt(0) === 65279
  // str = str.substr(1);
  // str = str.slice(1);
  // str = str.replace(/^\uFEFF/gm, "").replace(/^\u00BB\u00BF/gm,"");
  if (str.charCodeAt(0) === 0xfeff) {
    return str.slice(1);
  }
  return str;
}

// Error Handler for DOMParser instances
// level === 'warning' | 'error' | 'fatalError'
function errorHandler(
  level: 'warning' | 'error' | 'fatalError',
  msg: string,
  _context: unknown,
): void {
  if (level === 'warning') winston.warn(msg);
  if (level === 'error') winston.warn(msg);
  if (level === 'fatalError') winston.error(msg);
}

function parseXml(
  content: string,
  mimeType: 'application/xml' | 'application/xhtml+xml',
): Document {
  const doc = new DOMParser({ onError: errorHandler }).parseFromString(
    removeUTF8BOM(content),
    mimeType,
  );
  // The `@xmldom/xmldom` DOM implementation is API-compatible with the standard `document` object.
  return doc as unknown as Document;
}

function parseXmlFile(
  filepath: string,
  mimeType: 'application/xml' | 'application/xhtml+xml',
): Document {
  return parseXml(readFileSync(filepath).toString(), mimeType);
}

function createSelector(namespaceMap: Record<string, string>): Selector {
  const select = xpath.useNamespaces(namespaceMap);
  return <T extends Node = Node>(expression: string, context: Node): T[] =>
    select(expression, context) as unknown as T[];
}

export class SpineItem {
  filepath = '';
  relpath = '';
  title = '';
  // different from filepath: preceeded by "file://". included for convenience.
  url = '';
  properties = '';
  archivePath = '';
  // Assigned by `EpubParser.parseData()`.
  declare targetIDs: DocId[];
  declare mediaOverlay?: MediaOverlay;
  declare notInReadingOrder?: boolean;
}

export class EpubData {
  contentDocs: SpineItem[] = [];
  metadata: Metadata = {};
  opfLang: string | undefined = undefined;
  contentDocMediaType = 'application/xhtml+xml';
  // The fields below are only populated once the package document has been parsed.
  declare links: Links;
  declare version: string | undefined;
  declare packageDoc: PackageDoc | undefined;
  declare navDoc: Partial<NavDoc>;
  declare hasGuide: boolean;
  declare hasBindings: boolean;
  declare hasManifestFallbacks: boolean;
  declare hasSVGContentDocuments: boolean | undefined;
}

function isContained(rootPath: string, candidatePath: string) {
  const rel = path.relative(rootPath, candidatePath);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

// Resolves an EPUB-internal reference relative to baseDir and verifies that
// both the lexical path and its symlink-resolved target stay inside the
// unzipped book directory, and that the target is a regular file.
// Returns the resolved (non-canonical) path, or undefined when the reference
// is invalid, escapes the root, is not a regular file, or does not exist.
function containedFilePath(
  rootReal: string,
  rootLexical: string,
  baseDir: string,
  href: string,
): string | undefined {
  if (typeof href !== 'string' || href === '' || path.isAbsolute(href)) {
    return undefined;
  }
  try {
    const candidate = path.resolve(baseDir, href);
    if (!isContained(rootLexical, candidate)) {
      return undefined;
    }
    const real = realpathSync(candidate);
    if (!isContained(rootReal, real)) {
      return undefined;
    }
    if (!statSync(real).isFile()) {
      return undefined;
    }
    return candidate;
  } catch {
    return undefined;
  }
}

function parseNavDoc(fullpath: string, epubDir: string): NavDoc {
  const doc = parseXmlFile(fullpath, 'application/xhtml+xml');

  // Select the ToC
  const select = createSelector({
    html: XHTML_NS,
    epub: OPS_NS,
  });

  const sPageList = select<Element>('//html:nav[@epub:type="page-list"]', doc);
  const hasPageList = sPageList.length > 0;

  let pageListHrefs: string[] | undefined = undefined;
  if (hasPageList) {
    const arr1 = select<Attr>('descendant::html:a/@href', sPageList[0]);
    pageListHrefs = arr1.map((o) => decodeURIComponent(o.nodeValue ?? ''));
    // console.log(arr1.length, JSON.stringify(pageListHrefs, null, 4));
  }

  let tocHrefs: string[] | undefined = undefined;
  const sTOC = select<Element>('//html:nav[@epub:type="toc"]/html:ol', doc);
  const tocList = sTOC[0];
  if (tocList) {
    const arr2 = select<Attr>('descendant::html:a/@href', tocList);
    tocHrefs = arr2.map((o) => decodeURIComponent(o.nodeValue ?? ''));
    // console.log(arr2.length, JSON.stringify(tocHrefs, null, 4));
  }

  // Remove all links
  const aElems = doc.getElementsByTagNameNS(XHTML_NS, 'a');
  const len = aElems.length;
  for (let i = 0; i < len; i += 1) {
    const a = aElems[i];
    while (a.firstChild) a.parentNode?.insertBefore(a.firstChild, a);
    a.parentNode?.removeChild(a);
  }

  if (!tocList) {
    winston.warn(`The navigation document '${fullpath}' has no table of contents.`);
  }
  const tocHTML = tocList
    ? new XMLSerializer().serializeToString(tocList as unknown as XmlNode)
    : '';
  // console.log(tocHTML);

  return {
    src: path.relative(epubDir, fullpath),
    pageListHrefs,
    tocHrefs,
    tocHTML,
    hasPageList,
  };
}

function addMeta(name: string, value: string, meta: Metadata): void {
  const trimName = name.trim();
  const trimValue = value.trim();
  if (!trimName || !trimValue) {
    // empty strings => bail out
    return;
  }
  const existing = meta[trimName];
  if (existing === undefined) {
    meta[trimName] = trimValue;
  } else if (Array.isArray(existing)) {
    existing.push(trimValue);
  } else {
    meta[trimName] = [existing, trimValue];
  }
}

function parseMetadata(doc: Document, select: Selector, epub: EpubData): Metadata {
  const isEPUB3 = epub.version?.startsWith('3') ?? false;
  const result: Metadata = {};
  let dcSourceAdded = false;
  let dcSource: string | undefined = undefined;
  let dcSourceId: string | null = null;
  select<Element>('/opf:package/opf:metadata/dc:*', doc).forEach((dcElem) => {
    if (isEPUB3 && dcElem.localName === 'source') {
      // if (!!dcElem.getAttribute("id")) {
      dcSource = dcElem.textContent ?? '';
      dcSourceId = dcElem.getAttribute('id');
      // }
      return;
    }
    addMeta(`dc:${dcElem.localName}`, dcElem.textContent ?? '', result);
  });
  select<Element>('/opf:package/opf:metadata/opf:meta', doc).forEach((meta) => {
    const prop = meta.getAttribute('property');
    const name = meta.getAttribute('name');
    const md = prop || name;

    // implies isEPUB3
    let refines = meta.getAttribute('refines');
    if (refines) {
      refines = refines.trim();
      if (refines.startsWith('#')) {
        refines = refines.substring(1);
      }
      refines = refines.trim();
      if (refines) {
        // isEPUB3 implied
        if (
          md === 'source-of' &&
          meta.textContent === 'pagination' &&
          dcSource &&
          refines === dcSourceId
        ) {
          dcSourceAdded = true;
          addMeta(`dc:source`, dcSource, result);
          return;
        }
        // we exclude most refined metadata such as audio duration for individual spine items, or title-type=subtitle for dc:title, etc.
        // ... but we preserve known global metadata:
        // here, this accessibility metadata can typically associated with a particular dcterms:conformsTo statement
        // (unfortunately in this simplified metadata parsing model, we lose refine semantics completely,
        // so multiple dcterms:conformsTo statements will not be explicitly linked to their associated a11y:cert* declarations)
        if (
          md !== 'a11y:certifiedBy' &&
          md !== 'a11y:certifierCredential' &&
          md !== 'a11y:certifierReport'
        ) {
          return;
        }
      }
    }

    if (prop) {
      if (meta.textContent) {
        addMeta(prop, meta.textContent, result);
      }
    } else {
      const content = meta.getAttribute('content');
      if (name && content) {
        const isEPUB2 = epub.version?.startsWith('2') ?? false;
        if (isEPUB2 || !A11Y_META.includes(name)) {
          addMeta(name, content, result);
        }
      }
    }
  });

  if (isEPUB3 && dcSource && !dcSourceAdded) {
    // console.log("LINKS:", JSON.stringify(epub.links, null, 4));
    // console.log("METADATA 1:", JSON.stringify(result, null, 4));
    const confTo: string[] = [];
    const metaConformsTo = result['dcterms:conformsTo'];
    if (metaConformsTo) {
      if (Array.isArray(metaConformsTo)) {
        confTo.push(...metaConformsTo);
      } else {
        confTo.push(metaConformsTo);
      }
    }
    const linkConformsTo = epub.links['dcterms:conformsTo'];
    if (linkConformsTo) {
      if (Array.isArray(linkConformsTo)) {
        confTo.push(...linkConformsTo);
      } else {
        confTo.push(linkConformsTo);
      }
    }
    // console.log("confTo:", JSON.stringify(confTo, null, 4));
    // check for EPUB a11y v1.0
    if (confTo.find((item) => item.startsWith(EPUB_A11Y_PREFIX))) {
      addMeta(`dc:source`, dcSource, result);
    }
    // console.log("METADATA 2:", JSON.stringify(result, null, 4));
  }

  return result;
}

function addLink(rel: string, href: string, link: Links): void {
  const trimRel = rel.trim();
  const trimHref = href.trim();
  const existing = link[trimRel];
  if (existing === undefined) {
    link[trimRel] = trimHref;
  } else if (Array.isArray(existing)) {
    existing.push(trimHref);
  } else {
    link[trimRel] = [existing, trimHref];
  }
}

function parseLinks(doc: Document, select: Selector): Links {
  const result: Links = {};
  select<Element>('/opf:package/opf:metadata/opf:link', doc).forEach((link) => {
    const rel = link.getAttribute('rel');

    let refines = link.getAttribute('refines');
    if (refines) {
      refines = refines.trim();
      if (refines.startsWith('#')) {
        refines = refines.substring(1);
      }
      refines = refines.trim();
      if (refines) {
        // we exclude most refined metadata such as audio duration for individual spine items, or title-type=subtitle for dc:title, etc.
        // ... but we preserve known global metadata:
        // here, this accessibility metadata can typically associated with a particular dcterms:conformsTo statement
        // (unfortunately in this simplified metadata parsing model, we lose refine semantics completely,
        // so multiple dcterms:conformsTo statements will not be explicitly linked to their associated a11y:cert* declarations)
        if (
          // rel !== "a11y:certifiedBy" &&
          rel !== 'a11y:certifierCredential' &&
          rel !== 'a11y:certifierReport'
        ) {
          return;
        }
      }
    }

    addLink(rel ?? '', decodeURIComponent(link.getAttribute('href') ?? ''), result);
  });
  return result;
}

export class EpubParser extends EpubData {
  // override the default of XHTML
  setContentDocMediaType(mediaType: string): void {
    this.contentDocMediaType = mediaType;
  }

  // returns true or false
  parse(epubDir: string): Promise<this> {
    winston.info('Parsing EPUB');
    winston.verbose(`at location '${epubDir}'`);

    return new Promise<this>((resolve, reject) => {
      const rootLexical = path.resolve(epubDir);
      const rootReal = realpathSync(rootLexical);
      const packageDocPath = this.calculatePackageDocPath(epubDir, rootReal, rootLexical);

      if (packageDocPath === '') {
        winston.error('Package document not found.');
        reject(new Error('Package document not found.'));
        return;
      }
      this.packageDoc = {
        src: path.relative(epubDir, packageDocPath),
        path: packageDocPath,
      };
      this.parseData(packageDocPath, epubDir, rootReal, rootLexical);
      resolve(this);
    });
  }

  parseData(packageDocPath: string, epubDir: string, rootReal: string, rootLexical: string): void {
    if (!rootLexical) rootLexical = path.resolve(epubDir);
    if (!rootReal) rootReal = realpathSync(rootLexical);
    const doc = parseXmlFile(packageDocPath, 'application/xml');
    const select = createSelector({
      opf: 'http://www.idpf.org/2007/opf',
      dc: 'http://purl.org/dc/elements/1.1/',
      xml: 'http://www.w3.org/XML/1998/namespace',
    });

    const langAttr = select<Attr>('/opf:package/@xml:lang', doc)[0];
    this.opfLang = langAttr ? (langAttr.nodeValue ?? undefined) : undefined;

    const versionAttr = select<Attr>('/opf:package/@version', doc)[0];
    this.version = versionAttr ? (versionAttr.nodeValue ?? undefined) : undefined;

    this.links = parseLinks(doc, select);
    this.metadata = parseMetadata(doc, select, this);

    // Index the manifest items by id once. One XPath query per spine item
    // re-sorts the whole manifest into document order every time, which makes
    // parsing quadratic in the manifest size (see #441).
    // The first item wins for a duplicate id, as with the XPath query's [0].
    const manifestItemsById = new Map();
    select('/opf:package/opf:manifest/opf:item', doc).forEach((item) => {
      const id = (item as Element).getAttribute?.('id');
      if (id !== null && !manifestItemsById.has(id)) {
        manifestItemsById.set(id, item);
      }
    });
    const selectManifestItem = (id: string) => {
      const item = manifestItemsById.get(`${id}`);
      return item ? [item] : [];
    };

    let spineContainsNavDoc: SpineItem | undefined = undefined;
    const spineItemIdrefs = select<Attr>('/opf:package/opf:spine/opf:itemref/@idref', doc);
    for (const idref of spineItemIdrefs) {
      const manifestItem = selectManifestItem(idref.nodeValue || '');

      const manifestItemElem = manifestItem[0];
      if (!manifestItemElem) {
        continue;
      }
      const contentType = (manifestItemElem.getAttribute('media-type') || '').trim();
      if (this.contentDocMediaType === contentType) {
        const spineItem = new SpineItem();
        spineItem.relpath = decodeURIComponent(manifestItemElem.getAttribute('href') ?? '');
        // if (manifestItemElem.getAttribute('href').includes("%")) console.log(`${manifestItemElem.getAttribute('href')} ===> ${spineItem.relpath}`);

        spineItem.filepath =
          containedFilePath(
            rootReal,
            rootLexical,
            path.dirname(packageDocPath),
            spineItem.relpath,
          ) || '';
        if (!spineItem.filepath) {
          throw new Error(`Invalid spine item path "${spineItem.relpath}" in package document.`);
        }

        const o = this.parseContentDocTitleAndIds(spineItem.filepath);
        spineItem.title = o.titleText;
        spineItem.targetIDs = o.docIds;

        // does encodeURI() as per https://tools.ietf.org/html/rfc3986#section-3.3 in a nutshell: encodeURI(`file://${tmpFile}`).replace(/[?#]/g, encodeURIComponent)
        spineItem.url = pathToFileURL(spineItem.filepath).href;
        // spineItem.url = "file://" + encodeURI(spineItem.filepath);

        spineItem.archivePath = path.relative(epubDir, spineItem.filepath);
        this.contentDocs.push(spineItem);

        if (!spineContainsNavDoc) {
          const props = (manifestItemElem.getAttribute('properties') ?? '')
            .trim()
            .replace(/\s\s+/g, ' ')
            .split(' ');
          if (props.includes('nav')) {
            spineContainsNavDoc = spineItem;
          }
        }

        const moAttr = manifestItemElem.getAttribute('media-overlay');
        const smilManifestItem = selectManifestItem(moAttr);
        const smilManifestItemElem = smilManifestItem[0];
        if (smilManifestItemElem) {
          const smilRelPath = decodeURIComponent(smilManifestItemElem.getAttribute('href') ?? '');
          const smilFilePath =
            containedFilePath(rootReal, rootLexical, path.dirname(packageDocPath), smilRelPath) ||
            '';
          if (!smilFilePath) {
            throw new Error(`Invalid media overlay path "${smilRelPath}" in package document.`);
          }
          // spineItem.mediaOverlay.smilUrl = pathToFileURL(spineItem.mediaOverlay.smilFilePath).href;
          spineItem.mediaOverlay = {
            smilRelPath,
            smilFilePath,
            smilRefs: this.parseSmilRefs(smilFilePath, rootLexical),
          };
        }
      } else if (!this.hasSVGContentDocuments && 'image/svg+xml' === contentType) {
        winston.warn('The SVG Content Documents in this EPUB will be ignored.');
        this.hasSVGContentDocuments = true;
      }
    }

    const navDocRef = select<Attr>(
      '/opf:package/opf:manifest/opf:item' +
        '[contains(concat(" ", normalize-space(@properties), " ")," nav ")]' +
        '/@href',
      doc,
    );
    const navDocHref = navDocRef[0];
    if (navDocHref) {
      const navDocPath = decodeURIComponent(navDocHref.nodeValue ?? '');

      const navDocFullPath =
        containedFilePath(rootReal, rootLexical, path.dirname(packageDocPath), navDocPath) || '';
      if (!navDocFullPath) {
        throw new Error(`Invalid navigation document path "${navDocPath}" in package document.`);
      }
      const navDoc = parseNavDoc(navDocFullPath, epubDir);

      navDoc.relpath = navDocPath;
      navDoc.filepath = navDocFullPath;
      navDoc.url = pathToFileURL(navDocFullPath).href;

      this.navDoc = navDoc;

      if (spineContainsNavDoc) {
        if (spineContainsNavDoc.filepath !== navDocFullPath) {
          console.log('Nav Doc Spine DIFF PATHS!?', spineContainsNavDoc.filepath, navDocFullPath);
        }
      } else {
        const spi = new SpineItem();

        spi.relpath = navDocPath;
        spi.filepath = navDocFullPath;

        const o = this.parseContentDocTitleAndIds(spi.filepath);
        spi.title = o.titleText;
        spi.targetIDs = o.docIds;

        spi.url = pathToFileURL(spi.filepath).href;

        spi.notInReadingOrder = true;

        spi.archivePath = this.navDoc.src || '';
        this.contentDocs.push(spi);
      }
    }

    this.hasGuide = select('/opf:package/opf:guide', doc).length > 0;
    this.hasBindings = select('/opf:package/opf:bindings', doc).length > 0;
    this.hasManifestFallbacks =
      select('/opf:package/opf:manifest/opf:item[@fallback]', doc).length > 0;
  }

  parseSmilRefs(filepath: string, rootLexical: string): SmilTextRef[] {
    const doc = parseXmlFile(filepath, 'application/xml');
    const select = createSelector({ smil: 'http://www.w3.org/ns/SMIL', epub: OPS_NS });

    const arr = select<Element>('//smil:text[@src]', doc);
    const smilRefs = arr
      .map((o): SmilTextRef | undefined => {
        const parent = o.parentNode as Element | null;
        const rawEpubType = parent ? parent.getAttributeNS(OPS_NS, 'type') : null;
        const epubType = rawEpubType?.trim();

        const src = o.getAttribute('src') ?? '';
        const full = path.resolve(path.dirname(filepath), src);
        // SMIL src values can include a #fragment and are not read from disk here,
        // so only check lexically that the reference stays inside the EPUB.
        if (rootLexical && !isContained(rootLexical, full)) {
          winston.warn(
            `Ignoring SMIL reference outside the EPUB: "${src}" in "${path.basename(filepath)}".`,
          );
          return undefined;
        }
        return {
          src,
          full,
          epubType: epubType || undefined,
        };
      })
      .filter(Boolean) as Array<SmilTextRef>;
    // console.log(arr.length, JSON.stringify(smilRefs, null, 4));

    return smilRefs;
  }

  parseContentDocTitleAndIds(filepath: string): { titleText: string; docIds: DocId[] } {
    const doc = parseXmlFile(filepath, 'application/xhtml+xml');
    const select = createSelector({ html: XHTML_NS, epub: OPS_NS });
    const title = select<Text>('/html:html/html:head/html:title/text()', doc);
    const titleText = title.length > 0 ? (title[0].nodeValue ?? '') : '';

    const arr = select<Element>('//*[@id]', doc);
    const docIds = arr.map((o): DocId => {
      const rawEpubType = o.getAttributeNS(OPS_NS, 'type');
      const epubType = rawEpubType?.trim();

      const rawRole = o.getAttribute('role');
      const role = rawRole?.trim();

      return {
        id: o.getAttribute('id') ?? '',
        epubType: epubType || undefined,
        role: role || undefined,
      };
    });
    // console.log(arr.length, JSON.stringify(docIds, null, 4));

    return {
      titleText,
      docIds,
    };
  }

  calculatePackageDocPath(epubDir: string, rootReal: string, rootLexical: string): string {
    if (!rootLexical) rootLexical = path.resolve(epubDir);
    if (!rootReal) rootReal = realpathSync(rootLexical);
    const containerFilePath = `${epubDir}/META-INF/container.xml`;
    const doc = parseXmlFile(containerFilePath, 'application/xml');
    const select = createSelector({ ocf: 'urn:oasis:names:tc:opendocument:xmlns:container' });
    const rootfiles = select<Attr>(
      '/ocf:container/ocf:rootfiles/ocf:rootfile[@media-type="application/oebps-package+xml"]/@full-path',
      doc,
    );
    // just grab the first one as we're not handling the case of multiple renditions
    if (rootfiles.length > 0) {
      const packageDocRelPath = decodeURIComponent(rootfiles[0].nodeValue ?? '');
      const packageDocPath =
        containedFilePath(rootReal, rootLexical, epubDir, packageDocRelPath) || '';
      if (!packageDocPath) {
        throw new Error(`Invalid package document path "${packageDocRelPath}" in container.xml.`);
      }
      return packageDocPath;
    }
    return '';
  }
}

export function encodeURIComponent_RFC3986(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => {
    return `%${c.charCodeAt(0).toString(16)}`;
  });
}
