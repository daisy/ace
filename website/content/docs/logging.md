+++
title = "Logging"
weight = 5
+++

## Overview

Ace prints a log of messages in a `ace.log` file located in an OS-specific directory:

- on Windows in `"%HOME%\AppData\Local\DAISY Ace\Log\"`
- on macOS in `"~/Library/Logs/DAISY\ Ace/"`
- on Linux in `"~/.local/state/DAISY Ace/"`

## Configuration

The logging level and the name of the log file can be configured through Ace’s config file. Read more on [Ace configuration]({{< ref "config.md" >}}) to know more.

## Telemetry

Minimal, anonymous. Can be disabled by:

1) Setting the environment variable `DAISY_ACE_TELEMETRY` to `0` or `false`
2) Setting the `DAISY_ACE_TELEMETRY` property of the `logging` configuration to `0` or `false` (number or boolean, but strings are accepted too):

```json
{
  "logging": {
    "DAISY_ACE_TELEMETRY": 0
  }
}
```

Collected information:

* `ace_version` (for example `1.4.7-alpha.1`)
* `ace_app_gui` (`true` when this is Ace App GUI, `false` when CLI)
* `os_platform` and `os_type` (Linux, Windows, MacOS)
* `os_release` and `os_version` (OS version, release date)
* `os_architecture` and `os_machine` (Intel x64 or ARM64 CPU type)
* `appInstallId`: a random unique identifier reset every 7 days, to batch usage periods
* `puppeteer` and `electron` (indicate if the default Electron Axe "runner" was used, or the legacy / opt-in Puppeteer one)
* `duration` (time the Ace evaluation took)
* `doNotReportMedia`: (whether or not this CLI argument was passed, or if the `ACE_DO_NOT_REPORT_MEDIA_RESOURCES` environment variable was set)
* `continueOnError`: (whether or not this CLI argument was passed, or if the `ACE_CONTINUE_ON_ERROR` environment variable was set)
* `run_error` (true if the Ace evaluation encountered an error)
* `run_violations` (true if the Ace evaluation succeeded by the publication report contained warnings or more severe violations)

No "personal" (PII) information is collected. The application makes sure not to inadvertantly collect potentially private data, such as filepaths which can reveal a person's name in the user home directory, or EPUB publication names, geographical locations / timezones, etc.

As with any internet service, the network IP address is known by the OpenPanel telemetry service, but the Daisy Ace project does not store / use this information. More information is available in OpenPanel's privacy statement: https://openpanel.dev/privacy

Default OpenPanel telemetry settings:

* `DAISY_ACE_OPENPANEL_TELEMETRY_URL` (default `https://api.openpanel.dev`)
* `DAISY_ACE_OPENPANEL_TELEMETRY_CLIENT_ID` (default `b759de45-21b7-4382-8897-4ac6625e70a3`)
* `DAISY_ACE_OPENPANEL_TELEMETRY_CLIENT_SECRET` (default `sec_819006vv0zx19713089w`)

These values are hard-coded in the application source, and are overridden by:

* Environement variables
* Properties in the `logging` configuration, for example:

```json
{
  "logging": {
    "DAISY_ACE_OPENPANEL_TELEMETRY_URL": "https://api.self-hosted-openpanel.org"
    "...": "..."
  }
}
```

If telemetry is enabled, and if neither environement variables or the `logging` configuration override any of the preset hard-coded values, then an HTTP GET request to the following URL is created to fetch the most up to date values exposed by the Daisy Ace project:

`https://raw.githubusercontent.com/daisy/ace/master/openpanel_telemetry.json`

(both the hard-coded `CLIENT_ID` and `CLIENT_SECRET` values are likely to be updated by the Daisy Ace project owners during the post-release lifetime of the CLI/GUI application, for example when revoking credentials in case of abuse of the authenticated telemetry endpoint, or when the values need to be rotated for another practical reason)
