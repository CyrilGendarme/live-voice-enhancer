// Monorepo Metro config: the workspace root is handled by Expo; @popuri/kit is linked from
// ../../../popuri-kit (outside the repo), so watch it and ignore its own node_modules
// (one React, one React Native).
const { getDefaultConfig } = require("expo/metro-config");
const path = require("node:path");

const config = getDefaultConfig(__dirname);
const kit = path.resolve(__dirname, "../../../popuri-kit");
const root = path.resolve(__dirname, "../..");

config.watchFolders = [...(config.watchFolders ?? []), root, kit];
config.resolver.nodeModulesPaths = [path.resolve(__dirname, "node_modules"), path.resolve(root, "node_modules")];
const escaped = path.join(kit, "node_modules").replace(/[/\\]/g, "[/\\\\]").replace(/\./g, "\\.");
config.resolver.blockList = [new RegExp(`${escaped}[/\\\\].*`)];

module.exports = config;
