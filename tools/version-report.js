'use strict';
// Prints the sdlc plugin version that is running, installed and in the
// local marketplace clone. Used by /sdlc:version. Reads only.
const fs = require('fs');
const os = require('os');
const path = require('path');

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function report(root, configDir) {
  const manifest = path.join('.claude-plugin', 'plugin.json');
  const plugins = path.join(configDir, 'plugins');
  const installed = readJson(path.join(plugins, 'installed_plugins.json'));
  const versions = {
    running: readJson(path.join(root, manifest))?.version,
    installed: installed?.plugins?.['sdlc@sdlc-claude-skills']?.[0]?.version,
    marketplace: readJson(path.join(plugins, 'marketplaces', 'sdlc-claude-skills', manifest))?.version,
  };
  return Object.entries(versions).map(([k, v]) => `${k}: ${v || 'unknown'}`).join('\n');
}

module.exports = { report };

if (require.main === module) {
  const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  console.log(report(path.join(__dirname, '..'), configDir));
}
