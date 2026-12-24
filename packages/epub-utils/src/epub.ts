import path from 'node:path';
import extractZip from 'extract-zip';
import fs from 'fs-extra';
import StreamZip from 'node-stream-zip';
import tmp from 'tmp';
import winston from 'winston';
import { EpubData, EpubParser } from './epub-parse.js';

tmp.setGracefulCleanup();

const LOG_DEBUG_URLS = process.env.LOG_DEBUG_URLS === '1';

async function unzip(
  unzipDir: string | undefined,
  zipPath: string,
  useLegacyZipLib = false,
): Promise<string> {
  const tmpdir = unzipDir ?? tmp.dirSync({ unsafeCleanup: true, keep: LOG_DEBUG_URLS }).name;
  if (LOG_DEBUG_URLS) {
    console.log('>>>>>> LOG_DEBUG_URLS');
    console.log(zipPath);
    console.log(tmpdir);
  }
  return new Promise<string>((resolve, reject) => {
    if (useLegacyZipLib) {
      extractZip(zipPath, { dir: tmpdir })
        .then(() => {
          resolve(tmpdir);
        })
        .catch((err: unknown) => {
          if (LOG_DEBUG_URLS) {
            console.log(err);
          }
          reject(err);
        });
    } else {
      const zip = new StreamZip({
        file: zipPath,
        storeEntries: true, // zip.entries() zip.entriesCount (necessary for zip.extract())
      });
      zip.on('error', (err) => {
        if (LOG_DEBUG_URLS) {
          console.log(err);
        }
        reject(err);
      });
      zip.on('ready', () => {
        zip.extract(null, tmpdir, (err, count) => {
          if (LOG_DEBUG_URLS) {
            console.log(`ZIP COUNT ${count}`);
          }
          zip.close();
          if (err) {
            if (LOG_DEBUG_URLS) {
              console.log(err);
            }
            reject(err);
          } else {
            resolve(tmpdir);
          }
        });
      });
      if (LOG_DEBUG_URLS) {
        zip.on('extract', (entry, file) => {
          console.log(`ZIP EXTRACT ${entry.name} to ${file}`);
        });
        zip.on('entry', (entry) => {
          console.log(`ZIP ENTRY ${entry.name}`);
        });
      }
    }
  });
}

async function retryUnzip(
  unzipDir: string | undefined,
  epub: EPUB,
  error: unknown,
): Promise<string> {
  if (!(error instanceof Error) || !error.message) throw error;
  winston.info('Trying to repair the archive and unzip again...');
  try {
    // Detect 'invalid comment length' errors
    const invalidCommentLengthMatch = error.message.match(
      /invalid comment length\. expected: (\d+)\. found: (\d)/,
    );
    if (invalidCommentLengthMatch) {
      let tmpEPUB = tmp.fileSync({ postfix: '.epub' }).name;
      const size = fs.statSync(epub.path).size;
      const truncatedSize = size - Number(invalidCommentLengthMatch[1]);
      let needsDelete = false;
      try {
        fs.copySync(epub.path, tmpEPUB);
        needsDelete = true;
      } catch (err) {
        winston.debug(err);
        tmpEPUB = epub.path + '.ace.zipfix.epub';
        try {
          fs.copySync(epub.path, tmpEPUB);
          needsDelete = true;
        } catch (err2) {
          winston.debug(err2);
          throw err2;
        }
      }
      fs.truncateSync(tmpEPUB, truncatedSize);
      const res = await unzip(unzipDir, tmpEPUB, true);
      if (needsDelete) {
        process.nextTick(() => {
          void fs.unlink(tmpEPUB);
        });
      }
      return res;
    } else {
      winston.error('The ZIP archive couldn’t be repaired.');
    }
  } catch (err) {
    winston.error('Unzipping failed again');
    winston.debug(err);
    throw err;
  }
  throw error;
}

export default class EPUB extends EpubData {
  path: string;
  basedir: string | undefined;
  parsed = false;

  constructor(epub: string, cwd: string = process.cwd()) {
    super();
    this.path = path.resolve(cwd, epub);
    this.basedir = undefined;
    this.navDoc = {};
  }

  get expanded(): boolean {
    return fs.statSync(this.path).isDirectory();
  }

  async extract(unzipDir?: string): Promise<this> {
    if (this.basedir) {
      return this;
    }
    if (this.expanded) {
      winston.verbose('EPUB is already unpacked');
      this.basedir = this.path;
      return this;
    }
    winston.verbose('Extracting EPUB');
    let unzippedDir: string;
    try {
      unzippedDir = await unzip(unzipDir, this.path);
    } catch (error) {
      winston.error(
        'Failed to unzip EPUB (the ZIP archive may be corrupt). TRYING LEGACY ZIP LIB ...',
      );
      winston.debug(error);
      try {
        unzippedDir = await unzip(unzipDir, this.path, true);
      } catch (error) {
        winston.error(
          'Failed to unzip EPUB again (the ZIP archive may be corrupt). TRYING ZIP PATCH ...',
        );
        winston.debug(error);
        unzippedDir = await retryUnzip(unzipDir, this, error);
      }
    }
    this.basedir = unzippedDir;
    return this;
  }

  async parse(): Promise<this> {
    if (this.parsed) return this;
    const basedir = this.basedir;
    if (!basedir) {
      throw new Error('The EPUB must be extracted before it can be parsed.');
    }
    try {
      const parsed = await new EpubParser().parse(basedir);
      Object.assign(this, parsed);
      this.parsed = true;
      return this;
    } catch (err) {
      winston.error('Failed to parse EPUB');
      throw err;
    }
  }
}
