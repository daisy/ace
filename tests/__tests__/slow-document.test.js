'use strict';

const fs = require('fs');
const path = require('path');
const tmp = require('tmp');
const EventEmitter = require('events');
const { PassThrough } = require('stream');

tmp.setGracefulCleanup();

// The retry logic under test only exists in the Electron runner.
const describeElectron = process.env.AXE_ELECTRON_RUNNER ? describe : describe.skip;

const TIMEOUT_INITIAL = 1000;
const TIMEOUT_EXTENSION = 3000;
const NEVER = Infinity;

const xhtml = (title, body = '') => `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" lang="en" xml:lang="en">
<head><title>${title}</title></head>
<body><h1>${title}</h1>${body}</body>
</html>`;

// Stands in for Axe and Ace: reports which document is really in the window.
const fakeChecker = `
window.axe = {};
window.daisy = { ace: {
  createReport: function() {},
  run: function(done) { done(null, { title: document.title }); },
} };`;

describeElectron('documents that are slow to load', () => {
  const env = {};
  let basedir;
  let runner;
  let slowDelays; // delay (ms) of each read of slow.xhtml, the last one repeats
  let slowReads;
  let slowTimers;

  // The runner only subscribes to its first event emitter, so all tests share it.
  beforeAll(() => {
    const emitter = new EventEmitter();
    emitter.send = emitter.emit;
    emitter.ace_notElectronIpcMainRenderer = true;
    // A pool of one window, so consecutive documents have to share it.
    require('@daisy/ace-axe-runner-electron/lib/init').prepareLaunch(emitter, 1);
    runner = require('@daisy/ace-axe-runner-electron').createAxeRunner(emitter, 1);
  });

  beforeEach(async () => {
    for (const [key, value] of Object.entries({
      ACE_TIMEOUT_INITIAL: TIMEOUT_INITIAL,
      ACE_TIMEOUT_EXTENSION: TIMEOUT_EXTENSION,
    })) {
      env[key] = process.env[key];
      process.env[key] = `${value}`;
    }

    basedir = tmp.dirSync({ prefix: 'ace_slow_', unsafeCleanup: true });
    ['first', 'slow'].forEach((name) => {
      fs.writeFileSync(path.join(basedir.name, `${name}.xhtml`), xhtml(name));
    });

    fs.writeFileSync(
      path.join(basedir.name, 'slow-image.xhtml'),
      xhtml('slow-image', '<img src="slow.svg" alt="" />'),
    );
    fs.writeFileSync(path.join(basedir.name, 'slow.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');

    slowReads = 0;
    slowTimers = [];
    const readFile = fs.readFile;
    jest.spyOn(fs, 'readFile').mockImplementation((file, ...args) => {
      if (path.basename(`${file}`) !== 'slow.xhtml') {
        readFile(file, ...args);
        return;
      }
      const delay = slowDelays[Math.min(slowReads, slowDelays.length - 1)];
      slowReads++;
      if (delay !== NEVER) {
        slowTimers.push(setTimeout(() => readFile(file, ...args), delay));
      }
    });

    // Resources of a document are streamed, unlike the document itself.
    const createReadStream = fs.createReadStream;
    jest.spyOn(fs, 'createReadStream').mockImplementation((file, ...args) => {
      if (path.basename(`${file}`) !== 'slow.svg') {
        return createReadStream(file, ...args);
      }
      const stream = new PassThrough();
      const delay = slowDelays[Math.min(slowReads, slowDelays.length - 1)];
      slowReads++;
      if (delay !== NEVER) {
        slowTimers.push(setTimeout(() => createReadStream(file, ...args).pipe(stream), delay));
      }
      return stream;
    });

    await runner.launch();
  });

  afterEach(async () => {
    slowTimers.forEach(clearTimeout);
    await runner.close();
    jest.restoreAllMocks();
    Object.entries(env).forEach(([key, value]) => {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    });
    basedir.removeCallback();
  });

  const check = (name) => runner.run(
    `file://${path.join(basedir.name, `${name}.xhtml`)}`,
    [],
    [fakeChecker],
    basedir.name,
  );

  test('loading again after a slow start is not reported as a failure', async () => {
    slowDelays = [TIMEOUT_INITIAL * 2, 0];
    await expect(check('slow')).resolves.toEqual({ title: 'slow' });
    expect(slowReads).toBe(2);
  });

  test('loading again while a resource is slow is not reported as a failure', async () => {
    slowDelays = [TIMEOUT_INITIAL * 2, 0];
    await expect(check('slow-image')).resolves.toEqual({ title: 'slow-image' });
    expect(slowReads).toBe(2);
  });

  test('loading again does not check the previous document of a reused window', async () => {
    slowDelays = [TIMEOUT_INITIAL * 2, 0];
    await expect(check('first')).resolves.toEqual({ title: 'first' });
    await expect(check('slow')).resolves.toEqual({ title: 'slow' });
  });

  test('a document that is always slow gets the extended time after one retry', async () => {
    slowDelays = [TIMEOUT_INITIAL * 2];
    await expect(check('slow')).resolves.toEqual({ title: 'slow' });
    expect(slowReads).toBe(2);
  });

  test('a document that never loads still fails', async () => {
    slowDelays = [NEVER];
    await expect(check('slow')).rejects.toMatch(/^Timeout/);
    expect(slowReads).toBe(2);
  });
});
