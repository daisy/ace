import { type AssertionJson, builders } from '@daisy/ace-report';
import winston from 'winston';

import { kbMap } from './axe-rules-kb-mapping.js';
import { getCurrentLanguage, localize, setCurrentLanguage } from './l10n/localize.js';

/** Another node involved in a check, as reported in `relatedNodes`. */
export interface AxeRelatedNode {
  html?: string | undefined;
  target?: string[] | undefined;
  /** EPUB CFI of `target`, as added by Ace. */
  targetCFI?: string[] | undefined;
  [key: string]: unknown;
}

/** The result of a single aXe check, as found in `any` / `all` / `none`. */
export interface AxeCheck {
  relatedNodes?: AxeRelatedNode[] | undefined;
  [key: string]: unknown;
}

/** A node that fails a rule. */
export interface AxeNode {
  /** The outer HTML of the failing node. */
  html: string;
  /** The CSS selectors of the failing node. */
  target: string[];
  /** EPUB CFI of `target`, as added by Ace. */
  targetCFI?: string[] | undefined;
  /** The human-readable summary of the failure(s), in English. */
  failureSummary?: string | undefined;
  any?: AxeCheck[] | undefined;
  all?: AxeCheck[] | undefined;
  none?: AxeCheck[] | undefined;
  [key: string]: unknown;
}

/** A violated aXe rule, and the nodes that fail it. */
export interface AxeViolation {
  /** The aXe rule ID, e.g. "image-alt". */
  id: string;
  /** The severity of the violation, as determined by aXe. */
  impact: string;
  description: string;
  help: string;
  /** The ruleset tags of the rule, e.g. "wcag2a". */
  tags: string[];
  nodes: AxeNode[];
  [key: string]: unknown;
}

/**
 * The subset of the aXe results that an Ace report needs.
 *
 * @see https://github.com/dequelabs/axe-core/blob/develop/doc/API.md#results-object
 */
export interface AxeResults {
  violations: AxeViolation[];
  [key: string]: unknown;
}

/** The subset of an EPUB spine item (content document) an Ace assertion needs. */
export interface AxeSpineItem {
  /** Path of the content document, relative to the EPUB root. */
  relpath: string;
  title?: string | undefined;
  archivePath?: string;
}

/**
 * Converts the aXe results of a single content document to an EARL assertion.
 *
 * @param spineItem - The content document that was checked by aXe.
 * @param axeResults - The aXe results for that content document.
 * @param lang - The language to output the assertion in, if it is enabled.
 * @returns The assertion, with its sub-assertions, in the current language.
 */
export async function axe2ace(
  spineItem: AxeSpineItem,
  axeResults: AxeResults,
  lang?: string,
): Promise<AssertionJson> {
  return new Promise<AssertionJson>((resolve) => {
    winston.verbose(`Converting aXe results to ace for ${spineItem.relpath}`);

    function l10nDoneCallback(): void {
      const currentLanguage = getCurrentLanguage();

      // the content doc-level assertion
      const assertion = new builders.AssertionBuilder()
        .withSubAssertions()
        .withTestSubject(spineItem.relpath, spineItem.title, spineItem.archivePath);
      // process aXe's individual checks for a single content document
      for (const violation of axeResults.violations) {
        const kbDoc = Object.hasOwn(kbMap.map, violation.id) ? kbMap.map[violation.id] : undefined;
        const kbURL =
          kbDoc === undefined
            ? kbMap.baseUrl + (currentLanguage === 'ja' ? 'ja' : '')
            : kbMap.baseUrl +
              (currentLanguage === 'ja' ? kbDoc.url.replace(/^docs/, 'ja') : kbDoc.url);
        let kbTitle = kbDoc === undefined ? '??' : kbDoc.title;
        if (kbTitle === '??') {
          winston.verbose(`Couldn’t find KB key for rule '${violation.id}'`);
          kbTitle = localize('nokb');
        }
        const test = new builders.TestBuilder()
          .withImpact(violation.impact)
          .withTitle(violation.id)
          .withDescription(violation.description)
          .withHelp(kbURL, kbTitle, violation.help)
          .withRulesetTags(violation.tags) // .map(t => t.replace("wcag2a", "wcag21a")) TO TEST TAG FILTERING IN HTML REPORT
          .build();

        for (const node of violation.nodes) {
          let description = node.failureSummary ?? '';

          // https://github.com/dequelabs/axe-core/blob/v3.2.2/lib/core/reporters/helpers/failure-summary.js
          // // https://github.com/dequelabs/axe-core/blob/v3.2.2/lib/misc/none-failure-summary.json#L4
          // Fix all of the following:
          // // https://github.com/dequelabs/axe-core/blob/v3.2.2/locales/fr.json#L664
          // Corriger tous les éléments suivants :
          // // https://github.com/dequelabs/axe-core/blob/v3.2.2/lib/misc/any-failure-summary.json#L4
          // Fix any of the following:
          // // https://github.com/dequelabs/axe-core/blob/v3.2.2/locales/fr.json#L656
          // Corriger l’un des éléments suivants :

          // TODO: this is a hacky way to fix the Axe bug that forces the wrong language (en) into `failureSummary`.
          description = description.replace(/Fix any of the following:/g, '');
          description = description.replace(/Fix all of the following:/g, '');
          description = description.trim();
          description = description.replace(/[\n]+/g, '\n');
          description = description.replace(/\n/g, ' --- ');
          description = description.replace(/\s+/g, ' ');
          description = description.replace(/ --- /g, '\n');

          const target = [...node.target];
          const targetCFI = [...(node.targetCFI ?? [])];
          let html = node.html;

          const allAnyArrayItems: AxeCheck[] = [];
          if (node.any) {
            allAnyArrayItems.push(...node.any);
          }
          if (node.all) {
            allAnyArrayItems.push(...node.all);
          }
          for (const item of allAnyArrayItems) {
            for (const relatedNode of item.relatedNodes ?? []) {
              const relatedTarget = relatedNode.target?.[0];
              const relatedTargetCFI = relatedNode.targetCFI?.[0];
              if (
                relatedNode.html &&
                relatedTarget &&
                relatedTargetCFI &&
                relatedNode.target?.length &&
                relatedNode.targetCFI?.length
              ) {
                html += ' <!--##--> ';
                html += relatedNode.html;

                target.push(relatedTarget);
                targetCFI.push(relatedTargetCFI);
              }
            }
          }

          assertion.withAssertions(
            new builders.AssertionBuilder()
              .withAssertedBy('aXe')
              .withMode('automatic')
              .withTest(test)
              .withResult(
                new builders.ResultBuilder('fail')
                  .withDescription(description)
                  .withPointer(target, targetCFI)
                  .withHTML(html)
                  .build(),
              )
              .build(),
          );
        }
      }

      resolve(assertion.build());
    }

    if (lang) {
      setCurrentLanguage(lang, l10nDoneCallback);
    } else {
      l10nDoneCallback();
    }
  });
}
