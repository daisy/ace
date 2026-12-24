import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import escape from 'escape-html';
import handlebars from 'handlebars';

import { localizer } from './l10n/localize.js';
import type { EarlPointer, Metadata, ReportJson } from './report-builders.js';

const currentDir = path.dirname(fileURLToPath(import.meta.url));

const LOG_DEBUG_URLS = process.env.LOG_DEBUG_URLS === '1';

/** The severity of a violation. */
export type Impact = 'critical' | 'serious' | 'moderate' | 'minor';

/** The number of violations per impact, and in total. */
export interface ImpactCounts {
  critical: number;
  serious: number;
  moderate: number;
  minor: number;
  total: number;
}

/** Violation counts, keyed by ruleset (and `total` / `other`). */
export type ViolationStats = Record<string, ImpactCounts>;

/** The valid values for each violation filter type. */
export type ViolationFilters = Record<string, string[]>;

/** A single violation, in the flat list consumed by the HTML template. */
export interface Violation {
  file: string;
  fileTitle: string;
  engine: string;
  kburl: string;
  kbtitle: string;
  rule: string;
  desc: string;
  pointer?: EarlPointer | undefined;
  impact: string;
  location: string;
  rulesetTags: string[];
  applicableRulesetTag: string;
  html?: string | undefined;
}

interface FlatTestSubject {
  url: string;
  'dct:title': string;
}

interface FlatTestResult {
  'dct:description': string;
  'earl:pointer'?: EarlPointer | undefined;
  html?: string | undefined;
}

interface FlatHelpInfo {
  url: string;
  'dct:title': string;
  'dct:description'?: string | undefined;
}

interface FlatTest {
  'dct:title': string;
  'dct:description'?: string | undefined;
  'earl:impact': string;
  rulesetTags: string[];
  help: FlatHelpInfo;
}

interface FlatAssertionItem {
  'earl:assertedBy': string;
  'earl:test': FlatTest;
  'earl:result': FlatTestResult;
}

interface FlatAssertion {
  'earl:testSubject': FlatTestSubject;
  assertions?: FlatAssertionItem[] | undefined;
}

// summarize the violation ruleset and impact data
function collectViolationStats(flatListOfViolations: Violation[]): ViolationStats {
  const rulesetTags = [
    'wcag2a',
    'wcag2aa',
    'wcag2aaa',
    'wcag21a',
    'wcag21aa',
    'wcag21aaa',
    'wcag22a',
    'wcag22aa',
    'wcag22aaa',
    'EPUB',
    'best-practice',
  ];

  const emptyCounts = (): ImpactCounts => ({
    critical: 0,
    serious: 0,
    moderate: 0,
    minor: 0,
    total: 0,
  });

  const summaryData: ViolationStats = {
    wcag2a: emptyCounts(),
    wcag2aa: emptyCounts(),
    wcag2aaa: emptyCounts(),
    wcag21a: emptyCounts(),
    wcag21aa: emptyCounts(),
    wcag21aaa: emptyCounts(),
    wcag22a: emptyCounts(),
    wcag22aa: emptyCounts(),
    wcag22aaa: emptyCounts(),
    EPUB: emptyCounts(),
    'best-practice': emptyCounts(),
    other: emptyCounts(),
    total: emptyCounts(),
  };

  for (const item of flatListOfViolations) {
    let found = false;
    for (const tag of item.rulesetTags) {
      if (rulesetTags.includes(tag)) {
        summaryData[tag][item.impact as keyof ImpactCounts] += 1;
        summaryData[tag].total += 1;
        found = true;
      }
    }
    if (!found) {
      summaryData['other'][item.impact as keyof ImpactCounts] += 1;
      summaryData['other'].total += 1;
    }
  }

  for (const key of Object.keys(summaryData['total'])) {
    summaryData['total'][key as keyof ImpactCounts] +=
      summaryData['wcag2a'][key as keyof ImpactCounts] +
      summaryData['wcag2aa'][key as keyof ImpactCounts] +
      summaryData['wcag2aaa'][key as keyof ImpactCounts] +
      summaryData['wcag21a'][key as keyof ImpactCounts] +
      summaryData['wcag21aa'][key as keyof ImpactCounts] +
      summaryData['wcag21aaa'][key as keyof ImpactCounts] +
      summaryData['wcag22a'][key as keyof ImpactCounts] +
      summaryData['wcag22aa'][key as keyof ImpactCounts] +
      summaryData['wcag22aaa'][key as keyof ImpactCounts] +
      summaryData['EPUB'][key as keyof ImpactCounts] +
      summaryData['best-practice'][key as keyof ImpactCounts] +
      summaryData['other'][key as keyof ImpactCounts];
  }

  return summaryData;
}

// collect the valid values for each filter type
function createViolationFilters(violations: Violation[]): ViolationFilters {
  const filters: ViolationFilters = {
    rule: [],
    ruleset: [],
    impact: [],
    file: [],
  };

  for (const violation of violations) {
    addIfUnique(violation.rule, filters['rule']);
    addIfUnique(violation.applicableRulesetTag, filters['ruleset']);
    addIfUnique(violation.impact, filters['impact']);
    addIfUnique(violation.file, filters['file']);
  }

  return filters;
}

// turn the nested assertions into a flat list of violations
// we're using 'assertion' and 'violation' somewhat interchangeably
function createFlatListOfViolations(violations?: FlatAssertion[]): Violation[] {
  const flatData: Violation[] = [];
  // applicable ruleset tags
  const rulesetTags = [
    'wcag2a',
    'wcag2aa',
    'wcag2aaa',
    'wcag21a',
    'wcag21aa',
    'wcag21aaa',
    'wcag22a',
    'wcag22aa',
    'wcag22aaa',
    'EPUB',
    'best-practice',
  ];

  for (const assertion of violations ?? []) {
    const filename = assertion['earl:testSubject'].url;
    const filetitle = assertion['earl:testSubject']['dct:title'];
    for (const item of assertion.assertions ?? []) {
      // each item may have multiple ruleset tags from the underlying html checker
      // narrow it down to one, from our list above, or label as 'other'
      let applicableRulesetTag = 'other';
      for (const tag of item['earl:test'].rulesetTags) {
        if (rulesetTags.includes(tag)) {
          applicableRulesetTag = tag;
        }
      }

      let desc = item['earl:result']['dct:description'];
      if (item['earl:test']['dct:description']) {
        desc = `${desc} \n ${item['earl:test']['dct:description']}`;
      }
      if (item['earl:test'].help['dct:description']) {
        desc = `${desc} \n ${item['earl:test'].help['dct:description']}`;
      }

      const obj: Violation = {
        file: filename,
        fileTitle: filetitle,
        engine: item['earl:assertedBy'],
        kburl: item['earl:test'].help.url,
        kbtitle: item['earl:test'].help['dct:title'],
        rule: item['earl:test']['dct:title'],
        desc: escape(desc),
        pointer: item['earl:result']['earl:pointer'],
        impact: item['earl:test']['earl:impact'],
        location: filename,
        rulesetTags: item['earl:test'].rulesetTags,
        applicableRulesetTag,
      };
      if (item['earl:result']['earl:pointer']) {
        let singleCfi = item['earl:result']['earl:pointer'].cfi;
        if (Array.isArray(singleCfi)) {
          // this should always be true (same with ["earl:result"]["earl:pointer"]["css"])
          singleCfi = singleCfi[0];
        }
        obj.location += '#epubcfi(' + singleCfi + ')';
      }
      if (item['earl:result'].html) {
        obj.html = escape(item['earl:result'].html);
      }
      flatData.push(obj);
    }
  }
  return flatData;
}

// utility function
function addIfUnique(value: string, list: string[]): void {
  if (!list.includes(value)) {
    list.push(value);
  }
}

// Return a row with links stored in the `links` section of the test subject.
function createLinkRow(reportData: ReportJson, property: string): handlebars.SafeString {
  const links: Metadata | null | undefined = reportData['earl:testSubject']?.links;
  if (links == null || !Object.hasOwn(links, property)) {
    return new handlebars.SafeString('');
  }
  const raw = links[property];
  const values = Array.isArray(raw) ? raw : [raw];
  const valsHTML = values.reduce<string>(
    (pv, cv, i, arr) =>
      pv + `<a href="${cv}" target="_blank">${cv}</a>${i < arr.length - 1 ? ' | ' : ''}`,
    '',
  );
  return new handlebars.SafeString(`<tr><td>${property}</td><td>${valsHTML}</td></tr>`);
}

// generate the html report and return it as a string
export default function generateHtmlReport(reportData: ReportJson): Promise<string> {
  return new Promise<string>((resolve) => {
    const flatListOfViolations = createFlatListOfViolations(
      reportData.assertions as unknown as FlatAssertion[] | undefined,
    );
    const violationStats = collectViolationStats(flatListOfViolations);
    const violationFilters = createViolationFilters(flatListOfViolations);
    const rulesetTagLabels: Record<string, string> = {
      wcag2a: 'WCAG 2.0 A',
      wcag2aa: 'WCAG 2.0 AA',
      wcag2aaa: 'WCAG 2.0 AAA',
      wcag21a: 'WCAG 2.1 A',
      wcag21aa: 'WCAG 2.1 AA',
      wcag21aaa: 'WCAG 2.1 AAA',
      wcag22a: 'WCAG 2.2 A',
      wcag22aa: 'WCAG 2.2 AA',
      wcag22aaa: 'WCAG 2.2 AAA',
      EPUB: 'EPUB',
      'best-practice': localizer.localize('bestpractice'),
      other: localizer.localize('other'),
    };

    // return 5 data cells for each ruleset: critical, serious, moderate, minor, total
    // a ruleset can be "wcag2a", "wcag2aa", "wcag2aaa", "wcag21a", "wcag21aa", "wcag21aaa", "wcag22a", "wcag22aa", "wcag22aaa", "EPUB", "other", or "total" (all rulesets)
    // https://github.com/dequelabs/axe-core/blob/develop/doc/API.md#axe-core-tags
    handlebars.registerHelper('violationStats', function (rule: string) {
      const stats = violationStats[rule];
      const str =
        '<td>' +
        stats.critical +
        '</td>' +
        '<td>' +
        stats.serious +
        '</td>' +
        '<td>' +
        stats.moderate +
        '</td>' +
        '<td>' +
        stats.minor +
        '</td>' +
        '<td>' +
        stats.total +
        '</td>';
      return new handlebars.SafeString(str);
    });

    // return a list of <option> elements containing the possible filters for given rule
    handlebars.registerHelper('violationFilter', function (rule: string) {
      let filterOptions = '';
      violationFilters[rule].forEach(function (value) {
        // only handles "serious", "moderate", etc. so can be missingKey, such as "EPUB/package.opf", "color-contrast", "metadata-schema-accessibilitysummary" etc. (in which case => fallback to key string)
        const valueDisplay =
          rule === 'file' ? value : localizer.localize(value, { ignoreMissingKey: true });
        // use nicer labels for ruleset options
        if (rule === 'ruleset') {
          filterOptions += "<option value='" + value + "'>" + rulesetTagLabels[value] + '</option>';
        } else {
          filterOptions +=
            "<option value='" +
            value +
            "'>" +
            (rule === 'file' ? escape(valueDisplay) : valueDisplay) +
            '</option>';
        }
      });
      return new handlebars.SafeString(filterOptions);
    });

    // return a stringified json object representing a flat list of violations
    handlebars.registerHelper('violationsJson', function () {
      return new handlebars.SafeString(unescape(JSON.stringify(flatListOfViolations)) + ';');
    });

    handlebars.registerHelper('violationRows', function () {
      let htmlStr = '';
      for (const violation of flatListOfViolations) {
        const valueDisplay = localizer.localize(violation.impact, { ignoreMissingKey: false });
        htmlStr += `<tr>
        <td><span class='${violation.impact}'>${valueDisplay}</span></td>
        <td><span class='ruleset'>${rulesetTagLabels[violation.applicableRulesetTag]}</span></td>
        <td>${violation.rule}<br/><br/><span class='engine'>${violation.engine}</span></td>
        <td><em>"${violation.fileTitle}"</em><br/><br/><code class='location'>${escape(violation.location)}</code>`;

        if (violation.html) {
          htmlStr += `<br/><br/><div class='snippet'>${localizer.localize('snippet')}<code>${violation.html.trim()}</code></div>`;
        }

        htmlStr += '</td>';

        const desc = violation.desc;

        const detailsArr = desc.split('\n');
        let listStr = '';
        for (const item of detailsArr) {
          if (item != '') {
            listStr += `<li>${unescape(item)}</li>`;
          }
        }

        htmlStr += `<td class='details'>
        <ul>${listStr}</ul>
        <p><a href='${violation.kburl}' target='_blank'>${localizer.localize('learnmoreabout') + ' ' + violation.kbtitle}</a></p>
        </td>`;

        htmlStr += '</tr>';
      }
      return new handlebars.SafeString(htmlStr);
    });

    handlebars.registerHelper('formatMetadataValue', function (this: unknown) {
      const values = Array.isArray(this) ? this : [this];
      const valsHTML = values.reduce<string>((pv, cv, i, arr) => {
        const value = String(cv).trim();
        const suffix = i < arr.length - 1 ? ' | ' : '';
        if (/^http[s]?:\/\//.test(value)) {
          return pv + `<a href="${value}" target="_blank">${value}</a>${suffix}`;
        }
        return pv + `${value}${suffix}`;
      }, '');

      return new handlebars.SafeString(valsHTML);
    });

    handlebars.registerHelper('insertConformsToRow', function () {
      return createLinkRow(reportData, 'dcterms:conformsTo');
    });

    handlebars.registerHelper('insertCertifierReportRow', function () {
      return createLinkRow(reportData, 'a11y:certifierReport');
    });

    handlebars.registerHelper('insertCertifierCredentialRow', function () {
      return createLinkRow(reportData, 'a11y:certifierCredential');
    });

    handlebars.registerHelper('generatedBy', function () {
      const assertedBy = reportData['earl:assertedBy'];
      return new handlebars.SafeString(
        localizer.localize('generatedby', {
          v1: assertedBy ? assertedBy['doap:name'] : 'doap:name?',
          v2:
            assertedBy && assertedBy['doap:release']
              ? assertedBy['doap:release']['doap:revision']
              : 'doap:release/revision?',
          v3: reportData['dct:date'],
          v4:
            assertedBy && assertedBy['doap:shortdesc']
              ? ' [' + assertedBy['doap:shortdesc'] + '] '
              : '',
          interpolation: { escapeValue: false },
        }),
      );
    });

    handlebars.registerHelper('localize', function (key: string) {
      if (key === '__language__') {
        return localizer.getCurrentLanguage();
      }
      const valueDisplay = localizer.localize(key, { ignoreMissingKey: false });
      return new handlebars.SafeString(valueDisplay);
    });

    handlebars.registerHelper('encodeURI', function (src: string) {
      if (LOG_DEBUG_URLS) {
        console.log('///// Mustache encodeURI 1');
        console.log(src);
      }
      const url = escape(encodeURI(src));
      if (LOG_DEBUG_URLS) {
        console.log('///// Mustache encodeURI 2');
        console.log(url);
      }
      return new handlebars.SafeString(url);
    });

    handlebars.registerHelper('decodeURI', function (url: string) {
      if (LOG_DEBUG_URLS) {
        console.log('///// Mustache decodeURI 1');
        console.log(url);
      }
      const src = escape(decodeURI(url));
      if (LOG_DEBUG_URLS) {
        console.log('///// Mustache decodeURI 2');
        console.log(src);
      }
      return new handlebars.SafeString(src);
    });

    const content = readFileSync(path.join(currentDir, './report-template.handlebars')).toString();
    const template = handlebars.compile(content);
    const result = template(reportData);
    resolve(result);
  });
}
