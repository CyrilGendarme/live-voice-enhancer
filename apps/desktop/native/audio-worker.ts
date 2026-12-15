/**
 * Native audio engine (worker thread of the Electron main process).
 *
 * RtAudio (audify, prebuilt N-API binary) opens a duplex stream on ASIO, WASAPI (shared or
 * exclusive) or DirectSound, and every input buffer runs through the same @lve/core
 * LiveProcessor as the browser worklet. Running in its own worker keeps the audio callbacks
 * away from the main process and renderer event loops.
 */
import { LiveProcessor, type EngineCommand } from "@lve/core";
import { parentPort } from "node:worker_threads";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { RtAudio } = require("audify") as typeof import("audify");

export const APIS = { ASIO: 6, WASAPI: 7, DS: 8 } as const;
export type NativeApi = keyof typeof APIS;
const FLOAT32 = 0x10;
const MINIMIZE_LATENCY = 0x2;
const HOG_DEVICE = 0x4; // WASAPI exclusive mode
const SCHEDULE_REALTIME = 0x8;

export interface NativeStartOptions {
  api: NativeApi;
  inputId: number;
  outputId: number;
  sampleRate: number;
  frames: number;
  exclusive: boolean;
  inputChannel: number;
}

type Msg =
  | { type: "list"; reqId: number }
  | { type: "start"; reqId: number; options: NativeStartOptions }
  | { type: "stop"; reqId: number }
  | { type: "measure"; reqId: number }
  | { type: "cmd"; cmd: EngineCommand };

const port = parentPort!;
let rt: InstanceType<typeof RtAudio> | null = null;
let lp: LiveProcessor | null = null;
let statusTimer: ReturnType<typeof setInterval> | null = null;
let items: EngineCommand[] = [];
let syncCmd: EngineCommand | null = null;
let running: { options: NativeStartOptions; inChannels: number; frames: number; sampleRate: number } | null = null;
let callbacks = 0;
let lastCallback = 0;
let lateCallbacks = 0;

// Round-trip probe (same idea as the worklet's).
const probe = { state: "idle" as "idle" | "noise" | "wait", count: 0, noise: 0, sent: 0, reqId: 0 };

function list() {
  return (Object.keys(APIS) as NativeApi[]).map((api) => {
    try {
      const r = new RtAudio(APIS[api]);
      const devices = r.getDevices().map((d) => ({
        id: d.id, name: d.name, inputs: d.inputChannels, outputs: d.outputChannels,
        defaultIn: !!d.isDefaultInput, defaultOut: !!d.isDefaultOutput,
        sampleRates: d.sampleRates, preferredSampleRate: d.preferredSampleRate,
      }));
      return { api, devices };
    } catch (e) {
      return { api, devices: [], error: String(e) };
    }
  });
}

function stop() {
  if (statusTimer) clearInterval(statusTimer);
  statusTimer = null;
  try {
    rt?.stop();
  } catch { /* not running */ }
  try {
    rt?.closeStream();
  } catch { /* not open */ }
  rt = null;
  lp = null;
  running = null;
}

function start(o: NativeStartOptions) {
  stop();
  const r = new RtAudio(APIS[o.api]);
  const devs = r.getDevices();
  const din = devs.find((d) => d.id === o.inputId);
  const dout = devs.find((d) => d.id === o.outputId);
  if (!din || din.inputChannels < 1) throw new Error("Input device not available on " + o.api);
  if (!dout || dout.outputChannels < 1) throw new Error("Output device not available on " + o.api);
  const inChannels = Math.min(2, din.inputChannels);
  const outChannels = Math.min(2, dout.outputChannels);
  const p = new LiveProcessor(o.sampleRate, () => performance.now());
  if (syncCmd) p.handle(syncCmd);
  items.forEach((c) => p.handle(c));
  p.inputChannel = o.inputChannel;
  const frames = o.frames;
  const chans = [new Float32Array(frames), new Float32Array(frames)];
  const mono = new Float32Array(frames);
  let outBuf = Buffer.alloc(frames * outChannels * 4);
  let outF = new Float32Array(outBuf.buffer, outBuf.byteOffset, frames * outChannels);
  let sampleCount = 0;
  const flags = MINIMIZE_LATENCY | SCHEDULE_REALTIME | (o.exclusive && o.api === "WASAPI" ? HOG_DEVICE : 0);
  r.openStream(
    { deviceId: o.outputId, nChannels: outChannels, firstChannel: 0 },
    { deviceId: o.inputId, nChannels: inChannels, firstChannel: 0 },
    FLOAT32, o.sampleRate, frames, "Live Voice Enhancer",
    (input: Buffer) => {
      const t = performance.now();
      // WASAPI shared mode delivers in ~10 ms device periods, so bursts are normal: only count real gaps.
      if (lastCallback && t - lastCallback > (frames / o.sampleRate) * 1000 * 2 + 12) lateCallbacks++;
      lastCallback = t;
      callbacks++;
      const x = new Float32Array(input.buffer, input.byteOffset, input.length / 4);
      const n = Math.floor(x.length / inChannels);
      if (n !== chans[0].length) {
        chans[0] = new Float32Array(n); chans[1] = new Float32Array(n);
        outBuf = Buffer.alloc(n * outChannels * 4);
        outF = new Float32Array(outBuf.buffer, outBuf.byteOffset, n * outChannels);
      }
      for (let i = 0; i < n; i++) for (let c = 0; c < inChannels; c++) chans[c][i] = x[i * inChannels + c];
      const m = mono.length >= n ? mono.subarray(0, n) : new Float32Array(n);
      if (probe.state !== "idle") runProbe(chans[0].subarray(0, n), m, n, o.sampleRate, sampleCount);
      else p.process(chans.slice(0, inChannels).map((ch) => ch.subarray(0, n)), [m], n);
      for (let i = 0; i < n; i++) for (let c = 0; c < outChannels; c++) outF[i * outChannels + c] = m[i];
      sampleCount += n;
      r.write(outBuf);
    },
    null,
    flags,
  );
  r.start();
  rt = r;
  lp = p;
  running = { options: o, inChannels, frames, sampleRate: o.sampleRate };
  callbacks = 0;
  lateCallbacks = 0;
  lastCallback = 0;
  statusTimer = setInterval(() => {
    if (!lp) return;
    port.postMessage({ type: "status", status: { ...lp.status(), nativeLate: lateCallbacks, callbacks } });
  }, 40);
  return { api: r.getApi(), frames, sampleRate: o.sampleRate, inChannels, outChannels, streamLatency: r.getStreamLatency() };
}

function runProbe(input: Float32Array, out: Float32Array, n: number, sr: number, _t: number) {
  out.fill(0);
  if (probe.state === "noise") {
    for (let i = 0; i < n; i++) probe.noise = Math.max(probe.noise, Math.abs(input[i]));
    probe.count += n;
    if (probe.count >= sr * 0.3) {
      probe.state = "wait";
      probe.sent = 0;
      const len = Math.min(n, Math.round(sr * 0.002));
      for (let i = 0; i < len; i++) out[i] = 0.8 * Math.sin((Math.PI * i) / len);
    }
    return;
  }
  for (let i = 0; i < n; i++) {
    if (Math.abs(input[i]) > Math.max(0.05, probe.noise * 4)) {
      port.postMessage({ type: "reply", reqId: probe.reqId, result: { ok: true, ms: ((probe.sent + i) / sr) * 1000 } });
      probe.state = "idle";
      return;
    }
  }
  probe.sent += n;
  if (probe.sent > sr) {
    port.postMessage({ type: "reply", reqId: probe.reqId, result: { ok: false } });
    probe.state = "idle";
  }
}

port.on("message", (msg: Msg) => {
  const reply = (result: unknown, error?: string) => port.postMessage({ type: "reply", reqId: (msg as { reqId: number }).reqId, result, error });
  try {
    switch (msg.type) {
      case "list": reply(list()); break;
      case "start": reply(start(msg.options)); break;
      case "stop": stop(); reply(true); break;
      case "measure":
        if (!running) { reply({ ok: false }); break; }
        Object.assign(probe, { state: "noise", count: 0, noise: 0, sent: 0, reqId: msg.reqId });
        break;
      case "cmd":
        if (msg.cmd.op === "sync") syncCmd = msg.cmd;
        else if (msg.cmd.op !== "param" && msg.cmd.op !== "enable") items = [...items.filter((c) => c.op !== msg.cmd.op), msg.cmd];
        lp?.handle(msg.cmd);
        break;
    }
  } catch (e) {
    stop();
    reply(null, (e as Error).message);
  }
});
