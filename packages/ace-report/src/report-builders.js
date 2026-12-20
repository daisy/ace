/* eslint no-param-reassign: ["error", { "props": false }] */
/* eslint no-use-before-define: ["error", { "classes": false }] */

'use strict';

const pkg = require('@daisy/ace-meta/package');

const { config, paths } = require('@daisy/ace-config');
const defaults = require('./defaults');
const reportConfig  = config.get('report', defaults.report);
const path = require('path');

const { localize } = require('./l10n/localize').localizer;

function calculateResult(assertions) {
  let outcome = 'pass';
  assertions.forEach((assertion) => {
    if ('earl:result' in assertion &&
        assertion['earl:result']['earl:outcome'] === 'fail') {
      outcome = 'fail';
    }
  });
  return new ResultBuilder(outcome).build();
}

// add an assertion and recalc the top-level result
function withAssertions(obj, assertions) {
  if (!('assertions' in obj)) obj.assertions = [];
  obj.assertions = obj.assertions.concat(assertions); // TODO: merge assertions with same subject (e.g. NavDoc HTML which can be Axe or Ace -generated)
  obj['earl:result'] = calculateResult(obj.assertions);
  return obj;
}

function withTestSubject(obj, url, title = '', version='', identifier = '', metadata = null, links = null) {
  const testSubject = { url };
  if (title.length > 0) testSubject['dct:title'] = title;
  if (identifier.length > 0) testSubject['dct:identifier'] = identifier;
  if (metadata) testSubject.metadata = metadata;
  if (links) testSubject.links = links;
  if (version && typeof version === "string" && version.length > 0) testSubject.epubVersion = version;
  obj['earl:testSubject'] = testSubject;
  return obj;
}

class AssertionBuilder {
  constructor() {
    this._json = { '@type': 'earl:assertion' };
    var result = new ResultBuilder('pass').build();
    this.withResult(result); // default result until we know more
  }
  build() {
    return this._json;
  }
  withAssertedBy(assertor) {
    this._json['earl:assertedBy'] = assertor;
    return this;
  }
  withAssertions(assertions) {
    withAssertions(this._json, assertions);
    return this;
  }
  withMode(mode) {
    this._json['earl:mode'] = mode;
    return this;
  }
  withResult(result) {
    this._json['earl:result'] = result;
    return this;
  }
  withSubAssertions() {
    this._json.assertions = this._json.assertions || [];
    return this;
  }
  withTest(test) {
    this._json['earl:test'] = test;
    return this;
  }
  withTestSubject(url, title, archivePath) {
    withTestSubject(this._json, url, title);
    if (archivePath && !path.isAbsolute(archivePath) && archivePath !== '..' && !archivePath.startsWith('../') && !archivePath.startsWith('..\\')) {
      // The parser supplies a decoded filesystem path from the container root.
      // Encode each segment so literal # and % characters stay in the filename.
      this._json['earl:testSubject'].urlRelativeToContainerRoot = archivePath.replace(/\\/g, '/')
        .split('/').map(encodeURIComponent).join('/');
    }
    return this;
  }
}


class ReportBuilder {
  constructor(
    title = localize("report-title"),
    description = localize("report-desc"),
    ) {
    this._json = {
      '@type': 'earl:report',
      '@context': 'http://daisy.github.io/ace/ace-report-1.0.jsonld',
      'dct:title': !title ? '' : title.toString(),
      'dct:description': !description ? '' : description.toString(),
      'dct:date': new Date().toLocaleString(),
      'earl:assertedBy': {
        '@type': 'earl:software',
        'doap:name': 'DAISY Ace',
        // "doap:shortdesc": "Ace App (GUI) vx.x.x",
        'doap:description': localize("ace-description"),
        'doap:homepage': 'http://daisy.github.io/ace',
        'doap:created': '2017-07-01', // TODO is this date correct?
        'doap:release': { 'doap:revision': pkg.version },
      },
      outlines: {},
      data: {},
      properties: {},
    };
    if (process && process.env && process.env.ACE_APP_GUI_LAUNCHER) {
      this._json['earl:assertedBy']["doap:shortdesc"] = process.env.ACE_APP_GUI_LAUNCHER;
    }
  }
  build() {
    return this._json;
  }
  // run the function on the given item under _json.data
  cleanData(key, fn) {
    if (this._json.data.hasOwnProperty(key)) {
        this._json.data[key] = fn(this._json.data[key]);
    }
  }
  setOutdir(outdir) {
    this.outdir = outdir;
    return this;
  }
  withA11yMeta(metadata) {
    if (!metadata) return this;
    this._json['a11y-metadata'] = metadata;
    return this;
  }
  withAssertions(assertions) {
    if (!assertions) return this;
    withAssertions(this._json, assertions);
    return this;
  }
  withData(data) {
    if (!data) return this;
    Object.getOwnPropertyNames(data).forEach((key) => {
      if (Array.isArray(this._json.data[key])) {
        this._json.data[key] = this._json.data[key].concat(data[key]);
      } else {
        this._json.data[key] = data[key];
      }
    });
    return this;
  }
  withEPUBOutline(outline) {
    if (!outline) return this;
    this._json.outlines.toc = outline;
    return this;
  }
  withHeadingsOutline(outline) {
    if (!outline) return this;
    this._json.outlines.headings = outline;
    return this;
  }
  withHTMLOutline(outline) {
    if (!outline) return this;
    this._json.outlines.html = outline;
    return this;
  }
  withProperties(properties) {
    if (!properties) return this;
    Object.getOwnPropertyNames(properties).forEach((key) => {
      this._json.properties[key] = (key in this._json.properties)
        ? this._json.properties[key] || Boolean(properties[key])
        : Boolean(properties[key]);
    });
    return this;
  }
  withTestSubject(url, title, version, identifier, metadata, links) {
    var url_ = url;
    if (this.outdir && reportConfig["use-relative-paths"]) {
      url_ = path.relative(this.outdir, url);
    }
    withTestSubject(this._json, url_, title, version, identifier, metadata, links);
    return this;
  }
}

class ResultBuilder {
  constructor(outcome) {
    this._json = { 'earl:outcome': outcome };
  }
  build() {
    return this._json;
  }
  withDescription(description) {
    this._json['dct:description'] = description;
    return this;
  }
  withHTML(html) {
    this._json['html'] = html;
    return this;
  }
  withPointer(css, cfi) {
    this._json['earl:pointer'] = { cfi, css };
    return this;
  }
}

class TestBuilder {
  constructor() {
    this._json = {};
  }
  build() {
    return this._json;
  }
  withImpact(impact) {
    this._json['earl:impact'] = impact;
    return this;
  }
  withTitle(title) {
    this._json['dct:title'] = title;
    return this;
  }
  withDescription(description) {
    this._json['dct:description'] = description;
    return this;
  }
  withHelp(url, title, description) {
    this._json.help = {
      "url": url,
      "dct:title": title,
      "dct:description": description
    };
    return this;
  }
  withRulesetTags(tags) {
    this._json.rulesetTags = tags;
    return this;
  }
}

module.exports.AssertionBuilder = AssertionBuilder;
module.exports.ReportBuilder = ReportBuilder;
module.exports.TestBuilder = TestBuilder;
module.exports.ResultBuilder = ResultBuilder;
