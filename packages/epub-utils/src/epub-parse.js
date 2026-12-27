// input: unzipped book directory
// returns: collection of spine items, title, identifier
// caveat: doesn't filter for uniqueness

// uses node libraries:
// https://github.com/goto100/xpath
// https://github.com/jindw/xmldom

// TODO make async

'use strict';

// const fileUrl = require('file-url');
const { pathToFileURL } = require('node:url');
const DOMParser = require('@xmldom/xmldom').DOMParser;
const XMLSerializer = require('@xmldom/xmldom').XMLSerializer;
const fs = require('fs');
const path = require('path');
const xpath = require('xpath');
const winston = require('winston');


function removeUTF8BOM(str) {
    // UTF-8 BOM removal (EFBBBF)
    // because Buffer.toString converts to UTF-16 BOM (FEFF)
    // str.charCodeAt(0) === 0xFEFF || str.charCodeAt(0) === 65279
    // str = str.substr(1);
    // str = str.slice(1);
    // str = str.replace(/^\uFEFF/gm, "").replace(/^\u00BB\u00BF/gm,"");
    if (str.charCodeAt(0) === 0xFEFF) {
        str = str.slice(1);
    }
    return str;
}

// Error Handler for DOMParser instances
// level === 'warning' | 'error' | 'fatalError'
function errorHandler (level, msg, context) {
  if (level === "warning") winston.warn(msg);
  if (level === "error") winston.warn(msg);
  if (level === "fatalError") winston.error(msg);
}

function SpineItem() {
  this.filepath = "";
  this.relpath = "";
  this.title = "";
  this.url = ""; // different from filepath: preceeded by "file://". included for convenience.
  this.properties = "";
}

function EpubParser() {
  this.contentDocs = [];
  this.metadata = {};
  this.opfLang = undefined;
  this.contentDocMediaType = "application/xhtml+xml";
}

function isContained(rootPath, candidatePath) {
  const rel = path.relative(rootPath, candidatePath);
  return rel !== '' && rel !== '..'
    && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

// Resolves an EPUB-internal reference relative to baseDir and verifies that
// both the lexical path and its symlink-resolved target stay inside the
// unzipped book directory, and that the target is a regular file.
// Returns the resolved (non-canonical) path, or undefined when the reference
// is invalid, escapes the root, is not a regular file, or does not exist.
function containedFilePath(rootReal, rootLexical, baseDir, href) {
  if (typeof href !== 'string' || href === '' || path.isAbsolute(href)) {
    return undefined;
  }
  try {
    const candidate = path.resolve(baseDir, href);
    if (!isContained(rootLexical, candidate)) {
      return undefined;
    }
    const real = fs.realpathSync(candidate);
    if (!isContained(rootReal, real)) {
      return undefined;
    }
    if (!fs.statSync(real).isFile()) {
      return undefined;
    }
    return candidate;
  } catch {
    return undefined;
  }
}

// Most books need only XHTML targets. For a mixed spine, index the links in
// spine/element order without sending stand-alone SVG documents to axe.
function findTocPositions(hrefs, navPath, spine, packageDir, rootReal, rootLexical) {
  const byFile = new Map();
  const refs = hrefs.map((href) => {
    // An escaped # belongs to the filename or ID, not to the URL delimiter.
    const hash = href.indexOf('#');
    const pathname = decodeURIComponent(hash === -1 ? href : href.slice(0, hash));
    const id = hash === -1 ? '' : decodeURIComponent(href.slice(hash + 1));
    const file = pathname ? path.join(path.dirname(navPath), pathname) : navPath;
    if (!byFile.has(file)) byFile.set(file, new Map());
    const ids = byFile.get(file);
    if (!ids.has(id)) ids.set(id, { position: -1 });
    return ids.get(id);
  });

  let position = 0;
  const mark = (target) => {
    if (target && target.position === -1) target.position = position++;
  };
  for (const item of spine) {
    let file = item.filepath;
    if (!file) {
      try {
        const href = decodeURIComponent(item.svgHref);
        if (!byFile.has(path.join(packageDir, href))) continue;
        file = containedFilePath(rootReal, rootLexical, packageDir, href);
      } catch {
        continue;
      }
    }
    const ids = byFile.get(file);
    if (!ids) continue;
    mark(ids.get(''));
    if (ids.size === 1 && ids.has('')) continue;
    if (item.targetIDs) {
      for (const { id } of item.targetIDs) mark(ids.get(id));
    } else {
      // Only read SVG when a TOC link requests an element in this document.
      try {
        const bytes = fs.readFileSync(file);
        const head = bytes.subarray(0, 2).toString('hex');
        const encoding = ['feff', '003c'].includes(head) ? 'utf-16be'
          : ['fffe', '3c00'].includes(head) ? 'utf-16le' : 'utf-8';
        const xml = new TextDecoder(encoding).decode(bytes);
        const svg = new DOMParser({onError:errorHandler}).parseFromString(xml, 'image/svg+xml');
        for (const el of Array.from(svg.getElementsByTagName('*'))) {
          if (el.hasAttribute('id')) mark(ids.get(el.getAttribute('id')));
        }
      } catch {
        // Unreadable SVG has no known fragment targets.
      }
    }
  }
  return refs.map((ref) => ref.position);
}

function parseNavDoc(fullpath, epubDir, getTocPositions) {
  const content = fs.readFileSync(fullpath).toString();
  const doc = new DOMParser({onError:errorHandler}).parseFromString(removeUTF8BOM(content), 'application/xhtml+xml');

  // Select the ToC
  const select = xpath.useNamespaces({
    html: 'http://www.w3.org/1999/xhtml',
    epub: 'http://www.idpf.org/2007/ops',
  });

  const sPageList = select('//html:nav[@epub:type="page-list"]', doc);
  const hasPageList = sPageList.length > 0;

  let pageListHrefs = undefined;
  if (hasPageList) {
    const arr1 = select('descendant::html:a/@href', sPageList[0]);
    pageListHrefs = arr1.map((o) => decodeURIComponent(o.nodeValue));
    // console.log(arr1.length, JSON.stringify(pageListHrefs, null, 4));
  }

  let tocHrefs = undefined;
  let tocPositions;
  const sTOC = select('//html:nav[@epub:type="toc"]/html:ol', doc);
  if (sTOC[0]) {
    const arr2 = select('descendant::html:a/@href', sTOC[0]);
    const hrefs = arr2.map((o) => o.nodeValue);
    tocHrefs = hrefs.map((href) => decodeURIComponent(href));
    if (getTocPositions) tocPositions = getTocPositions(hrefs);
    // console.log(arr2.length, JSON.stringify(tocHrefs, null, 4));
  }

  // Remove all links
  const aElems = doc.getElementsByTagNameNS('http://www.w3.org/1999/xhtml', 'a');
  const len = aElems.length;
  for (let i = 0; i < len; i += 1) {
    const a = aElems[i];
    while (a.firstChild) a.parentNode.insertBefore(a.firstChild, a);
    a.parentNode.removeChild(a);
  }

  const tocHTML = new XMLSerializer().serializeToString(sTOC[0]);
  // console.log(tocHTML);

  return {
    src: path.relative(epubDir, fullpath),
    pageListHrefs,
    tocHrefs,
    tocPositions,
    tocHTML,
    hasPageList,
  };
}


function addMeta(name, value, meta) {
  name = name.trim();
  value = value.trim();
  if (!name || !value) { // empty strings => bail out
    return;
  }
  if (!meta[name]) {
    meta[name] = value;
  } else if (!(meta[name] instanceof Array)) {
    meta[name] = [meta[name], value];
  } else {
    meta[name].push(value);
  }
}
function parseMetadata(doc, select, epub) {
  const isEPUB3 = epub.version && epub.version.startsWith("3");
  const result = {};
  let dcSourceAdded = false;
  let dcSource = undefined;
  let dcSourceId = undefined;
  select('/opf:package/opf:metadata/dc:*', doc).forEach((dcElem) => {
    if (isEPUB3 && dcElem.localName === "source") {
      // if (!!dcElem.getAttribute("id")) {
        dcSource = dcElem.textContent;
        dcSourceId = dcElem.getAttribute("id");
      // }
      return;
    }
    addMeta(`dc:${dcElem.localName}`, dcElem.textContent, result);
  });
  select('/opf:package/opf:metadata/opf:meta', doc).forEach((meta) => {
    const prop = meta.getAttribute('property');
    const name = meta.getAttribute('name');
    const md = prop || name;

    // implies isEPUB3
    let refines = meta.getAttribute('refines');
    if (refines) {
      refines = refines.trim();
      if (refines.startsWith("#")) {
        refines = refines.substring(1);
      }
      refines = refines.trim();
      if (refines) {
        // isEPUB3 implied
        if (md === "source-of" && meta.textContent === "pagination" && dcSource && refines === dcSourceId) {
          dcSourceAdded = true;
          addMeta(`dc:source`, dcSource, result);
          return;
        }
        // we exclude most refined metadata such as audio duration for individual spine items, or title-type=subtitle for dc:title, etc.
        // ... but we preserve known global metadata:
        // here, this accessibility metadata can typically associated with a particular dcterms:conformsTo statement
        // (unfortunately in this simplified metadata parsing model, we lose refine semantics completely,
        // so multiple dcterms:conformsTo statements will not be explicitly linked to their associated a11y:cert* declarations)
        if (md !== "a11y:certifiedBy" && md !== "a11y:certifierCredential" && md !== "a11y:certifierReport") {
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
        // const a11yMetadata = require('../core/a11y-metadata');
        // a11yMetadata.A11Y_META
        const A11Y_META = [
          "schema:accessMode",
          "schema:accessibilityFeature",
          "schema:accessibilityHazard",
          "schema:accessibilitySummary",
          "schema:accessModeSufficient",

          "schema:accessibilityAPI",
          "schema:accessibilityControl",

          "a11y:certifiedBy",
          "a11y:certifierCredential",
          "a11y:certifierReport",
          "dcterms:conformsTo"
        ];
        const isEPUB2 = epub.version && epub.version.startsWith("2");
        if (isEPUB2 || !A11Y_META.includes(name)) {
          addMeta(name, content, result);
        }
      }
    }
  });

  if (isEPUB3 && dcSource && !dcSourceAdded) {
    // console.log("LINKS:", JSON.stringify(epub.links, null, 4));
    // console.log("METADATA 1:", JSON.stringify(result, null, 4));
    const confTo = [];
    if (result["dcterms:conformsTo"]) {
      if (Array.isArray(result["dcterms:conformsTo"])) {
        confTo.push(...result["dcterms:conformsTo"]);
      } else {
        confTo.push(result["dcterms:conformsTo"]);
      }
    }
    if (epub.links && epub.links["dcterms:conformsTo"]) {
      if (Array.isArray(epub.links["dcterms:conformsTo"])) {
        confTo.push(...epub.links["dcterms:conformsTo"]);
      } else {
        confTo.push(epub.links["dcterms:conformsTo"]);
      }
    }
    // console.log("confTo:", JSON.stringify(confTo, null, 4));
    // check for EPUB a11y v1.0
    if (
    // confTo &&
    // (
    //   Array.isArray(confTo) && confTo.find((item) => item.startsWith("http://www.idpf.org/epub/a11y/"))
    //   ||
    //   !Array.isArray(confTo) && confTo.startsWith("http://www.idpf.org/epub/a11y/")
    // )
    confTo.find((item) => item.startsWith("http://www.idpf.org/epub/a11y/"))
    ) {
      addMeta(`dc:source`, dcSource, result);
    }
    // console.log("METADATA 2:", JSON.stringify(result, null, 4));
  }

  return result;
}


function addLink(rel, href, link) {
  rel = rel.trim();
  href = href.trim();
  if (!link[rel]) {
    link[rel] = href;
  } else if (!(link[rel] instanceof Array)) {
    link[rel] = [link[rel], href];
  } else {
    link[rel].push(href);
  }
}
function parseLinks(doc, select) {
  const result = {};
  select('/opf:package/opf:metadata/opf:link', doc).forEach((link) => {

    const rel = link.getAttribute('rel');

    let refines = link.getAttribute('refines');
    if (refines) {
      refines = refines.trim();
      if (refines.startsWith("#")) {
        refines = refines.substring(1);
      }
      refines = refines.trim();
      if (refines) {
        // we exclude most refined metadata such as audio duration for individual spine items, or title-type=subtitle for dc:title, etc.
        // ... but we preserve known global metadata:
        // here, this accessibility metadata can typically associated with a particular dcterms:conformsTo statement
        // (unfortunately in this simplified metadata parsing model, we lose refine semantics completely,
        // so multiple dcterms:conformsTo statements will not be explicitly linked to their associated a11y:cert* declarations)
        if ( // rel !== "a11y:certifiedBy" &&
          rel !== "a11y:certifierCredential" && rel !== "a11y:certifierReport") {
          return;
        }
      }
    }

    addLink(rel, decodeURIComponent(link.getAttribute('href')), result);
  });
  return result;
}

// override the default of XHTML
EpubParser.prototype.setContentDocMediaType = function(mediaType) {
  this.contentDocMediaType = mediaType;
}

// returns true or false
EpubParser.prototype.parse = function(epubDir) {
  winston.info("Parsing EPUB");
  winston.verbose(`at location '${epubDir}'`);

  return new Promise((resolve, reject) => {
    const rootLexical = path.resolve(epubDir);
    const rootReal = fs.realpathSync(rootLexical);
    const packageDocPath = this.calculatePackageDocPath(epubDir, rootReal, rootLexical);
    if (packageDocPath === '') {
      winston.error('Package document not found.');
      reject(new Error("Package document not found."));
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

EpubParser.prototype.parseData = function(packageDocPath, epubDir, rootReal, rootLexical) {
  if (!rootLexical) rootLexical = path.resolve(epubDir);
  if (!rootReal) rootReal = fs.realpathSync(rootLexical);
  const content = fs.readFileSync(packageDocPath).toString();
  const doc = new DOMParser({onError:errorHandler}).parseFromString(removeUTF8BOM(content), 'application/xml');
  const select = xpath.useNamespaces(
    { opf: 'http://www.idpf.org/2007/opf',
      dc: 'http://purl.org/dc/elements/1.1/',
      xml: 'http://www.w3.org/XML/1998/namespace'
  });

  const langAttr = select('/opf:package/@xml:lang', doc)[0];
  this.opfLang = langAttr ? langAttr.nodeValue : undefined;

  const versionAttr = select('/opf:package/@version', doc)[0];
  this.version = versionAttr ? versionAttr.nodeValue : undefined;

  this.links = parseLinks(doc, select);
  this.metadata = parseMetadata(doc, select, this);

  // Index the manifest items by id once. One XPath query per spine item
  // re-sorts the whole manifest into document order every time, which makes
  // parsing quadratic in the manifest size (see #441).
  // The first item wins for a duplicate id, as with the XPath query's [0].
  const manifestItemsById = new Map();
  select('/opf:package/opf:manifest/opf:item', doc).forEach((item) => {
    const id = item.getAttribute('id');
    if (id !== null && !manifestItemsById.has(id)) {
      manifestItemsById.set(id, item);
    }
  });
  const selectManifestItem = (id) => {
    const item = manifestItemsById.get(`${id}`);
    return item ? [item] : [];
  };

  const tocSpine = [];
  var spineContainsNavDoc = undefined;
  const spineItemIdrefs = select('/opf:package/opf:spine/opf:itemref/@idref', doc);
  spineItemIdrefs.forEach((idref) => {
    const manifestItem = selectManifestItem(idref.nodeValue);
    if (manifestItem.length > 0) {
      const contentType = (manifestItem[0].getAttribute('media-type')||'').trim();
      if (this.contentDocMediaType === contentType) {

        var spineItem = new SpineItem();
        spineItem.relpath = decodeURIComponent(manifestItem[0].getAttribute('href'));
        // if (manifestItem[0].getAttribute('href').includes("%")) console.log(`${manifestItem[0].getAttribute('href')} ===> ${spineItem.relpath}`);
        spineItem.filepath = containedFilePath(rootReal, rootLexical, path.dirname(packageDocPath), spineItem.relpath);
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
        tocSpine.push(spineItem);

        if (!spineContainsNavDoc) {
          const props = (manifestItem[0].getAttribute('properties')||'').trim().replace(/\s\s+/g, ' ').split(' ');
          if (props.includes('nav')) {
            spineContainsNavDoc = spineItem;
          }
        }

        const moAttr = manifestItem[0].getAttribute('media-overlay');
        const smilManifestItem = selectManifestItem(moAttr);
        if (smilManifestItem.length > 0) {
          spineItem.mediaOverlay = {};
          spineItem.mediaOverlay.smilRelPath = decodeURIComponent(smilManifestItem[0].getAttribute('href'));
          spineItem.mediaOverlay.smilFilePath = containedFilePath(rootReal, rootLexical, path.dirname(packageDocPath), spineItem.mediaOverlay.smilRelPath);
          if (!spineItem.mediaOverlay.smilFilePath) {
            throw new Error(`Invalid media overlay path "${spineItem.mediaOverlay.smilRelPath}" in package document.`);
          }
          // spineItem.mediaOverlay.smilUrl = pathToFileURL(spineItem.mediaOverlay.smilFilePath).href;
          spineItem.mediaOverlay.smilRefs = this.parseSmilRefs(spineItem.mediaOverlay.smilFilePath, rootLexical);
        }

      } else if ('image/svg+xml' === contentType) {
        if (!this.hasSVGContentDocuments) {
          winston.warn('The SVG Content Documents in this EPUB will be ignored.');
          this.hasSVGContentDocuments = true;
        }
        tocSpine.push({ svgHref: manifestItem[0].getAttribute('href') });
      }
    }
  });

  const navDocRef = select('/opf:package/opf:manifest/opf:item'
                            + '[contains(concat(" ", normalize-space(@properties), " ")," nav ")]'
                            + '/@href', doc);
  if (navDocRef.length > 0) {
    const navDocPath = decodeURIComponent(navDocRef[0].nodeValue);
    const navDocFullPath = containedFilePath(rootReal, rootLexical, path.dirname(packageDocPath), navDocPath);
    if (!navDocFullPath) {
      throw new Error(`Invalid navigation document path "${navDocPath}" in package document.`);
    }
    const getTocPositions = this.hasSVGContentDocuments
      ? (hrefs) => findTocPositions(hrefs, navDocFullPath, tocSpine, path.dirname(packageDocPath), rootReal, rootLexical)
      : undefined;
    this.navDoc = parseNavDoc(navDocFullPath, epubDir, getTocPositions);

    this.navDoc.relpath = navDocPath;
    this.navDoc.filepath = navDocFullPath;
    this.navDoc.url = pathToFileURL(this.navDoc.filepath).href;

    if (spineContainsNavDoc) {
      if (spineContainsNavDoc.filepath !== navDocFullPath) {
        console.log("Nav Doc Spine DIFF PATHS!?", spineContainsNavDoc.filepath, navDocFullPath);
      }
    } else {
      var spi = new SpineItem();

      spi.relpath = navDocPath;
      spi.filepath = navDocFullPath;

      const o = this.parseContentDocTitleAndIds(spi.filepath);
      spi.title = o.titleText;
      spi.targetIDs = o.docIds;

      spi.url = pathToFileURL(spi.filepath).href;

      spi.notInReadingOrder = true;

      spi.archivePath = this.navDoc.src;
      this.contentDocs.push(spi);
    }
  }

  this.hasGuide = select('/opf:package/opf:guide', doc).length > 0;
  this.hasBindings = select('/opf:package/opf:bindings', doc).length > 0;
  this.hasManifestFallbacks = select('/opf:package/opf:manifest/opf:item[@fallback]', doc).length > 0;
};

EpubParser.prototype.parseSmilRefs = function(filepath, rootLexical) {
  const content = fs.readFileSync(filepath).toString();
  const doc = new DOMParser({onError:errorHandler}).parseFromString(removeUTF8BOM(content), 'application/xml');
  const select = xpath.useNamespaces({smil: "http://www.w3.org/ns/SMIL", epub: "http://www.idpf.org/2007/ops"});

  const arr = select('//smil:text[@src]', doc);
  let smilRefs = arr.map((o) => {
    let epubType = o.parentNode ? o.parentNode.getAttributeNS('http://www.idpf.org/2007/ops', 'type') : undefined;
    if (epubType) {
      epubType = epubType.trim();
    }
    if (!epubType) {
      epubType = undefined;
    }

    const src = o.getAttribute("src");
    const full = path.resolve(path.dirname(filepath), src);
    // SMIL src values can include a #fragment and are not read from disk here,
    // so only check lexically that the reference stays inside the EPUB.
    if (rootLexical && !isContained(rootLexical, full)) {
      winston.warn(`Ignoring SMIL reference outside the EPUB: "${src}" in "${path.basename(filepath)}".`);
      return undefined;
    }
    return {
      src,
      full,
      epubType
    };
  }).filter(Boolean);
  // console.log(arr.length, JSON.stringify(smilRefs, null, 4));

  return smilRefs;
}
EpubParser.prototype.parseContentDocTitleAndIds = function(filepath) {
  const content = fs.readFileSync(filepath).toString();
  const doc = new DOMParser({onError:errorHandler}).parseFromString(removeUTF8BOM(content), 'application/xhtml+xml');
  const select = xpath.useNamespaces({html: "http://www.w3.org/1999/xhtml", epub: "http://www.idpf.org/2007/ops"});
  const title = select('/html:html/html:head/html:title/text()', doc);
  let titleText = title.length > 0 ? title[0].nodeValue : "";

  const arr = select('//*[@id]', doc);
  let docIds = arr.map((o) => {
    let epubType = o.getAttributeNS('http://www.idpf.org/2007/ops', 'type');
    if (epubType) {
      epubType = epubType.trim();
    }
    if (!epubType) {
      epubType = undefined;
    }

    let role = o.getAttribute('role');
    if (role) {
      role = role.trim();
    }
    if (!role) {
      role = undefined;
    }
   return {
    id: o.getAttribute("id"),
    epubType,
    role
   };
  });
  // console.log(arr.length, JSON.stringify(docIds, null, 4));

  return {
    titleText, docIds
  };
}

EpubParser.prototype.calculatePackageDocPath = function(epubDir, rootReal, rootLexical) {
  if (!rootLexical) rootLexical = path.resolve(epubDir);
  if (!rootReal) rootReal = fs.realpathSync(rootLexical);
  const containerFilePath = `${epubDir}/META-INF/container.xml`;
  const content = fs.readFileSync(containerFilePath).toString();
  const doc = new DOMParser({onError:errorHandler}).parseFromString(removeUTF8BOM(content), 'application/xml');
  const select = xpath.useNamespaces({ ocf: 'urn:oasis:names:tc:opendocument:xmlns:container' });
  const rootfiles = select('/ocf:container/ocf:rootfiles/ocf:rootfile[@media-type="application/oebps-package+xml"]/@full-path', doc);
  // just grab the first one as we're not handling the case of multiple renditions
  if (rootfiles.length > 0) {
    const packageDocRelPath = decodeURIComponent(rootfiles[0].nodeValue);
    const packageDocPath = containedFilePath(rootReal, rootLexical, epubDir, packageDocRelPath);
    if (!packageDocPath) {
      throw new Error(`Invalid package document path "${packageDocRelPath}" in container.xml.`);
    }
    return packageDocPath;
  }
  return '';
}

function encodeURIComponent_RFC3986(str) {
    return encodeURIComponent(str)
        .replace(/[!'()*]/g, (c) => {
            return "%" + c.charCodeAt(0).toString(16);
        });
}

module.exports.SpineItem = SpineItem;
module.exports.EpubParser = EpubParser;

module.exports.encodeURIComponent_RFC3986 = encodeURIComponent_RFC3986;
