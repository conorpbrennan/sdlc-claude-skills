// The auto-handoff diagnostic log: one JSON line per event in ~/.claude/sdlc.log
// (SDLC_LOG_PATH overrides), read back by /sdlc:log. It holds ids, fixed
// reasons, counts and error messages, never a prompt, message or handoff text:
// only the FIELDS below are written. All writes are best-effort.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { rotate } = require('../timing-log.js');

const LOG_PATH_ENV = 'SDLC_LOG_PATH';
const DEFAULT_LOG_SEGMENTS = Object.freeze(['.claude', 'sdlc.log']);
const LOG_MODE = 0o600;
const MAX_LINES = 2000;
const SHOWN_LINES = 50;
const MAX_VALUE_CHARS = 200;
const EVENTS = Object.freeze({
    ARMED: 'armed',
    WAITING: 'waiting',
    BASELINE_OFF: 'baseline_off',
    HANDOFF_STARTED: 'handoff_started',
    CHECK: 'check',
    READY: 'ready',
    TAKE: 'take',
    CLEARED: 'cleared',
    CARRIED: 'carried',
    RESUMED: 'resumed',
    STOPPED: 'stopped',
    ERROR: 'error',
    LEDGER: 'ledger',
});
const FIELDS = Object.freeze(new Set([
    'session', 'from', 'reason', 'ok', 'missing', 'count', 'found', 'action', 'agent', 'tokens', 'percent', 'threshold', 'fire',
]));

// Args: none.
// Returns: the log's path.
function logPath() {
    return process.env[LOG_PATH_ENV] || path.join(os.homedir(), ...DEFAULT_LOG_SEGMENTS);
}

// Args:
//   value: one field's value.
// Returns: a number or boolean as it is, a string cut to MAX_VALUE_CHARS, a
//   list of such strings; undefined (left out of the line) for anything else.
function clean(value) {
    if (typeof value === 'string') return value.slice(0, MAX_VALUE_CHARS);
    if (typeof value === 'boolean' || Number.isFinite(value)) return value;
    if (!Array.isArray(value)) return undefined;
    return value.filter(v => typeof v === 'string').map(v => v.slice(0, MAX_VALUE_CHARS));
}

// Appends one line and trims the log. Never throws and never prints.
//
// Args:
//   event: one of EVENTS.
//   fields: the line's other values; keys outside FIELDS are dropped.
// Returns: nothing.
function logEvent(event, fields) {
    try {
        const record = { ts: new Date().toISOString(), event };
        for (const [key, value] of Object.entries(fields || {})) {
            if (FIELDS.has(key)) record[key] = clean(value);
        }
        const file = logPath();
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.appendFileSync(file, `${JSON.stringify(record)}\n`, { mode: LOG_MODE });
        rotate(file, MAX_LINES);
    } catch {
        // A logging fault must not change what the caller does.
    }
}

// Args:
//   line: one line of the log.
//   sid: a session id.
// Returns: true when the line is that session's, or carried from it.
function isOfSession(line, sid) {
    try {
        const record = JSON.parse(line);
        return record.session === sid || record.from === sid;
    } catch {
        return false;
    }
}

// Args:
//   sid: the session to filter to; every session when absent.
// Returns: the last SHOWN_LINES lines, oldest first; [] when the log cannot be
//   read.
function readLog(sid) {
    try {
        const lines = fs.readFileSync(logPath(), 'utf8').split('\n').filter(Boolean);
        return (sid ? lines.filter(line => isOfSession(line, sid)) : lines).slice(-SHOWN_LINES);
    } catch {
        return [];
    }
}

module.exports = { EVENTS, MAX_LINES, SHOWN_LINES, MAX_VALUE_CHARS, logEvent, readLog };
