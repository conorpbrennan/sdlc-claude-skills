'use strict';
require('../src/hooks/lib/isolate-git-env.js').isolateGitEnv();
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { report } = require('./version-report.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'version-report-'));
function write(rel, data) {
  const file = path.join(tmp, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data));
}
const root = path.join(tmp, 'root');
const config = path.join(tmp, 'config');
write('root/.claude-plugin/plugin.json', { version: '1.0.1' });

// Nothing installed or cloned: unknown, not a crash.
assert.strictEqual(report(root, config),
  'running: 1.0.1\ninstalled: unknown\nmarketplace: unknown');

write('config/plugins/installed_plugins.json',
  { plugins: { 'sdlc@sdlc-claude-skills': [{ version: '1.0.2' }] } });
write('config/plugins/marketplaces/sdlc-claude-skills/.claude-plugin/plugin.json',
  { version: '1.0.3' });
assert.strictEqual(report(root, config),
  'running: 1.0.1\ninstalled: 1.0.2\nmarketplace: 1.0.3');

fs.rmSync(tmp, { recursive: true, force: true });
console.log('test-version-report: ok');
