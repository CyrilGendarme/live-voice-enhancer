// Monorepo Metro config: the workspace root is handled by Expo; @popuri/kit is linked from
// ../../../popuri-kit (outside the repo), so watch it and ignore its own node_modules
// (one React, one React Native).
const { getDefaultConfig } = require("expo/metro-config");
const path = require("node:path");
const fs = require("node:fs");

// Where @popuri/kit really is: its file: link points next to the repo locally, and at
// vendor/popuri-kit in CI (EAS packs only this repository, see popuri-kit/ci/vendor-kit.mjs).
function findKit(from) {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const link = path.join(dir, "node_modules", "@popuri", "kit");
    if (fs.existsSync(link)) return fs.realpathSync(link);
    if (path.dirname(dir) === dir) throw new Error("@popuri/kit is not installed: run npm install");
  }
}

const config = getDefaultConfig(__dirname);
const kit = findKit(__dirname);
const root = path.resolve(__dirname, "../..");

config.watchFolders = [...(config.watchFolders ?? []), root, kit];
config.resolver.nodeModulesPaths = [path.resolve(__dirname, "node_modules"), path.resolve(root, "node_modules")];
const escaped = path.join(kit, "node_modules").replace(/[/\\]/g, "[/\\\\]").replace(/\./g, "\\.");
config.resolver.blockList = [new RegExp(`${escaped}[/\\\\].*`)];

module.exports = config;
