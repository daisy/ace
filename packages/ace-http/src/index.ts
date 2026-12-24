import fs from 'node:fs';
import path from 'node:path';

import axeRunner from '@daisy/ace-axe-runner-puppeteer';
import ace from '@daisy/ace-core';
import type { AceOptions } from '@daisy/ace-core';
import { initLogger } from '@daisy/ace-logger';
import pkg from '@daisy/ace-meta/package.json' with { type: 'json' };
import type { ReportJson } from '@daisy/ace-report';
import { ZipArchive } from 'archiver';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import meow from 'meow';
import multer from 'multer';
import tmp from 'tmp';
import { v4 as uuidv4 } from 'uuid';
import winston from 'winston';

// tmp.setGracefulCleanup();

/** The directory where uploaded EPUB files are stored. */
const UPLOADS = tmp.dirSync({ unsafeCleanup: true }).name;
const DEFAULT_PORT = 8000;
const DEFAULT_HOST = 'localhost';

/** The status of a job, as reported to the client. */
const JOB_STATUS = { done: 0, processing: 1, error: -1 } as const;

type JobStatus = (typeof JOB_STATUS)[keyof typeof JOB_STATUS];

/** The links to the report of a job, set once the job has finished. */
interface JobReport {
  zip: string | undefined;
  json: string | undefined;
}

/** The job information that is returned to the client. */
interface PublicJobData {
  /** The URL of the job. */
  job: string;
  status: JobStatus;
  report: JobReport;
}

/** The job information that is only used internally. */
interface InternalJobData {
  /** The identifier of the job. */
  id: string;
  /** The directory to write the report of the job to. */
  outputDir: string;
  /** The path of the uploaded EPUB file. */
  epubPath: string;
  /** The language of the report. */
  lang: string | undefined;
  /** The timeout, in milliseconds, of checking a single content document. */
  timeout: number | undefined;
  /** Skip the expensive extractions (e.g. the media resources) of content documents. */
  doNotReportMedia?: boolean | undefined;
}

interface JobData {
  public: PublicJobData;
  internal: InternalJobData;
}

let server = express();
const upload = multer({ dest: UPLOADS });
const joblist: JobData[] = [];
let baseurl = '';

const meowHelpMessage = `
  Usage: ace-http [options]

  Options:

    -h, --help             output usage information
    -v, --version          output the version number

    -H, --host             set the server's hostname (default: ${DEFAULT_HOST})
    -p, --port             set the server's port (default: ${DEFAULT_PORT})

    -V, --verbose          display verbose output
    -s, --silent           do not display any output

    -l, --lang  <language> language code for localized messages (e.g. "fr"), default is "en"

    -T, --timeout <milliseconds> (default is 240000 per document)

    -M, --doNotReportMedia skips reporting media resources

    -C, --continueOnError  skip a content document that crashes the Axe runner, instead of aborting

    -E, --exiterror2 exit process with code 2 when fail (return-2-on-validation-error)
  Examples
    $ ace-http -p 3000`;
const meowOptions = {
  autoHelp: false,
  autoVersion: false,
  importMeta: import.meta,
  version: pkg.version,
  flags: {
    help: {
      shortFlag: 'h',
      type: 'boolean',
    },
    silent: {
      shortFlag: 's',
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
    host: {
      shortFlag: 'H',
      type: 'string',
    },
    port: {
      shortFlag: 'p',
      type: 'string',
    },
    lang: {
      shortFlag: 'l',
      type: 'string',
    },
    timeout: {
      shortFlag: 'T',
      type: 'string',
    },
    exiterror2: {
      // process exit code
      shortFlag: 'E',
      type: 'boolean',
    },
  },
} as const;
const cli = meow(meowHelpMessage, meowOptions);

/** Starts the HTTP server. */
export function run(): void {
  if (cli.flags.help) {
    cli.showHelp(0);
    return;
  }

  if (cli.flags.version) {
    cli.showVersion();
    return;
  }

  initLogger({
    verbose: !!cli.flags.verbose,
    silent: !!cli.flags.silent,
    fileName: 'ace-http.log',
  });

  server = express();
  initRoutes();

  const host = cli.flags.host ? cli.flags.host : DEFAULT_HOST;
  const port = cli.flags.port ? Number(cli.flags.port) : DEFAULT_PORT;
  baseurl = `http://${host}:${port}`; // just for convenience

  // todo customize port and hostname
  server.listen(port, host, () => {
    winston.info(`[ace-http] server listening on ${baseurl}`);
  });
}

function initRoutes(): void {
  server.get('/jobs/:jobid', getJob);
  server.post('/jobs/', upload.single('epub'), postJob);
  server.use('/jobs/:jobid/report/', getReport);
  server.get('/jobs/', getJobs);
}

/** Returns the information of a single job. */
function getJob(req: Request, res: Response, next: NextFunction): void {
  const jobdata = joblist.find((job) => job.internal.id === req.params.jobid);
  if (!jobdata) {
    res.sendStatus(404); // not found
  } else {
    res.json(jobdata.public);
  }
  next();
}

/** Returns a list of job objects. */
function getJobs(_req: Request, res: Response, next: NextFunction): void {
  const jobsinfo = joblist.map((jobdata) => jobdata.public);
  res.json(jobsinfo);
  next();
}

/** Starts a new job for the uploaded EPUB file. */
function postJob(req: Request, res: Response, next: NextFunction): void {
  if (!req.file) {
    res.sendStatus(400); // bad request
  } else {
    const jobid = uuidv4();
    const jobdata: JobData = {
      public: {
        job: `${baseurl}/jobs/${jobid}`,
        status: JOB_STATUS.processing,
        report: { zip: undefined, json: undefined },
      },
      internal: {
        id: jobid,
        outputDir: tmp.dirSync({ unsafeCleanup: true }).name,
        epubPath: req.file.path,
        lang: cli.flags.lang,
        timeout: cli.flags.timeout ? Number(cli.flags.timeout) : undefined,
      },
    };
    newJob(jobdata);

    res.status(201); // created
    res.json(jobdata.public);
  }
  next();
}

/**
 * Returns the report as either a ZIP file or a JSON object, depending on what
 * was specifically requested.
 */
function getReport(req: Request, res: Response): void {
  const jobdata = joblist.find((job) => job.internal.id === req.params.jobid);
  if (!jobdata) {
    res.sendStatus(404); // not found
  } else {
    if ('type' in req.query && req.query.type === 'json') {
      const jsonReport = JSON.parse(
        fs.readFileSync(path.join(jobdata.internal.outputDir, 'report.json'), 'utf8'),
      ) as ReportJson;
      res.json(jsonReport);
    } else {
      const id = jobdata.internal.id;
      res.type('application/zip');
      res.attachment(`ace-report-${id}.zip`);
      const archive = new ZipArchive({ zlib: { level: 9 } });
      archive.on('error', (err) => {
        winston.error(`[ace-http] ZIP error ${id}: ${err.message}`);
        if (!res.headersSent) {
          res.sendStatus(500);
        } else {
          res.destroy();
        }
      });
      archive.pipe(res);
      archive.directory(jobdata.internal.outputDir, `ace-report-${id}`);
      void archive.finalize();
    }
  }
}

/** Starts a new job, and executes it with Ace. */
function newJob(jobdata: JobData): void {
  winston.info('[ace-http] Job started');
  joblist.push(jobdata);

  const options: AceOptions = {
    cwd: process.cwd(),
    jobid: jobdata.internal.id,
    outdir: jobdata.internal.outputDir,
    lang: jobdata.internal.lang,
    timeout: jobdata.internal.timeout,
    doNotReportMedia: jobdata.internal.doNotReportMedia,
  };

  // execute the job with Ace
  ace(jobdata.internal.epubPath, options, axeRunner)
    .then((jobData) => {
      const jobId = jobData[0];
      const idx = joblist.findIndex((job) => job.internal.id === jobId);
      winston.info(`[ace-http] Job finished ${joblist[idx].internal.id}`);
      joblist[idx].public.status = JOB_STATUS.done;
      joblist[idx].public.report.zip = `${joblist[idx].public.job}/report/?type=zip`;
      joblist[idx].public.report.json = `${joblist[idx].public.job}/report/?type=json`;
    })
    .catch((_err: unknown) => {
      // `ace()` rejects with the job id when the EPUB is missing, and with the
      // error of the failed job otherwise. Either way, the failing job is the
      // one that was just started, so it can be identified by its own id.
      winston.info(`[ace-http] Job error ${jobdata.internal.id}`);
      jobdata.public.status = JOB_STATUS.error;
    });
}
