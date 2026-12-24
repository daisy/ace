'use strict';

const { config, paths } = require('@daisy/ace-config');
const fs = require('fs-extra');
const path = require('path');
const winston = require('winston');
const { v4: uuidv4, validate: uuidValidate, version: uuidVersion } = require('uuid');

const defaults = require('./defaults');

const pkg = require('@daisy/ace-meta/package');

const os = require('os');

const logConfig  = config.get('logging', defaults.logging);

// Minimalist OpenPanel telemetry integration

let _telemetryDisabled =
  !!process.env.JEST_TESTS || // comment this to check telemetry during unit tests
  process.env.DAISY_ACE_TELEMETRY === "0" || process.env.DAISY_ACE_TELEMETRY === "false"
  || logConfig.DAISY_ACE_TELEMETRY === "0" || logConfig.DAISY_ACE_TELEMETRY === 0 || logConfig.DAISY_ACE_TELEMETRY === "false" || logConfig.DAISY_ACE_TELEMETRY === false;

const { OpenPanel } = require('@openpanel/sdk');

const https = require('https');

// (0) HARD-CODED
const OPENPANEL_TELEMETRY_URL = "https://api.openpanel.dev";
const OPENPANEL_TELEMETRY_CLIENT_ID = "b759de45-21b7-4382-8897-4ac6625e70a3";
const OPENPANEL_TELEMETRY_CLIENT_SECRET = "sec_819006vv0zx19713089w";

let _OpenPanel_url = OPENPANEL_TELEMETRY_URL;
let _OpenPanel_clientId = OPENPANEL_TELEMETRY_CLIENT_ID;
let _OpenPanel_clientSecret = OPENPANEL_TELEMETRY_CLIENT_SECRET;

// (1) ENV VARS
let _OpenPanel_ENV = false;
if (process.env.DAISY_ACE_OPENPANEL_TELEMETRY_CLIENT_ID && process.env.DAISY_ACE_OPENPANEL_TELEMETRY_CLIENT_SECRET) {
  _OpenPanel_ENV = true;
  _OpenPanel_clientId = process.env.DAISY_ACE_OPENPANEL_TELEMETRY_CLIENT_ID;
  _OpenPanel_clientSecret = process.env.DAISY_ACE_OPENPANEL_TELEMETRY_CLIENT_SECRET;
}
if (process.env.DAISY_ACE_OPENPANEL_TELEMETRY_URL) {
  _OpenPanel_ENV = true;
  _OpenPanel_url = process.env.DAISY_ACE_OPENPANEL_TELEMETRY_URL;
}

// (2) JSON CONFIG
let _OpenPanel_CONF = false;
if (logConfig.DAISY_ACE_OPENPANEL_TELEMETRY_CLIENT_ID && logConfig.DAISY_ACE_OPENPANEL_TELEMETRY_CLIENT_SECRET) {
  _OpenPanel_CONF = true;
  _OpenPanel_clientId = logConfig.DAISY_ACE_OPENPANEL_TELEMETRY_CLIENT_ID;
  _OpenPanel_clientSecret = logConfig.DAISY_ACE_OPENPANEL_TELEMETRY_CLIENT_SECRET;
}
if (logConfig.DAISY_ACE_OPENPANEL_TELEMETRY_URL) {
  _OpenPanel_CONF = true;
  _OpenPanel_url = logConfig.DAISY_ACE_OPENPANEL_TELEMETRY_URL;
}

// (3) JSON REMOTE
// The credentials fetch is asynchronous, so telemetry events wait for this
// promise to settle before using the OpenPanel instance. If the request fails
// (or times out), the last successfully fetched JSON config is used from the
// local cache, falling back to the hard-coded credentials if none is available.
const OPENPANEL_REMOTE_TIMEOUT_MS = 4000;
const OPENPANEL_TELEMETRY_CACHE_FILENAME = 'openpanel_telemetry.json';
let _OpenPanel_REMOTE = false;
let _OpenPanel_remotePromise = Promise.resolve();

function applyOpenPanelRemoteInfo(jsonInfo) {
  if (!jsonInfo || typeof jsonInfo !== 'object' || jsonInfo.id !== 'org.daisy.ace') {
    return false;
  }
  if (
    jsonInfo.DAISY_ACE_OPENPANEL_TELEMETRY_CLIENT_ID &&
    jsonInfo.DAISY_ACE_OPENPANEL_TELEMETRY_CLIENT_SECRET
  ) {
    // _OpenPanel_REMOTE = true;
    _OpenPanel_clientId = jsonInfo.DAISY_ACE_OPENPANEL_TELEMETRY_CLIENT_ID;
    _OpenPanel_clientSecret = jsonInfo.DAISY_ACE_OPENPANEL_TELEMETRY_CLIENT_SECRET;
  }
  if (jsonInfo.DAISY_ACE_OPENPANEL_TELEMETRY_URL) {
    _OpenPanel_url = jsonInfo.DAISY_ACE_OPENPANEL_TELEMETRY_URL;
  }
  return true;
}

function applyCachedOpenPanelRemoteInfo() {
  try {
    const cachePath = path.join(paths.data, OPENPANEL_TELEMETRY_CACHE_FILENAME);
    applyOpenPanelRemoteInfo(JSON.parse(fs.readFileSync(cachePath, 'utf8')));
  } catch {
    // no usable cache: keep the hard-coded credentials
  }
}

if (!_telemetryDisabled && !process.env.JEST_TESTS && !_OpenPanel_ENV && !_OpenPanel_CONF) {
  const JSON_URL = 'https://raw.githubusercontent.com/daisy/ace/master/openpanel_telemetry.json';
  _OpenPanel_remotePromise = new Promise((resolve) => {
    let settled = false;
    let remoteApplied = false;
    const finish = () => {
      if (!settled) {
        settled = true;
        if (!remoteApplied) {
          applyCachedOpenPanelRemoteInfo();
        }
        resolve();
      }
    };
    try {
      const req = https.request(JSON_URL, (res) => {
        let data = '';
        res.on('data', (chunk) => {
            data += chunk;
        });
        res.on('end', () => {
            const httpOk = res.statusCode >= 200 && res.statusCode <= 299; // assumes HTTP req followed redirects 30x
            if (httpOk && data && data.length) {
                try {
                  const jsonInfo = JSON.parse(data);
                  if (applyOpenPanelRemoteInfo(jsonInfo)) {
                    remoteApplied = true;
                    try {
                      fs.ensureDirSync(paths.data);
                      fs.writeFileSync(
                        path.join(paths.data, OPENPANEL_TELEMETRY_CACHE_FILENAME),
                        data,
                        {
                          mode: 0o600,
                        },
                      );
                    } catch (err) {
                      console.error(err);
                    }
                  }
                } catch (err) {
                    console.log(err);
                    // console.log(data);
                }
            }
            finish();
        });
        res.on('error', (error) => {
            console.error(error);
            finish();
        });
        res.on('aborted', finish);
      });
      req.setTimeout(OPENPANEL_REMOTE_TIMEOUT_MS, () => {
        req.destroy(new Error('OpenPanel telemetry config request timed out'));
      });
      req.on('error', (error) => {
        console.error(error);
        finish();
      });
      req.end();
    } catch (err) {
      console.log(err);
      finish();
    }
  });
}

// trivial obfuscation (the "secret" is not actually secret as it is shipped/bundled in the client app or cli ... can be revoked remotely if abused)
function deriveShift(clientId) {
  let sum = 0;
  for (let i = 0; i < clientId.length; i++) {
    sum += clientId.charCodeAt(i);
  }
  // 1 - 25
  return (sum % 25) + 1;
}
function shiftChar(char, shift) {
  const code = char.charCodeAt(0);
  // a-z
  if (code >= 97 && code <= 122) {
    return String.fromCharCode(((code - 97 + shift) % 26 + 26) % 26 + 97);
  }
  // 0-9: 48-57
  if (code >= 48 && code <= 57) {
    return String.fromCharCode(((code - 48 + shift) % 10 + 10) % 10 + 48);
  }
  return char;
}
function encode(secret, clientId) {
  return "sec_" + secret.replace(/^sec_/, "")
    .split("")
    .map((char) => shiftChar(char, deriveShift(clientId)))
    .join("");
}
function decode(encodedSecret, clientId) {
  return "sec_" + encodedSecret.replace(/^sec_/, "")
    .split("")
    .map((char) => shiftChar(char, -deriveShift(clientId)))
    .join("");
}
const APP_INSTALL_ID_FILENAME = 'APP_INSTALL_ID';
const APP_INSTALL_ID_RESET_DAYS = 7;
const APP_INSTALL_ID_FALLBACK = '_';

function getUtcDatePrefix(date) {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}${month}${day}`;
}

function parseUtcDatePrefix(datePrefix) {
  const match = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(datePrefix);
  if (!match) {
    return undefined;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const timestamp = Date.UTC(year, month - 1, day);
  const date = new Date(timestamp);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return undefined;
  }
  return timestamp;
}

function isAppInstallIdFresh(value, now) {
  const separatorIndex = value.indexOf('_');
  if (separatorIndex === -1) {
    return false;
  }
  const datePrefix = value.slice(0, separatorIndex);
  const uuid = value.slice(separatorIndex + 1);
  if (!uuidValidate(uuid) || uuidVersion(uuid) !== 4) {
    return false;
  }
  const prefixTimestamp = parseUtcDatePrefix(datePrefix);
  if (typeof prefixTimestamp === 'undefined') {
    return false;
  }
  const todayTimestamp = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const ageDays = (todayTimestamp - prefixTimestamp) / (24 * 60 * 60 * 1000);
  return ageDays < APP_INSTALL_ID_RESET_DAYS;
}

function getAppInstallId() {
  try {
    const now = new Date();
    const installIdPath = path.join(paths.data, APP_INSTALL_ID_FILENAME);
    try {
      const existing = fs.readFileSync(installIdPath, 'utf8').replace(/[\r\n]+$/, '');
      if (isAppInstallIdFresh(existing, now)) {
        return existing;
      }
    } catch (err) {
      // file does not exist or cannot be read: fall through and create/overwrite it
    }
    const appInstallId = `${getUtcDatePrefix(now)}_${uuidv4()}`;
    fs.ensureDirSync(paths.data);
    fs.writeFileSync(installIdPath, `${appInstallId}\n`, { mode: 0o600 });
    return appInstallId;
  } catch (err) {
    return APP_INSTALL_ID_FALLBACK;
  }
}

const _OpenPanel_url_INITIAL = _OpenPanel_url;
const _OpenPanel_clientId_INITIAL = _OpenPanel_clientId;
const _OpenPanel_clientSecret_INITIAL = _OpenPanel_clientSecret;
let _OpenPanel_applied_url = _OpenPanel_url_INITIAL;
let _OpenPanel_applied_clientId = _OpenPanel_clientId_INITIAL;
let _OpenPanel_applied_clientSecret = _OpenPanel_clientSecret_INITIAL;
let _openPanel = undefined;
function resetOpenPanel() {
  _OpenPanel_applied_url = _OpenPanel_url;
  _OpenPanel_applied_clientId = _OpenPanel_clientId;
  _OpenPanel_applied_clientSecret = _OpenPanel_clientSecret;
  try {
    _openPanel = _telemetryDisabled ? undefined : new OpenPanel({
      apiUrl: _OpenPanel_url,
      clientId: _OpenPanel_clientId,
      clientSecret: decode(_OpenPanel_clientSecret, _OpenPanel_clientId),
      filter: function() {
        return !(_telemetryDisabled || process.env.DAISY_ACE_TELEMETRY === "0" || process.env.DAISY_ACE_TELEMETRY === "false");
      },
      // disabled: !(_telemetryDisabled || process.env.DAISY_ACE_TELEMETRY === "0" || process.env.DAISY_ACE_TELEMETRY === "false"),
      // _openPanel.ready();
    });
    if (_openPanel) {
      _openPanel.setGlobalProperties({
        ace_version: pkg.version,
        ace_app_gui: process.env.ACE_APP_GUI_LAUNCHER ? process.env.ACE_APP_GUI_LAUNCHER : "false",
        os_platform: os.platform(),
        os_type: os.type(),
        os_release: os.release(),
        os_version: os.version(),
        os_architecture: os.arch(),
        os_machine: os.machine(),
        appInstallId: getAppInstallId(),
        // node_environment: process.env.NODE_ENV !== 'development' ? 'prod?' : 'dev',
      });
    }
  } catch (eer) {
    console.log(eer);
    _openPanel = undefined;
  }
}
resetOpenPanel();

const telemetryAsync_ = async function(evStr, obj, wait = true) {
  if (_telemetryDisabled) {
    return;
  }
  // Wait for remote credentials to be resolved so events are not sent with the
  // stale hard-coded credentials before the remote config can update them.
  await _OpenPanel_remotePromise;
  if (_OpenPanel_applied_url !== _OpenPanel_url || _OpenPanel_applied_clientId !== _OpenPanel_clientId || _OpenPanel_applied_clientSecret !== _OpenPanel_clientSecret) {
    winston.debug("OpenPanel reset: ", `URL: ${_OpenPanel_applied_url} => ${_OpenPanel_url}`, `CLIENT ID: ${_OpenPanel_applied_clientId} => ${_OpenPanel_clientId}`, `SECRET: ${_OpenPanel_applied_clientSecret} => ${_OpenPanel_clientSecret}`);
    resetOpenPanel();
  }
  if (_openPanel) {
    try {
      if (wait) {
        await _openPanel.track(evStr, obj);
      } else {
        // fire and forget
        // void _openPanel.track(evStr, obj)
        _openPanel.track(evStr, obj).then(() => { /* noop */ }).catch((_err) => { /* noop */ }).finally(() => { /* noop */ });
      }
    } catch (eer) {
      console.log(eer);
    }
  }
}
module.exports.telemetryAsync = telemetryAsync_;
module.exports.telemetry = function(evStr, obj) {
  // void telemetryAsync(evStr, obj, false);
  telemetryAsync_(evStr, obj, false).then(() => { /* noop */ }).catch((_err) => { /* noop */ }).finally(() => { /* noop */ });
}

const disableWinstonFileTransport = false; // (typeof process.env.JEST_TESTS !== "undefined") && process.platform === "win32";

// https://github.com/winstonjs/winston/blob/3.2.1/lib/winston/transports/file.js
const closeTransportAndWaitForFinish = async (transport) => {
  if (!transport.close || // e.g. transport.name === 'console'
    disableWinstonFileTransport) {
    return Promise.resolve();
  }
  // e.g. transport.name === 'file'
  
  return new Promise((resolve, reject) => {
    transport._doneFinish = false;
    function done(wasTimeout) {
      if (transport._doneFinish) {
        return;
      }
      transport._doneFinish = true;
      if (!wasTimeout && transport._doneTimeoutID) {
        clearTimeout(transport._doneTimeoutID);
      }
      resolve();
    }
    transport._doneTimeoutID = setTimeout(() => {
      console.log("WINSTON TIMEOUT");
      done(true);
    }, 5000);

    if (transport._stream) {
      // https://github.com/winstonjs/winston/blob/49ccdb6604ecce590eda2915b130970ee0f1b6a3/lib/winston/transports/file.js#L96
      transport._stream.once('finish', done); // emitted too early!
      setImmediate(() => {
        transport._stream.end(); // https://github.com/nodejs/readable-stream/blob/4ba93f84cf8812ca2af793c7304a5c16de72088a/lib/_stream_writable.js#L547
      });
    } else {
      transport.once('closed', done); // emitted too early! also 'flush', see https://github.com/winstonjs/winston/blob/49ccdb6604ecce590eda2915b130970ee0f1b6a3/lib/winston/transports/file.js#L457-L469
      transport.close();
    }
  });
}

module.exports.initLogger = function initLogger(options = {}) {

  const dateNow = new Date();
  const msfromPosixEpochUntilNow = dateNow.getTime();
  const dateNowFormatted = dateNow.toISOString().replace(/:/g, "-").replace(/\./g, "-");

  if (!disableWinstonFileTransport) {

    if (!fs.existsSync(paths.log)) {
      try {
        fs.ensureDirSync(paths.log);
      } catch (err) {
        // ignore (other process won the dir creation race?)
      }
    } else {
      try {
        const msPer_second = 1000 * 1;
        const msPer_minute = msPer_second * 60;
        // const msPer_hour = msPer_minute * 60;
        // const msPer_day = msPer_hour * 24;
        // const msPer_year = msPer_day * 365;

        const msMax = (options.maxMinutes || defaults.logging.maxMinutes) * msPer_minute; // log files older than x minutes are deleted

        const dirContents = fs.readdirSync(paths.log);
        dirContents.forEach((dirEntry) => {
          const dirEntryPath = path.join(paths.log, dirEntry);
          const stats = fs.statSync(dirEntryPath);
          if (stats.isFile()) {
            const msDiff = msfromPosixEpochUntilNow - stats.mtimeMs; // stats.mtime.getTime()
            const doRemove = msDiff > msMax;
            if (doRemove) {
              // fs.removeSync(dirEntryPath);
              fs.unlink(dirEntryPath, (_err) => {
                // ignore (file busy / already open with read or write access?)
              });
            }
          }
        });
      } catch (err) {
        // ignore
      }
    }
  }

  let logConfigFileName = options.fileName || logConfig.fileName;
  let logfile = path.join(paths.log, logConfigFileName);
  if (!disableWinstonFileTransport) {
    do {
      let uniqueID = uuidv4();
      const ext = path.extname(logConfigFileName);
      const baseName = path.basename(logConfigFileName, ext && ext.length ? ext : undefined);
      logfile = path.join(paths.log, `${baseName}_${dateNowFormatted}_${uniqueID}${ext}`);
    } while (fs.existsSync(logfile));
  }

  const defaultLogger = winston.clear();

  // Colors are for the terminal only; keep ANSI escape codes out of the log file.
  const fileTransport = new winston.transports.File({
    name: 'file',
    filename: logfile,
    silent: disableWinstonFileTransport,
    format: winston.format.combine(
      winston.format.cli(),
      winston.format.uncolorize()
    ),
  });
  const consoleTransport = new winston.transports.Console({
    name: 'console',
    stderrLevels: ['error'],
    silent: false,
    format: winston.format.cli(),
  });
  const transports = [
    fileTransport
  ];
  if (!options.silent) {
    transports.push(consoleTransport);
  }

  const level = (options.verbose) ? 'verbose' : logConfig.level;
  winston.configure({
    level,
    transports,
  });

  // defaultLogger.on('error', () => { });
  // defaultLogger.emitErrs = false;

  // Properly wait that loggers write to file before exitting
  // See https://github.com/winstonjs/winston/issues/228
  winston.logAndWaitFinish = async (level, msg) => {
    return new Promise(async (resolve, reject) => {

      winston.log(level, msg
      //   , () => {
      //     resolve("LOG CALLBACK");
      // }
      );
      
      // defaultLogger.once("logged", () => {});

      for (const transport of transports) {
        try {
          await closeTransportAndWaitForFinish(transport);
        } catch (err) {
          console.log(err);
        }
      }

      resolve();
    });
  };
};
