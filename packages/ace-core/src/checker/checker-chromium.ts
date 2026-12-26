import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import fs from 'fs-extra';
import pMap from 'p-map';
import tmp from 'tmp';
import winston from 'winston';

import { axe2ace } from '@daisy/ace-report-axe';
import type { EPUB } from '@daisy/epub-utils';

import type { AxeRunner, DocumentCheckResult, ExtractedResource } from './axe-runner.js';

/** A content document (spine item) of an EPUB. */
type SpineItem = EPUB['contentDocs'][number];

const DISABLE_CONCURRENT_TO_DEBUG_INDIVIDUAL_SPINE_ITEM = false;

const LOG_DEBUG_URLS = process.env.LOG_DEBUG_URLS === '1';

const require = createRequire(import.meta.url);

tmp.setGracefulCleanup();

const scripts = [
  // require.resolve('../scripts/function-bind-bound-object.js'),
  // require.resolve('../scripts/vendor/outliner.min.js'),
  path.resolve(require.resolve('@daisy/axe-core-for-ace'), '../axe.js'),
  // require.resolve('../scripts/axe-patch-aria-roles.js'),
  // require.resolve('../scripts/axe-patch-is-aria-role-allowed.js'),
  // require.resolve('../scripts/axe-patch-only-list-items.js'),
  // require.resolve('../scripts/axe-patch-listitem.js'),
  require.resolve('../scripts/ace-axe.js'),
  require.resolve('../scripts/ace-extraction.js'),
];

/** Narrows `value` to the arrays of resources that Ace extracts. */
function isExtractedResourceArray(value: unknown): value is ExtractedResource[] {
  return Array.isArray(value);
}

async function checkSingle(
  spineItem: SpineItem,
  epub: EPUB,
  lang: string | undefined,
  doNotReportMedia: boolean,
  axeRunner: AxeRunner,
): Promise<DocumentCheckResult> {
  winston.verbose(`- Processing ${spineItem.relpath}`);
  try {
    if (LOG_DEBUG_URLS) {
      console.log('....... URL 1');
      console.log(spineItem.url);
      console.log(spineItem.filepath);
      console.log(spineItem.relpath);
    }
    let url = spineItem.url;
    const ext = path.extname(spineItem.filepath);

    // File extensions other than 'xhtml' or 'html' are not propertly loaded
    // by puppeteer, so we copy the file to a new `.xhtml` temp file.
    if (
      !process.versions['electron'] && // The Electron-based Axe runner handles .xml files just fine
      ext !== '.xhtml' &&
      ext !== '.html'
    ) {
      winston.warn(`Copying document with extension '${ext}' to a temporary '.xhtml' file…`);
      const tmpdir = tmp.dirSync({ unsafeCleanup: true }).name;
      const tmpFile = path.join(tmpdir, `${path.basename(spineItem.filepath, ext)}.xhtml`);
      fs.copySync(spineItem.filepath, tmpFile);

      // does encodeURI() as per https://tools.ietf.org/html/rfc3986#section-3.3 in a nutshell: encodeURI(`file://${tmpFile}`).replace(/[?#]/g, encodeURIComponent)
      url = pathToFileURL(tmpFile).href;
      // url = "file://" + encodeURI(tmpFile);

      winston.debug(`checking copied file at ${tmpFile}`);
    }

    if (LOG_DEBUG_URLS) {
      console.log('....... URL 2');
      console.log(url);
    }

    const scriptContents: string[] = [];

    if (process.env.AXE_SKIP_COLOR_CONTRAST) {
      scriptContents.push(`window.__skipColorContrast__=true;`);
    }

    let localePath = '';
    try {
      winston.debug(`- Axe locale: [${lang}]`);

      // https://github.com/dequelabs/axe-core#localization
      // https://github.com/dequelabs/axe-core/tree/develop/locales

      if (lang && lang !== 'en' && !lang.startsWith('en-')) {
        // default English built into Axe source code
        localePath = path.resolve(
          require.resolve('@daisy/axe-core-for-ace'),
          `../locales/${lang}.json`,
        );
        if (fs.existsSync(localePath)) {
          const localeStr = fs.readFileSync(localePath, { encoding: 'utf8' });
          const localeScript = `window.__axeLocale__=${localeStr};`;
          scriptContents.push(localeScript);
        } else {
          winston.debug(`- Axe locale missing? [${lang}] => ${localePath}`);
        }
      }

      // let localizedScript = "";
      // const rawJson = getRawResourcesForCurrentLanguage();

      // ["axecheck", "axerule"].forEach((checkOrRule) => {
      //   const checkOrRuleKeys = Object.keys(rawJson[checkOrRule]);
      //   for (const checkOrRuleKey of checkOrRuleKeys) {
      //     const msgs = Object.keys(rawJson[checkOrRule][checkOrRuleKey]);
      //     for (const msg of msgs) {
      //       const k = `_xx_aceLocalize__${checkOrRule}_${checkOrRuleKey}_${msg}`;
      //       let v = rawJson[checkOrRule][checkOrRuleKey][msg];
      //       if (v) {
      //         v = v.replace(/"/g, '\\"');
      //       }
      //       localizedScript += `window['${k}']="${v}";\n`;
      //     }
      //   }
      // });
      // scriptContents.push(localizedScript);
    } catch (err) {
      console.log(err);
      winston.verbose(err);
      winston.debug(`- Axe locale problem? [${lang}] => ${localePath}`);
    }

    //  || process && process.env && process.env.ACE_DO_NOT_REPORT_MEDIA_RESOURCES
    if (doNotReportMedia) scriptContents.push(`window.__skipExpensiveContentExtractions__=true;`);

    if (DISABLE_CONCURRENT_TO_DEBUG_INDIVIDUAL_SPINE_ITEM)
      console.log(
        'BEFORE axeRunner... ',
        lang,
        url,
        JSON.stringify(spineItem, null, 4),
        JSON.stringify(scripts, null, 4),
        JSON.stringify(scriptContents, null, 4),
      ); // JSON.stringify(epub, null, 4)
    const results = await axeRunner.run(url, scripts, scriptContents, epub.basedir);
    if (DISABLE_CONCURRENT_TO_DEBUG_INDIVIDUAL_SPINE_ITEM) console.log('AFTER axeRunner. ', url);

    // Post-process results
    if (!results.axe) {
      results.assertions = [];
    } else {
      results.assertions = await axe2ace(spineItem, results.axe, lang);
      delete results.axe;
    }

    const subAssertions = Array.isArray(results.assertions)
      ? undefined
      : results.assertions?.assertions;
    const issueCount = subAssertions?.length ?? 0;
    winston.info(`- ${spineItem.relpath}: ${issueCount > 0 ? issueCount : 'No'} issues found`);

    // Resolve path and locators for extracted data
    const data = results.data;
    if (data != null) {
      // Assigned by `EPUB.extract()` before any content document is checked.
      const basedir = epub.basedir as string;
      for (const key of Object.getOwnPropertyNames(data)) {
        const entries = data[key];
        if (!isExtractedResourceArray(entries)) continue;
        for (const item of entries) {
          if (item.src) {
            if (Array.isArray(item.src)) {
              item.src = item.src.map((srcItem) => {
                const src = srcItem.src;
                if (typeof src === 'string' && src) {
                  if (LOG_DEBUG_URLS) {
                    console.log('----- ITEMs SRC 1');
                    console.log(src);
                  }
                  srcItem.path = path.resolve(
                    path.dirname(spineItem.filepath),
                    decodeURIComponent(src),
                  );
                  if (LOG_DEBUG_URLS) {
                    console.log('----- ITEMs SRC 2');
                    console.log(srcItem.path);
                  }
                  srcItem.src = path.relative(basedir, srcItem.path).replace(/\\/g, '/');
                  if (LOG_DEBUG_URLS) {
                    console.log('----- ITEMs SRC 3');
                    console.log(srcItem.src);
                  }
                }
                return srcItem;
              });
            } else {
              if (LOG_DEBUG_URLS) {
                console.log('----- ITEM SRC 1');
                console.log(item.src);
              }
              item.path = path.resolve(
                path.dirname(spineItem.filepath),
                decodeURIComponent(item.src),
              );
              if (LOG_DEBUG_URLS) {
                console.log('----- ITEM SRC 2');
                console.log(item.path);
              }
              item.src = path.relative(basedir, item.path).replace(/\\/g, '/');
              if (LOG_DEBUG_URLS) {
                console.log('----- ITEM SRC 3');
                console.log(item.src);
              }
            }
            if (item.cfi) {
              if (LOG_DEBUG_URLS) {
                console.log('----- CFI 1');
                console.log(spineItem.relpath);
                console.log(item.cfi);
              }
              // encodeURIComponent_RFC3986
              item.location = `${encodeURI(spineItem.relpath)}#epubcfi(${encodeURI(item.cfi)})`;
              if (LOG_DEBUG_URLS) {
                console.log('----- CFI 2');
                console.log(item.location);
              }
              delete item.cfi;
            }
          }
        }
      }
    }
    return results;
  } catch (err) {
    console.log(err);
    winston.debug(
      `Error when running HTML checks: ${err instanceof Error ? err.message : String(err)}`,
    );
    if (err instanceof Error && err.stack) winston.debug(err.stack);

    throw new Error(
      `Failed to check Content Document '${spineItem.relpath}': ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
}

export async function check(
  epub: EPUB,
  lang: string | undefined,
  doNotReportMedia: boolean,
  axeRunner: AxeRunner,
  continueOnError: boolean,
): Promise<(DocumentCheckResult | null)[]> {
  await axeRunner.launch();
  winston.info('Checking documents...');
  try {
    const results = await pMap(
      epub.contentDocs,
      async (doc) => {
        // When continueOnError is set, a single hung / crashing document
        // logs a warning and yields a null result, letting the rest of the
        // audit finish. Without the flag we preserve the original behavior:
        // pMap's default fail-fast bubbles the first per-doc rejection up
        // and aborts the whole run.
        if (!continueOnError) {
          return checkSingle(doc, epub, lang, doNotReportMedia, axeRunner);
        }
        try {
          return await checkSingle(doc, epub, lang, doNotReportMedia, axeRunner);
        } catch (err) {
          const which = (doc && (doc.relpath || doc.filepath)) || '?';
          winston.warn(
            `Skipping document ${which} (continueOnError): ${err && (err as any).message ? (err as any).message : err}`,
          );
          return null;
        }
      }, // not AWAIT'ed! (pMap takes the Promise)
      {
        concurrency: DISABLE_CONCURRENT_TO_DEBUG_INDIVIDUAL_SPINE_ITEM ? 1 : axeRunner.concurrency,
      },
    );
    await axeRunner.close();
    return continueOnError ? results.filter((r) => !!r) : results;
  } catch (err) {
    winston.error(`Ace HTML check error: ${err instanceof Error ? err.message : String(err)}`);
    if (err instanceof Error && err.stack) winston.debug(err.stack);

    await axeRunner.close();

    throw new Error(err instanceof Error ? err.message : String(err));
  }
}
