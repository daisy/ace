import fs from 'node:fs';
import path from 'node:path';

import * as colors from '@colors/colors/safe.js';
import { paths } from '@daisy/ace-config';
import { expect, test } from 'vitest';
import winston from 'winston';

import { initLogger } from '../index.js';

if (process.env.JEST_TESTS) {
  initLogger({ silent: true, fileName: 'epub-parse-test.log' });
}

// https://github.com/daisy/ace/issues/377
test('log file does not contain ANSI color codes', async () => {
  // Force colors on, as the console would have them in a terminal.
  colors.enable();

  const baseName = `ace-logger-test-${process.pid}-${Date.now()}`;
  initLogger({ fileName: `${baseName}.log`, silent: true });

  winston.warn('a warning');
  await winston.logAndWaitFinish('info', 'an info message');

  // logAndWaitFinish can resolve before the file is flushed, so wait for it.
  let logFiles: string[] = [];
  let content = '';
  for (let i = 0; i < 50 && !/an info message/.test(content); i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    logFiles = fs.readdirSync(paths.log).filter((f) => f.startsWith(baseName));
    if (logFiles.length === 1) {
      content = fs.readFileSync(path.join(paths.log, logFiles[0]), 'utf8');
    }
  }
  logFiles.forEach((f) => fs.unlinkSync(path.join(paths.log, f)));

  expect(logFiles).toHaveLength(1);

  expect(content).toMatch(/warn:\s+a warning/);
  expect(content).toMatch(/info:\s+an info message/);
  expect(content).not.toContain('\u001b[');
});
