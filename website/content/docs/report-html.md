+++
title = "HTML Report"
weight = 2
+++

Ace outputs a human-readable report in HTML format, containing information about which automated tests failed, as well as extracted data visualizations, to highlight potential problem areas and to assist in manual checking.

Note that the report looks best with javascript enabled, though it's not required.

After the header, which contains the Ace version, report date, and publication title, there are four sections, detailed below.

## Violations

### Summary of Violations

This table lists statistics for the violations, in terms of severity: Critical, Serious, Moderate, or Minor; and by ruleset category: WCAG 2.0 A, WCAG 2.0 AA, EPUB, Best Practice, or Other. It's useful for getting a quick overview of the violations.

### All violations

This table details each violation and provides information about:

* `Impact`: the severity of the violation
* `Ruleset`: the category that this rule is in
* `Rule`: identifier for the rule, as well as the underlying engine that checks for it (e.g. _axe_ or _Ace_)
* `Location`: where in the book the violation occurred, as well as an HTML code snippet of the relevant portion.
* `Details`: suggestions on how to fix the problem, as well as a link to the relevant topic page in our online knowledge base.

If javascript is enabled, there is a set of drop-down filters at the top of the table where you can refine by different properties, for example, to see all violations found in a particular file. Additionally, the table is searchable and sortable.

## Metadata

### All Metadata

All package document metadata is listed in this table, which is searchable and sortable (requires javascript).

### Accessibility Metadata

This section lists accessibility metadata, describing what's present in the publication, and which properties are missing.

## Outlines

The outlines are intended to assist with manual checking. They represent extracted views of different structural aspects of the publication. The outlines are:

* __Table of contents__, taken from the EPUB navigation document
* __Headings__, including indications of missing heading levels (i.e. going from `h1` to `h3` with no `h2` in between)
* __HTML__, which is a view of just the heading content and sectioning content


## Images

This table lists the images extracted from the EPUB and their metadata. The table columns are:

* `Image`: a preview for file-backed images, or a no-preview label for inline SVG images
* `alt attribute` / SVG label: the contents of the `alt` attribute, or the label extracted from the inline SVG
* `aria-describedby`: the contents of the element referenced by the `aria-describedby` attribute
* `aria-details`: the contents of the element referenced by the `aria-details` attribute
* `Associated figcaption`: the `figcaption` for this image
* `Location`: location in the EPUB of this image
* `Role`: the image's `role` attribute value(s)

For manual inspection, the inline SVG inventory keeps otherwise qualifying
top-level SVGs regardless of CSS visibility, `inert`, a closed disclosure,
or `hidden="until-found"` (which can be revealed), but excludes SVGs marked
`none` or `presentation`, SVGs in `aria-hidden="true"` or ordinary HTML
`hidden` subtrees, and SVGs that embed images or HTML. A qualifying SVG
has an explicit `img` role or a label and has no file preview. Its label
uses the text alternatives of its `aria-labelledby` references (including
referenced images' alt text), then `aria-label`, then its SVG title. This is
Ace's selection for the inventory, not a view of the current accessibility
tree or an automated accessibility finding.

Please refer to the [images topic](http://kb.daisy.org/publishing/docs/html/images.html) in the Accessible Publishing Knowledge Base for guidance on image accessibility techniques and examples.
