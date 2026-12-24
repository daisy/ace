import axeRunner from '@daisy/ace-axe-runner-puppeteer';
import { run as runCli } from '@daisy/ace-cli-shared';

/** The base name of the log file, which differs when running the test suite. */
function getLogFileName(): string {
  return typeof process.env.JEST_TESTS === 'undefined' ? 'ace-cli.log' : 'ace-tests-cli.log';
}

/** Ends the process with the given exit code. */
function exitProcess(code?: number): void {
  process.exit(code);
}

/** Runs the `ace` command line interface in the current process. */
export async function run(): Promise<void> {
  await runCli(axeRunner, exitProcess, getLogFileName());
}
