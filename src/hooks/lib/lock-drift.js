// Compares the versions pinned in a uv.lock with the dist-info folders in a venv.
// Reads file and directory names only; no Python is run and no TOML library is used.

const fs = require('fs');
const path = require('path');

const DIST_INFO = '.dist-info';
const SITE_DIRS_WINDOWS = ['Lib', 'site-packages'];

// Normalises a package name the PEP 503 way: lowercase, runs of `-_.` become `_`.
//
// Args:
//   name: a package name as written in a lock or a dist-info folder.
// Returns:
//   the normalised name.
function normName(name) {
    return String(name).toLowerCase().replace(/[-_.]+/g, '_');
}

// Reads the first `key = "value"` of a line, or null.
//
// Args:
//   line: one line of the lock.
//   key: `name` or `version`.
// Returns:
//   the quoted value, or null when the line is not that key.
function quotedValue(line, key) {
    const m = new RegExp('^' + key + '\\s*=\\s*"([^"]*)"').exec(line.trim());
    return m ? m[1] : null;
}

// Parses a uv.lock by line scan. A `[[package]]` line opens a block; the first
// name and the first version in it are kept.
//
// Args:
//   text: the lock file text.
// Returns:
//   Map of normalised name to version.
function parseUvLock(text) {
    const out = new Map();
    let name = null;
    let version = null;
    let open = false;
    const close = () => {
        if (open && name !== null && version !== null) out.set(normName(name), version);
    };
    for (const line of String(text).split(/\r?\n/)) {
        if (line.trim() === '[[package]]') {
            close();
            open = true; name = null; version = null;
            continue;
        }
        if (!open) continue;
        if (name === null) name = quotedValue(line, 'name');
        if (version === null) version = quotedValue(line, 'version');
    }
    close();
    return out;
}

// Lists the site-packages folders of a venv, POSIX and Windows layouts.
//
// Args:
//   venvDir: absolute path of the venv.
// Returns:
//   array of existing site-packages paths.
function sitePackagesDirs(venvDir) {
    const dirs = [path.join(venvDir, ...SITE_DIRS_WINDOWS)];
    try {
        for (const e of fs.readdirSync(path.join(venvDir, 'lib'))) {
            if (e.startsWith('python')) dirs.push(path.join(venvDir, 'lib', e, 'site-packages'));
        }
    } catch (e) { /* no lib folder */ }
    return dirs.filter(d => fs.existsSync(d));
}

// Reads the installed versions from dist-info folder names.
//
// Args:
//   venvDir: absolute path of the venv.
//   names: package names to look for; others are ignored.
// Returns:
//   Map of normalised name to the array of versions found (all of them).
function installedVersions(venvDir, names) {
    const want = new Set(names.map(normName));
    const out = new Map();
    for (const site of sitePackagesDirs(venvDir)) {
        for (const entry of fs.readdirSync(site)) {
            if (!entry.endsWith(DIST_INFO)) continue;
            const stem = entry.slice(0, -DIST_INFO.length);
            const cut = stem.indexOf('-');
            if (cut < 1) continue;
            const key = normName(stem.slice(0, cut));
            if (!want.has(key)) continue;
            const versions = out.get(key) || [];
            versions.push(stem.slice(cut + 1));
            out.set(key, versions);
        }
    }
    return out;
}

// Reports one line for a package that differs from the lock.
//
// Args:
//   pkg: the package name as configured.
//   locked: the lock version, or undefined.
//   found: installed versions, or undefined.
//   venv: the venv path as configured, for the label.
// Returns:
//   the line, or null when the package matches.
function packageLine(pkg, locked, found, venv) {
    if (locked === undefined) return `${pkg}: not in lock (${venv})`;
    if (!found || found.length === 0) return `${pkg}: not installed, uv.lock ${locked} (${venv})`;
    if (found.length === 1 && found[0] === locked) return null;
    return `${pkg}: installed ${found.join(' and ')}, uv.lock ${locked} (${venv})`;
}

// Builds the drift report for one lockDrift entry. An unreadable lock or venv
// gives one line and no more.
//
// Args:
//   entry: { lock, venv, packages }; lock and venv are relative to root.
//   root: the repository toplevel.
// Returns:
//   array of report lines; empty when nothing drifts.
function driftReport(entry, root) {
    if (!Array.isArray(entry.packages)) return ['lockDrift entry needs a packages list'];
    let locked;
    try {
        locked = parseUvLock(fs.readFileSync(path.resolve(root, entry.lock), 'utf-8'));
    } catch (e) { return [`uv.lock unreadable (${entry.lock})`]; }
    const venvDir = path.resolve(root, entry.venv);
    if (!fs.existsSync(venvDir)) return [`venv unreadable (${entry.venv})`];
    let found;
    try {
        found = installedVersions(venvDir, entry.packages);
    } catch (e) { return [`venv unreadable (${entry.venv})`]; }
    const lines = entry.packages.map(pkg =>
        packageLine(pkg, locked.get(normName(pkg)), found.get(normName(pkg)), entry.venv));
    return lines.filter(l => l !== null);
}

module.exports = { parseUvLock, installedVersions, driftReport, normName };
