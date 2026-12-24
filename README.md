# Ace, by DAISY

[![Version](https://img.shields.io/npm/v/@daisy/ace.svg)](https://www.npmjs.com/package/@daisy/ace)
[![License](https://img.shields.io/npm/l/@daisy/ace.svg)](LICENSE)
[![Downloads](https://img.shields.io/npm/dm/@daisy/ace.svg)](https://www.npmjs.com/package/@daisy/ace)  
[![Open Bugs](https://img.shields.io/github/issues-raw/daisy/ace/bug.svg)](https://github.com/daisy/ace/issues)
[![Socket Security](https://badge.socket.dev/npm/package/@daisy/ace/1.4.6)](https://badge.socket.dev/npm/package/@daisy/ace/1.4.6)

Ace, the Accessibility Checker for EPUB, is a tool developed by the [DAISY Consortium](http://daisy.org) to assist with the evaluation of accessibility features of EPUB publications.

## What is Ace?

Ace is a tool to run automated accessibility checks for EPUB Publications, in order to assist in the evaluation of conformance to the [EPUB Accessibility](http://www.idpf.org/epub/latest/accessibility) specification.

It is important to keep in mind that only a limited portion of accessibility checks can be automated, and therefore __Ace is just a helper tool to assist in a broader, human-driven, evaluation process__.

Under the hood, Ace currently runs the [axe engine for automated testing of HTML](https://github.com/dequelabs/axe-core), developed by the good folks at Deque Systems.

## Getting started

 * Prerequisite: NodeJS version 22 or higher
 * Install Ace: `npm install --global @daisy/ace`

If everything went smoothly, you should now be able to run the `ace` command in your shell.

A detailed getting started guide is also available on [InclusivePublishing.org](https://inclusivepublishing.org/toolbox/accessibility-checker/getting-started/). User and developer documentation is available on [Ace’s web site](https://daisy.github.io/ace).

## Who’s using Ace?

Several publishers and service providers have integrated Ace in their production or QA workflows, including:

- Hachette Livre France
- Vital Source

Some tools based on Ace are also well worth checking out:
- [Ace plugin for Sigil](https://www.mobileread.com/forums/showthread.php?t=294678). It allows to run Ace checks directly from the Sigil EPUB editor. Check this [screencast](https://screencast-o-matic.com/watch/cF1hQNb9LX) for a quick demo.
- [Ace plugin for Calibre](https://www.mobileread.com/forums/showthread.php?t=313848), developed by @thiagoeec. It allows to run Ace checks directly from Calibre, the ebook manager.

## Language localizations

Please visit [the _localization_ wiki page](https://github.com/daisy/ace/wiki/Localization) to learn about translations.

## Developer Workflow

Please visit [the _developer workflow_ wiki page](https://github.com/daisy/ace/wiki/Developer-Workflow) for detailed developer-oriented information.

Coding agents, please read `AGENTS.md`.

Note that this is a Typescript rewrite of the original Javascript version of Ace, "forked" at revision [f1d0bb1](https://github.com/daisy/ace/commits/f1d0bb1d81d9cad5b5c8af1375b9bbdbf5828c81). The Git commit history in the Typescript version starts afresh, while the history of code changes in the Javascript version will remain available forever in its own separate branch.
