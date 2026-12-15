// Bundles the native audio worker (TS + @lve/core) into src/native-audio.cjs for Electron.
import { build } from "rolldown";
await build({
  input: new URL("./audio-worker.ts", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1"),
  platform: "node",
  external: ["audify", /^node:/],
  output: { file: new URL("../src/native-audio.cjs", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1"), format: "cjs" },
});
console.log("native worker bundled");
