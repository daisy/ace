import fs from 'node:fs';
import path from 'node:path';

import { config } from '@daisy/ace-config';
import ace from '@daisy/ace-core';
import type { AxeRunner } from '@daisy/ace-core';
import { initLogger, telemetryAsync } from '@daisy/ace-logger';
import pkg from '@daisy/ace-meta/package.json' with { type: 'json' };
import { localizer } from '@daisy/ace-report';
import meow from 'meow';
import winston from 'winston';

import defaults from './defaults.json' with { type: 'json' };

const cliConfig = config.get('cli', defaults.cli);

const meowHelpMessage = `
  Usage: ace [options] <input>

  Options:

    -h, --help             output usage information
    -v, --version          output the version number

    -o, --outdir  <path>   save final reports to the specified directory
    -t, --tempdir <path>   specify a custom directory to store the temporary reports
    -f, --force            override any existing output file or directory
        --subdir           output reports to a sub-directory named after the input EPUB

    -V, --verbose          display verbose output
    -s, --silent           do not display any output

    -l, --lang  <language> language code for localized messages (e.g. "fr"), default is "en"

    -T, --timeout <milliseconds> (default is 240000 per document)

    -M, --doNotReportMedia skips reporting media resources

    -C, --continueOnError  skip a content document that crashes the Axe runner, instead of aborting

    -E, --exiterror2 exit process with code 2 when fail (return-2-on-validation-error)
  Examples
    $ ace -o out ~/Documents/book.epub

  ${localizer.localize('sponsorship_prompt')}
  ${localizer.localize('sponsorship_link')} https://daisy.org/AceCLSponsor`;

const meowOptions = {
  autoHelp: false,
  autoVersion: false,
  importMeta: import.meta,
  version: pkg.version,
  flags: {
    force: {
      shortFlag: 'f',
      type: 'boolean',
    },
    help: {
      shortFlag: 'h',
      type: 'boolean',
    },
    outdir: {
      shortFlag: 'o',
      type: 'string',
    },
    silent: {
      shortFlag: 's',
      type: 'boolean',
    },
    tempdir: {
      shortFlag: 't',
      type: 'string',
    },
    subdir: {
      type: 'boolean',
    },
    version: {
      shortFlag: 'v',
      type: 'boolean',
    },
    verbose: {
      shortFlag: 'V',
      type: 'boolean',
    },
    lang: {
      shortFlag: 'l',
      type: 'string',
    },
    timeout: {
      shortFlag: 'T',
      type: 'string',
    },
    doNotReportMedia: {
      shortFlag: 'M',
      type: 'boolean',
    },
    continueOnError: {
      shortFlag: 'C',
      type: 'boolean',
    },
    exiterror2: {
      // process exit code
      shortFlag: 'E',
      type: 'boolean',
    },
  },
} as const;
const cli = meow(meowHelpMessage, meowOptions);

/**
 * The flags of the `ace` command.
 *
 * `cwd` is a legacy, undocumented flag: it is not declared in `meowOptions`, so
 * it is only present when it is passed on the command line.
 */
const cliFlags: typeof cli.flags & { cwd?: string } = cli.flags;

/**
 * Runs the `ace` command line interface.
 *
 * @param axeRunner - Checks a single content document in a browser context.
 * @param exit - Ends the process with the given exit code.
 * @param logFileName - The base name of the log file, defaults to the
 *   configured `logging.fileName`.
 */
export async function run(
  axeRunner: AxeRunner,
  exit: (code?: number) => void,
  logFileName?: string,
): Promise<void> {
  if (cli.flags.help) {
    // await logger.telemetryAsync('ace_cli_help', {
    //   puppeteer: !!axeRunner.puppeteer,
    //   electron: !!axeRunner.electron,
    // });
    cli.showHelp(0);
    return;
  }

  if (cli.flags.version) {
    // await logger.telemetryAsync('ace_cli_version', {
    //   puppeteer: !!axeRunner.puppeteer,
    //   electron: !!axeRunner.electron,
    // });
    cli.showVersion();
    return;
  }

  const timeBegin = process.hrtime();

  async function quit(code: number, violations?: null | boolean): Promise<void> {
    const timeElapsed = process.hrtime(timeBegin);
    const allowPerfReport = process.env.ACE_PERF; // !cli.flags.silent && cli.flags.verbose;
    if (allowPerfReport) {
      console.log(`>>> ACE PERF: ${timeElapsed[0]} seconds + ${timeElapsed[1]} nanoseconds`);
    }
    await telemetryAsync('ace_cli_exit', {
      puppeteer: !!axeRunner.puppeteer,
      electron: !!axeRunner.electron,
      // verbose: cli.flags.verbose || "N/A",
      // silent: cli.flags.silent || "N/A",
      // jobId: '' || "N/A",
      // exiterror2: cli.flags.exiterror2 || "N/A",
      // lang: cli.flags.lang || "N/A",
      // timeout: cli.flags.timeout || "N/A",
      doNotReportMedia:
        !!cli.flags.doNotReportMedia ||
        (typeof process.env.ACE_DO_NOT_REPORT_MEDIA_RESOURCES !== 'undefined' ? true : undefined) ||
        'N/A',
      continueOnError:
        !!cli.flags.continueOnError ||
        (typeof process.env.ACE_CONTINUE_ON_ERROR !== 'undefined' ? true : undefined) ||
        'N/A',
      duration: `${timeElapsed[0]}s + ${timeElapsed[1]}ns`,
      run_error:
        typeof violations === 'undefined' ? undefined : violations === null ? true : undefined,
      run_violations:
        typeof violations === 'undefined'
          ? undefined
          : violations === null
            ? undefined
            : !!violations,
    });
    exit(code);
  }

  initLogger({
    verbose: !!cli.flags.verbose,
    silent: !!cli.flags.silent,
    ...(logFileName ? { fileName: logFileName } : {}),
  });

  // Check that an EPUB path is specified
  if (cli.input.length === 0) {
    await winston.logAndWaitFinish('error', 'Input required');
    console.log(cli.help);
    // void quit(1)
    quit(1)
      .then(() => {
        /* noop */
      })
      .catch((_err) => {
        /* noop */
      })
      .finally(() => {
        /* noop */
      });
    return;
  }

  // Check that output directories can be overridden
  let outdir = cli.flags.outdir;
  if (outdir) {
    if (cli.flags.subdir) {
      outdir = path.join(outdir, path.parse(cli.input[0]).name);
    }
    if (!cli.flags.force) {
      const targetDir = outdir;
      const overrides = ['report.json', 'report.html', 'data', 'js']
        .map((file) => path.join(targetDir, file))
        .filter((file) => fs.existsSync(file))
        .map((file) => file.replace(/\\/g, '/'));
      if (overrides.length > 0) {
        await winston.logAndWaitFinish(
          'warn',
          `\
Output directory is not empty.

  Running Ace would override the following files or directories:

${overrides.map((file) => `  - ${file}`).join('\n')}

  Use option --force to override.
`,
        );
        // void quit(1)
        quit(1)
          .then(() => {
            /* noop */
          })
          .catch((_err) => {
            /* noop */
          })
          .finally(() => {
            /* noop */
          });
        return;
      }
    }
  }

  // logger.telemetry('ace_cli_run', {
  //   puppeteer: !!axeRunner.puppeteer,
  //   electron: !!axeRunner.electron,
  //   verbose: cli.flags.verbose || "N/A",
  //   silent: cli.flags.silent || "N/A",
  //   jobId: '' || "N/A",
  //   lang: cli.flags.lang || "N/A",
  //   timeout: cli.flags.timeout || "N/A",
  //   doNotReportMedia: cli.flags.doNotReportMedia || "N/A",
  //   exiterror2: cli.flags.exiterror2 || "N/A",
  // });

  // finally, invoke Ace
  ace(
    cli.input[0],
    {
      cwd: cliFlags.cwd || process.cwd(),
      outdir,
      tmpdir: cli.flags.tempdir,
      verbose: cli.flags.verbose,
      silent: cli.flags.silent,
      jobid: '',
      lang: cli.flags.lang,
      timeout: cli.flags.timeout ? Number(cli.flags.timeout) : undefined,
      doNotReportMedia: !!cli.flags.doNotReportMedia || undefined,
      continueOnError: !!cli.flags.continueOnError || undefined,
    },
    axeRunner,
  )
    .then(async (jobData) => {
      const reportJson = jobData[1];
      const f = reportJson['earl:result']?.['earl:outcome'] === 'fail';
      // if there were violations from the validation process, return 2
      const fail = (!!cli.flags.exiterror2 || cliConfig['return-2-on-validation-error']) && f;
      await winston.logAndWaitFinish('info', 'Closing logs.');
      // logger.telemetry('ace_cli_success', {
      //   puppeteer: !!axeRunner.puppeteer,
      //   electron: !!axeRunner.electron,
      //   violations: f,
      // });
      // void quit(fail ? 2 : 0, f)
      quit(fail ? 2 : 0, f)
        .then(() => {
          /* noop */
        })
        .catch((_err) => {
          /* noop */
        })
        .finally(() => {
          /* noop */
        });
    })
    .catch(async (err: unknown) => {
      // `ace()` rejects with the job id (`''` here) when the EPUB is missing,
      // and with the error of the failed job otherwise.
      if (err instanceof Error) {
        winston.error(err.message);
        if (err.stack) {
          winston.debug(err.stack);
        }
      } else {
        winston.error(err);
      }

      await winston.logAndWaitFinish('info', 'Closing logs.');
      console.log('Re-run Ace using the --verbose option to enable full debug logging.');
      // logger.telemetry('ace_cli_error', {
      //     puppeteer: !!axeRunner.puppeteer,
      //     electron: !!axeRunner.electron,
      //     // Could reveal user info (filesystem paths, home/username info), so we don't send.
      //     // error: err.message ? err.message : String(err),
      //   }
      // );
      // void quit(1, null)
      quit(1, null)
        .then(() => {
          /* noop */
        })
        .catch((_err) => {
          /* noop */
        })
        .finally(() => {
          /* noop */
        });
    });
}
