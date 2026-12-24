import path from 'node:path';

import type { AssertionJson, Report } from '@daisy/ace-report';
import { builders } from '@daisy/ace-report';
import type { EPUB, MetaValue, PackageDoc } from '@daisy/epub-utils';
import winston from 'winston';

import { A11Y_META, conformsToStrings, conformsToURLs } from '../core/a11y-metadata.js';
import { getCurrentLanguage, localize } from '../l10n/localize.js';

const ASSERTED_BY = 'Ace';
const MODE = 'automatic';
const KB_BASE = 'http://kb.daisy.org/publishing/';

/** The options of `newViolation()`. */
interface ViolationOptions {
  /** The severity of the violation, "serious" when omitted. */
  impact?: string | undefined;
  /** The identifier of the failed test, e.g. "epub-title". */
  title: string;
  /** The description of the test, e.g. "Ensure that a title is present". */
  testDesc: string;
  /** The description of the help page, e.g. "Publications must have a title". */
  resDesc: string;
  /** The path of the knowledge base page, relative to `KB_BASE`. */
  kbPath: string;
  /** The title of the knowledge base page. */
  kbTitle: string;
  /** The description of the rule, i.e. the result of the failed test. */
  ruleDesc: string;
}

/** A content document, or an element within a content document. */
interface DocEntry {
  /** Absolute path (with an optional `#id` fragment) of the document element. */
  full: string;
  /** Path (with an optional `#id` fragment) relative to the EPUB root. */
  relative: string;
  epubType?: string | undefined;
  role?: string | undefined;
}

/** An entry of the page list, or a page break in a content document. */
interface PageListEntry {
  full: string;
  relative: string;
  /** Whether the href has an `#id` fragment. */
  hasID: boolean;
  /** Set on the page list entry when no matching element was found. */
  noTargetID?: boolean | undefined;
  /** Set on the page list entry when the matching element is not a page break. */
  notPageBreak?: boolean | undefined;
}

/** An entry of the table of contents. */
interface TocEntry {
  full: string;
  relative: string;
  /** Set on the table of contents entry when no matching element was found. */
  noTargetID?: boolean | undefined;
}

function asString(arrayOrString: MetaValue | undefined): string {
  if (Array.isArray(arrayOrString) && arrayOrString.length > 0) {
    return asString(arrayOrString[0]);
  } else if (arrayOrString) {
    return arrayOrString.toString().trim();
  }
  return '';
}

export function newViolation({
  impact = 'serious',
  title,
  testDesc,
  resDesc,
  kbPath,
  kbTitle,
  ruleDesc,
}: ViolationOptions): AssertionJson {
  return new builders.AssertionBuilder()
    .withAssertedBy(ASSERTED_BY)
    .withMode(MODE)
    .withTest(
      new builders.TestBuilder()
        .withImpact(impact)
        .withTitle(title)
        .withDescription(testDesc)
        .withHelp(
          KB_BASE + (getCurrentLanguage() === 'ja' ? kbPath.replace(/^docs/, 'ja') : kbPath),
          kbTitle,
          resDesc,
        )
        .withRulesetTags(['EPUB'])
        .build(),
    )
    .withResult(new builders.ResultBuilder('fail').withDescription(ruleDesc).build())
    .build();
}

function newMetadataAssertion(name: string, impact = 'serious'): AssertionJson {
  return newViolation({
    impact,
    title: `metadata-${name.toLowerCase().replace('schema:', '')}`,
    testDesc: localize('checkepub.metadataviolation.testdesc', {
      name,
      interpolation: { escapeValue: false },
    }),
    resDesc: localize('checkepub.metadataviolation.resdesc', {
      name,
      interpolation: { escapeValue: false },
    }),
    kbPath: 'docs/metadata/schema.org/index.html',
    kbTitle: localize('checkepub.metadataviolation.kbtitle'),
    ruleDesc:
      impact == 'serious'
        ? localize('checkepub.metadataviolation.ruledesc', {
            name,
            interpolation: { escapeValue: false },
          })
        : localize('checkepub.metadataviolation.ruledesc_alt', {
            name,
            interpolation: { escapeValue: false },
          }),
  });
}
// newMetadataAssertion =>
// "metadataviolation"
//   "Add a '{{name}}' metadata property to the Package Document",
//   "Publications must declare the '{{name}}' metadata",
//   "Ensures a '{{name}}' metadata is present"

// otherwise custom newViolation() =>
// "metadatainvalid"
//   "Use one of the metadata values defined by schema.org",
//   "'{{name}}' metadata must be set to one of the expected values",
//   "Value '{{value}}' is invalid for '{{name}}' metadata"

function checkMetadata(assertions: builders.AssertionBuilder, epub: EPUB): boolean {
  let has_accessibilityFeature_printPageNumbersPageBreakMarkers = false;

  // https://www.w3.org/TR/epub-a11y-11/#sec-conf-reporting-pub
  const conformsTo = epub.metadata['dcterms:conformsTo'];
  if (conformsTo) {
    const name = 'dcterms:conformsTo';
    const values = Array.isArray(conformsTo) ? conformsTo : [conformsTo];
    for (const val of values) {
      if (
        (val.startsWith('EPUB Accessibility 1.1') && !conformsToStrings.includes(val)) ||
        (val.startsWith('http://www.idpf.org/epub/a11y/accessibility') &&
          !conformsToURLs.includes(val))
      ) {
        assertions.withAssertions(
          newViolation({
            impact: 'moderate',
            title: `metadata-${name.toLowerCase().replace('dcterms:', '')}-invalid`,
            testDesc: localize('checkepub.metadatainvalid.testdesc', {
              value: val,
              name,
              interpolation: { escapeValue: false },
            }),
            resDesc: localize('checkepub.metadatainvalid.resdesc', {
              name,
              interpolation: { escapeValue: false },
            }),
            kbPath: 'docs/metadata/evaluation.html',
            kbTitle: localize('checkepub.metadatainvalid.kbtitle'),
            ruleDesc: localize('checkepub.metadatainvalid.ruledesc', {
              name,
              interpolation: { escapeValue: false },
            }),
          }),
        );
      }
    }
  }

  // Check metadata values
  for (const name of Object.keys(A11Y_META)) {
    const meta = A11Y_META[name];
    const metadata = epub.metadata[name];
    if (!metadata) {
      // Report missing metadata if it is required or recommended
      if (meta.required) assertions.withAssertions(newMetadataAssertion(name));
      if (meta.recommended) assertions.withAssertions(newMetadataAssertion(name, 'moderate'));
    }
    // This causes a "earl:outcome" FAIL (not PASS), even with MINOR "earl:impact" :(
    // else if (meta.discouraged) {
    //   assertions.withAssertions(newViolation({
    //     impact: 'minor',
    //     title: `metadata-${name.toLowerCase().replace('schema:', '')}-deprecated`,
    //     testDesc: localize("checkepub.metadatadeprecated.testdesc", { name, interpolation: { escapeValue: false } }),
    //     resDesc: localize("checkepub.metadatadeprecated.resdesc", { name, interpolation: { escapeValue: false } }),
    //     kbPath: 'docs/metadata/schema.org/index.html',
    //     kbTitle: localize("checkepub.metadatadeprecated.kbtitle"),
    //     ruleDesc: localize("checkepub.metadatadeprecated.ruledesc", { name, interpolation: { escapeValue: false } })
    //   }));
    // }
    else {
      const values = Array.isArray(metadata) ? metadata : [metadata];

      // TODO?
      // "metadatamultiple" would be new localizable label for this kind of error!
      //   "A single occurence of schema.org metadata is expected",
      //   "Metadata '{{name}}' should not appear more than once",
      //   "Metadata '{{name}}' with value '{{value}}' is defined several times"
      // if (name === 'schema:accessibilitySummary' && values.length > 1) {
      //   assertions.withAssertions(newViolation({
      //     impact: 'minor',
      //     title: `metadata-${name.toLowerCase().replace('schema:', '')}-invalid`,
      //     testDesc: lxxocalize("checkepub.metadatamultiple.testdesc", { value, name, interpolation: { escapeValue: false } }),
      //     resDesc: lxxocalize("checkepub.metadatamultiple.resdesc", { name, interpolation: { escapeValue: false } }),
      //     kbPath: 'docs/metadata/schema.org/index.html',
      //     kbTitle: lxxocalize("checkepub.metadatamultiple.kbtitle"),
      //     ruleDesc: lxxocalize("checkepub.metadatamultiple.ruledesc", { name, interpolation: { escapeValue: false } })
      //   }))
      // }

      // effectively excludes schema:accessibilitySummary
      if (meta.allowedValues && !meta.discouraged) {
        const allowedValues = meta.allowedValues;

        if (
          values.length > 1 &&
          (name === 'schema:accessibilityFeature' || name === 'schema:accessibilityHazard')
        ) {
          if (values.includes('unknown')) {
            assertions.withAssertions(
              newViolation({
                impact: 'moderate',
                title: `metadata-${name.toLowerCase().replace('schema:', '')}-invalid`,
                testDesc: localize('checkepub.metadatainvalid.testdesc', {
                  value: 'unknown/...',
                  name,
                  interpolation: { escapeValue: false },
                }),
                resDesc: localize('checkepub.metadatainvalid.resdesc', {
                  name,
                  interpolation: { escapeValue: false },
                }),
                kbPath: 'docs/metadata/schema.org/index.html',
                kbTitle: localize('checkepub.metadatainvalid.kbtitle'),
                ruleDesc: localize('checkepub.metadatainvalid.ruledesc', {
                  name,
                  interpolation: { escapeValue: false },
                }),
              }),
            );
          }
          if (values.includes('none')) {
            assertions.withAssertions(
              newViolation({
                impact: 'moderate',
                title: `metadata-${name.toLowerCase().replace('schema:', '')}-invalid`,
                testDesc: localize('checkepub.metadatainvalid.testdesc', {
                  value: 'none/...',
                  name,
                  interpolation: { escapeValue: false },
                }),
                resDesc: localize('checkepub.metadatainvalid.resdesc', {
                  name,
                  interpolation: { escapeValue: false },
                }),
                kbPath: 'docs/metadata/schema.org/index.html',
                kbTitle: localize('checkepub.metadatainvalid.kbtitle'),
                ruleDesc: localize('checkepub.metadatainvalid.ruledesc', {
                  name,
                  interpolation: { escapeValue: false },
                }),
              }),
            );
          }
          if (name === 'schema:accessibilityHazard') {
            if (
              (values.includes('flashing') && values.includes('noFlashingHazard')) ||
              (values.includes('flashing') && values.includes('unknownFlashingHazard')) ||
              (values.includes('noFlashingHazard') && values.includes('unknownFlashingHazard'))
            ) {
              assertions.withAssertions(
                newViolation({
                  impact: 'moderate',
                  title: `metadata-${name.toLowerCase().replace('schema:', '')}-invalid`,
                  testDesc: localize('checkepub.metadatainvalid.testdesc', {
                    value: 'flashing/noFlashingHazard/unknownFlashingHazard',
                    name,
                    interpolation: { escapeValue: false },
                  }),
                  resDesc: localize('checkepub.metadatainvalid.resdesc', {
                    name,
                    interpolation: { escapeValue: false },
                  }),
                  kbPath: 'docs/metadata/schema.org/index.html',
                  kbTitle: localize('checkepub.metadatainvalid.kbtitle'),
                  ruleDesc: localize('checkepub.metadatainvalid.ruledesc', {
                    name,
                    interpolation: { escapeValue: false },
                  }),
                }),
              );
            }
            if (
              (values.includes('motionSimulation') &&
                values.includes('noMotionSimulationHazard')) ||
              (values.includes('motionSimulation') &&
                values.includes('unknownMotionSimultationHazard')) ||
              (values.includes('noMotionSimulationHazard') &&
                values.includes('unknownMotionSimultationHazard'))
            ) {
              assertions.withAssertions(
                newViolation({
                  impact: 'moderate',
                  title: `metadata-${name.toLowerCase().replace('schema:', '')}-invalid`,
                  testDesc: localize('checkepub.metadatainvalid.testdesc', {
                    value:
                      'motionSimulation/noMotionSimulationHazard/unknownMotionSimultationHazard',
                    name,
                    interpolation: { escapeValue: false },
                  }),
                  resDesc: localize('checkepub.metadatainvalid.resdesc', {
                    name,
                    interpolation: { escapeValue: false },
                  }),
                  kbPath: 'docs/metadata/schema.org/index.html',
                  kbTitle: localize('checkepub.metadatainvalid.kbtitle'),
                  ruleDesc: localize('checkepub.metadatainvalid.ruledesc', {
                    name,
                    interpolation: { escapeValue: false },
                  }),
                }),
              );
            }
            if (
              (values.includes('sound') && values.includes('noSoundHazard')) ||
              (values.includes('sound') && values.includes('unknownSoundHazard')) ||
              (values.includes('noSoundHazard') && values.includes('unknownSoundHazard'))
            ) {
              assertions.withAssertions(
                newViolation({
                  impact: 'moderate',
                  title: `metadata-${name.toLowerCase().replace('schema:', '')}-invalid`,
                  testDesc: localize('checkepub.metadatainvalid.testdesc', {
                    value: 'sound/noSoundHazard/unknownSoundHazard',
                    name,
                    interpolation: { escapeValue: false },
                  }),
                  resDesc: localize('checkepub.metadatainvalid.resdesc', {
                    name,
                    interpolation: { escapeValue: false },
                  }),
                  kbPath: 'docs/metadata/schema.org/index.html',
                  kbTitle: localize('checkepub.metadatainvalid.kbtitle'),
                  ruleDesc: localize('checkepub.metadatainvalid.ruledesc', {
                    name,
                    interpolation: { escapeValue: false },
                  }),
                }),
              );
            }
          }
        }

        values.forEach((value) => {
          // comma-separated only! (not space-separated)
          // regexp note: /\s\s+/g === /\s{2,}/g
          // no whitespace collapsing, individual items can contain (incorrect) whitespaces, which will be reported
          const splitValues =
            name === 'schema:accessModeSufficient'
              ? value
                  .trim()
                  .split(',')
                  .map((item) => item.trim())
                  .filter((item) => item.length)
              : [value];

          splitValues
            .filter((splitValue) => !allowedValues.includes(splitValue))
            .forEach((splitValue) => {
              assertions.withAssertions(
                newViolation({
                  impact: 'minor',
                  title: `metadata-${name.toLowerCase().replace('schema:', '')}-invalid`,
                  testDesc: localize('checkepub.metadatainvalid.testdesc', {
                    value: splitValue,
                    name,
                    interpolation: { escapeValue: false },
                  }),
                  resDesc: localize('checkepub.metadatainvalid.resdesc', {
                    name,
                    interpolation: { escapeValue: false },
                  }),
                  kbPath: 'docs/metadata/schema.org/index.html',
                  kbTitle: localize('checkepub.metadatainvalid.kbtitle'),
                  ruleDesc: localize('checkepub.metadatainvalid.ruledesc', {
                    name,
                    interpolation: { escapeValue: false },
                  }),
                }),
              );
            });

          // Check consistency of the printPageNumbers feature
          const has_accessibilityFeature_pageNavigation =
            name === 'schema:accessibilityFeature' && splitValues.includes('pageNavigation');

          has_accessibilityFeature_printPageNumbersPageBreakMarkers =
            has_accessibilityFeature_printPageNumbersPageBreakMarkers ||
            (name === 'schema:accessibilityFeature' &&
              (splitValues.includes('printPageNumbers') ||
                splitValues.includes('pageBreakMarkers')));

          if (
            has_accessibilityFeature_pageNavigation &&
            !epub.navDoc.hasPageList
            // || !has_accessibilityFeature_pageNavigation && epub.navDoc.hasPageList
          ) {
            assertions.withAssertions(
              newViolation({
                impact: 'moderate',
                title: `metadata-accessibilityFeature-printPageNumbers-nopagelist`,
                testDesc: localize('checkepub.metadataprintpagenumbers.testdesc', {}),
                resDesc: localize('checkepub.metadataprintpagenumbers.resdesc', {}),
                kbPath: 'docs/metadata/schema.org/index.html',
                kbTitle: localize('checkepub.metadataprintpagenumbers.kbtitle'),
                ruleDesc: localize('checkepub.metadataprintpagenumbers.ruledesc', {}),
              }),
            );
          }
        });
      }
    }
  }
  return has_accessibilityFeature_printPageNumbersPageBreakMarkers;
}

function checkMediaOverlays(epub: EPUB): builders.AssertionBuilder[] | undefined {
  if (!epub.contentDocs) {
    return undefined;
  }
  // console.log("EPUB", JSON.stringify(epub, null, 4));

  const docs: DocEntry[] = [];
  for (const doc of epub.contentDocs) {
    if (doc.notInReadingOrder) {
      // NavDoc artificially appended
      continue;
    }
    // docs.push({
    //   full: doc.filepath,
    //   relative: doc.relpath
    // });
    if (!doc.targetIDs) {
      continue;
    }
    for (const o of doc.targetIDs) {
      const epubType = o.epubType;
      const role = o.role;
      const isPageBreak = Boolean(
        epubType?.includes('pagebreak') || role?.includes('doc-pagebreak'),
      );
      if (!isPageBreak) {
        continue;
      }
      docs.push({
        full: doc.filepath + '#' + o.id,
        relative: doc.relpath + '#' + o.id,
        epubType,
        role,
      });
    }
  }
  // console.log("SPINE", JSON.stringify(docs, null, 4));

  let assertions: builders.AssertionBuilder[] | undefined = undefined;
  const assertionMap: Record<string, builders.AssertionBuilder> = {};

  for (const doc of epub.contentDocs) {
    if (doc.notInReadingOrder) {
      // NavDoc artificially appended
      continue;
    }
    if (!doc.mediaOverlay || !doc.mediaOverlay.smilRefs) {
      continue;
    }
    for (const smilRef of doc.mediaOverlay.smilRefs) {
      const isPageBreak = Boolean(smilRef.epubType?.includes('pagebreak'));
      if (isPageBreak) {
        continue;
      }
      const found = docs.find((d) => d.full === smilRef.full);
      if (found) {
        const resPath = doc.mediaOverlay.smilRelPath;
        let assertion = assertionMap[resPath];
        if (!assertion) {
          // console.log("ASS", resPath);
          const smilFilePath = doc.mediaOverlay.smilFilePath;
          const archivePath =
            epub.basedir && smilFilePath && path.relative(epub.basedir, smilFilePath);

          assertion = new builders.AssertionBuilder()
            .withSubAssertions()
            .withTestSubject(resPath, '', archivePath);
          assertionMap[resPath] = assertion;

          if (!assertions) {
            assertions = [];
          }
          assertions.push(assertion);
        }
        const ref = smilRef.src;
        assertion.withAssertions(
          newViolation({
            title: 'epub-pagelist-mediaoverlays',
            testDesc: localize('checkepub.mediaoverlaypagebreakviolation.testdesc', {
              ref,
              interpolation: { escapeValue: false },
            }),
            resDesc: localize('checkepub.mediaoverlaypagebreakviolation.resdesc', {
              ref,
              interpolation: { escapeValue: false },
            }),
            kbPath: 'docs/sync-media/index.html',
            kbTitle: localize('checkepub.mediaoverlaypagebreakviolation.kbtitle'),
            ruleDesc: localize('checkepub.mediaoverlaypagebreakviolation.ruledesc', {
              ref,
              interpolation: { escapeValue: false },
            }),
          }),
        );
      }
    }
  }

  return assertions;
}

function checkReadingOrder(epub: EPUB): builders.AssertionBuilder | undefined {
  if (!epub.navDoc || !epub.contentDocs) {
    return undefined;
  }

  const isFXL = epub.metadata['rendition:layout'] === 'pre-paginated';

  // The nav doc fields are assigned by `EpubParser.parseData()`.
  const navDocSrc = epub.navDoc.src as string;
  const navDocFilepath = epub.navDoc.filepath as string;
  // Keep the slash prefix that distinguishes this legacy URL from the aXe subject.
  const resPath = '/' + navDocSrc;

  const assertions = new builders.AssertionBuilder()
    .withSubAssertions()
    .withTestSubject(resPath, '', epub.navDoc.src);

  // console.log("EPUB", JSON.stringify(epub, null, 4));

  const docs: DocEntry[] = [];
  for (const doc of epub.contentDocs) {
    if (doc.notInReadingOrder) {
      // NavDoc artificially appended
      continue;
    }
    docs.push({
      full: doc.filepath,
      relative: doc.relpath,
    });
    if (!doc.targetIDs) {
      continue;
    }
    for (const o of doc.targetIDs) {
      docs.push({
        full: doc.filepath + '#' + o.id,
        relative: doc.relpath + '#' + o.id,
        epubType: o.epubType,
        role: o.role,
      });
    }
  }
  // console.log("SPINE", JSON.stringify(docs, null, 4));

  // triggers the "missing page break" error for completely absent navdoc/pagelist
  const pageListHrefs = epub.navDoc.pageListHrefs ?? [];
  const pageListFilePathsAndTargetIDs: PageListEntry[] = pageListHrefs.map((href) => {
    const arr = href.split('#');
    const filePath = path.join(path.dirname(navDocFilepath), arr[0]);
    const targetID = arr[1];
    const full = filePath + (targetID ? '#' + targetID : '');
    return {
      full,
      relative: href,
      hasID: Boolean(targetID),
    };
  });
  // console.log("PAGES", JSON.stringify(pageListFilePathsAndTargetIDs, null, 4));

  // we ignore order! (unlike table of contents check)
  // let pos = -1;
  let failed: PageListEntry | undefined = undefined;
  for (const page of pageListFilePathsAndTargetIDs) {
    failed = undefined;
    const found = docs.findIndex((doc) => page.full === doc.full);
    if (found === -1) {
      failed = page;
      failed.noTargetID = true;
      // console.log("PAGE FAIL 1", JSON.stringify(failed, null, 4));
    } else {
      const epubType = docs[found].epubType;
      const role = docs[found].role;
      const notPageBreak = !(epubType?.includes('pagebreak') || role?.includes('doc-pagebreak'));
      if (
        notPageBreak &&
        !isFXL &&
        page.hasID
        // || pos >= 0 && found < pos
      ) {
        failed = page;
        failed.notPageBreak = notPageBreak;
        // console.log("PAGE FAIL 2", found, pos, JSON.stringify(failed, null, 4));
      }
      // pos = found;
    }

    if (failed) {
      const ref =
        failed.relative +
        (failed.notPageBreak ? ' [epub:type="pagebreak"!?]' : failed.noTargetID ? ' [id!?]' : '');
      assertions.withAssertions(
        newViolation({
          impact: failed.notPageBreak ? 'minor' : 'serious',
          title: 'epub-pagelist-broken',
          testDesc: localize('checkepub.pagelistbrokenviolation.testdesc', {
            ref,
            interpolation: { escapeValue: false },
          }),
          resDesc: localize('checkepub.pagelistbrokenviolation.resdesc', {
            ref,
            interpolation: { escapeValue: false },
          }),
          kbPath: 'docs/navigation/pagelist.html',
          kbTitle: localize('checkepub.pagelistbrokenviolation.kbtitle'),
          ruleDesc: localize('checkepub.pagelistbrokenviolation.ruledesc', {
            ref,
            interpolation: { escapeValue: false },
          }),
        }),
      );
      // break; MAKE SURE failed IS RESET TO undefined at each loop iteration
    }
  }
  if (!isFXL) {
    for (const doc of docs) {
      const epubType = doc.epubType;
      const role = doc.role;
      const isPageBreak = Boolean(
        epubType?.includes('pagebreak') || role?.includes('doc-pagebreak'),
      );
      if (!isPageBreak) {
        continue;
      }
      const foundPage = pageListFilePathsAndTargetIDs.find((p) => p.full === doc.full);
      if (!foundPage) {
        const ref = doc.relative;
        assertions.withAssertions(
          newViolation({
            title: 'epub-pagelist-missing-pagebreak',
            testDesc: localize('checkepub.missingpagebreakviolation.testdesc', {
              ref,
              interpolation: { escapeValue: false },
            }),
            resDesc: localize('checkepub.missingpagebreakviolation.resdesc', {
              ref,
              interpolation: { escapeValue: false },
            }),
            kbPath: 'docs/navigation/pagelist.html',
            kbTitle: localize('checkepub.missingpagebreakviolation.kbtitle'),
            ruleDesc: localize('checkepub.missingpagebreakviolation.ruledesc', {
              ref,
              interpolation: { escapeValue: false },
            }),
          }),
        );
      }
    }
  }
  const tocHrefs = epub.navDoc.tocHrefs;
  if (tocHrefs) {
    const tocFilePathsAndTargetIDs: TocEntry[] = tocHrefs.map((href) => {
      const arr = href.split('#');
      const filePath = path.join(path.dirname(navDocFilepath), arr[0]);
      const targetID = arr[1];
      const full = filePath + (targetID ? '#' + targetID : '');
      return {
        full,
        relative: href,
      };
    });
    // console.log("TOC", JSON.stringify(tocFilePathsAndTargetIDs, null, 4));

    let pos = -1;
    let failed: TocEntry | undefined = undefined;
    for (const toc of tocFilePathsAndTargetIDs) {
      failed = undefined;
      const found = docs.findIndex((doc) => toc.full === doc.full);
      if (found === -1) {
        failed = toc;
        failed.noTargetID = true;
        // console.log("TOC FAIL 1", JSON.stringify(failed, null, 4));
      } else {
        if (pos >= 0 && found < pos) {
          failed = toc;
          // console.log("TOC FAIL 2", found, pos, JSON.stringify(failed, null, 4));
        }
        pos = found;
      }

      if (failed) {
        const ref = failed.relative + (failed.noTargetID ? ' [id!?]' : '');
        assertions.withAssertions(
          newViolation({
            title: 'epub-toc-order',
            testDesc: localize('checkepub.ordertocviolation.testdesc', {
              ref,
              interpolation: { escapeValue: false },
            }),
            resDesc: localize('checkepub.ordertocviolation.resdesc', {
              ref,
              interpolation: { escapeValue: false },
            }),
            kbPath: 'docs/navigation/toc.html',
            kbTitle: localize('checkepub.ordertocviolation.kbtitle'),
            ruleDesc: localize('checkepub.ordertocviolation.ruledesc', {
              ref,
              interpolation: { escapeValue: false },
            }),
          }),
        );
        break; // NO NEED TO MAKE SURE failed IS RESET TO undefined at each loop iteration
      }
    }
  }

  return assertions;
}

function checkTitle(assertions: builders.AssertionBuilder, epub: EPUB): void {
  const title = asString(epub.metadata['dc:title']);
  if (title === '') {
    assertions.withAssertions(
      newViolation({
        title: 'epub-title',
        testDesc: localize('checkepub.titleviolation.testdesc'),
        resDesc: localize('checkepub.titleviolation.resdesc'),
        kbPath: '',
        kbTitle: localize('checkepub.titleviolation.kbtitle'),
        ruleDesc: localize('checkepub.titleviolation.ruledesc'),
      }),
    );
  }
}

function checkPageSource(assertion: builders.AssertionBuilder, epub: EPUB): void {
  const dcSource = epub.metadata['dc:source'];
  const pageBreakSource = epub.metadata['pageBreakSource'];
  const renditionLayout = epub.metadata['rendition:layout'];
  if (
    epub.navDoc.hasPageList &&
    // https://github.com/daisy/ace/issues/403
    // a11y: pageBreakSource vs. pageBreakSource?? (examples were inconsistent, now fixed)
    // https://www.w3.org/publishing/a11y/page-source-id/#examples
    // https://www.w3.org/TR/epub-a11y-tech-11/#pageSource
    // https://www.w3.org/TR/epub/#sec-default-vocab
    // https://github.com/w3c/epub-specs/issues/2667
    // https://github.com/w3c/epub-specs/pull/2668
    // EPUBCHECK: https://github.com/w3c/epubcheck/issues/1491 + https://github.com/w3c/epubcheck/issues/1491 + https://github.com/w3c/epubcheck/pull/1507
    (!dcSource || dcSource.toString() === '') &&
    (!pageBreakSource || pageBreakSource.toString() === '') &&
    (!renditionLayout || renditionLayout.toString() !== 'pre-paginated')
  ) {
    assertion.withAssertions(
      newViolation({
        title: 'epub-pagesource',
        testDesc: localize('checkepub.pagesourceviolation.testdesc'),
        resDesc: localize('checkepub.pagesourceviolation.resdesc'),
        kbPath: 'docs/navigation/pagelist.html',
        kbTitle: localize('checkepub.pagesourceviolation.kbtitle'),
        ruleDesc: localize('checkepub.pagesourceviolation.ruledesc'),
      }),
    );
  }
}

/** The result of checking the package document of an EPUB. */
export interface EpubCheckResult {
  /** The assertion of the package document (without the sub-assertions added by `checker`). */
  assertion: builders.AssertionBuilder;
  /** Whether the EPUB declares the `printPageNumbers` / `pageBreakMarkers` feature. */
  has_accessibilityFeature_printPageNumbersPageBreakMarkers: boolean;
}

export function check(epub: EPUB, report: Report): Promise<EpubCheckResult> {
  winston.info('Checking package...');
  // Assigned by `EpubParser.parseData()` before any check is performed.
  const packageDoc = epub.packageDoc as PackageDoc;
  const assertion = new builders.AssertionBuilder()
    .withSubAssertions()
    .withTestSubject(packageDoc.src, asString(epub.metadata['dc:title']), packageDoc.src);

  // const isEPUB3 = epub.version && epub.version.startsWith("3");
  const isEPUB2 = epub.version?.startsWith('2') ?? false;
  if (!isEPUB2 && !epub.opfLang) {
    assertion.withAssertions(
      newViolation({
        // impact: 'serious', DEFAULT
        title: 'epub-lang',
        testDesc: localize('checkepub.langmissing.testdesc'),
        resDesc: localize('checkepub.langmissing.resdesc'),
        kbPath: 'docs/epub/language.html',
        kbTitle: localize('checkepub.langmissing.kbtitle'),
        ruleDesc: localize('checkepub.langmissing.ruledesc'),
      }),
    );
  }

  const assertionRO = checkReadingOrder(epub);

  const assertionsMO = checkMediaOverlays(epub);

  // Check a11y metadata
  const has_accessibilityFeature_printPageNumbersPageBreakMarkers = checkMetadata(assertion, epub);

  // Check presence of a title
  checkTitle(assertion, epub);

  // Check page list is sourced
  checkPageSource(assertion, epub);

  if (assertionRO) {
    const builtAssertionsRO = assertionRO.build();
    report.addAssertions(builtAssertionsRO);
  }

  if (assertionsMO) {
    for (const ass of assertionsMO) {
      const builtAssertionsMO = ass.build();
      report.addAssertions(builtAssertionsMO);
    }
  }

  // const builtAssertions = assertion.build();
  // report.addAssertions(builtAssertions);

  // Report the Nav Doc
  report.addEPUBNav(epub.navDoc);

  // Report package properties
  report.addProperties({
    hasManifestFallbacks: epub.hasManifestFallbacks,
    hasBindings: epub.hasBindings,
    hasSVGContentDocuments: epub.hasSVGContentDocuments,
  });

  // winston.info(`- ${epub.packageDoc.src}: ${
  //   (builtAssertions.assertions && builtAssertions.assertions.length > 0)
  //     ? builtAssertions.assertions.length
  //     : 'No'} issues found`);

  return Promise.resolve({
    assertion,
    has_accessibilityFeature_printPageNumbersPageBreakMarkers,
  });
}
