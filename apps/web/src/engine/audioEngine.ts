/**
 * Browser / Electron audio engine: mic -> AudioWorklet (core chain) -> output device.
 * Asks for the smallest buffers the platform allows (latencyHint 0, no voice processing).
 */
import type { ChainItem, EngineCommand, EngineStatus } from "@lve/core";
import { desktop, type NativeApi, type NativeDeviceList } from "../state/platform";
import workletUrl from "./worklet.ts?worker&url";

export interface StreamSettings {
  inputDeviceId: string;
  outputDeviceId: string;
  sampleRate: number; // 0 = device default
  /** "minimum" -> latencyHint 0, "interactive", "balanced", "playback". */
  latency: "minimum" | "interactive" | "balanced" | "playback";
  /** 1-based input channel, 0 = mix all. */
  inputChannel: number;
  /** Desktop only: "browser" = Chromium Web Audio, "native" = RtAudio in the main process. */
  backend: "browser" | "native";
  nativeApi: NativeApi;
  nativeInputId: number;
  nativeOutputId: number;
  /** Native buffer size in frames. */
  frames: number;
  /** WASAPI exclusive mode (lowest WASAPI latency, other apps lose the device). */
  exclusive: boolean;
}

export const DEFAULT_SETTINGS: StreamSettings = {
  inputDeviceId: "default",
  outputDeviceId: "default",
  sampleRate: 48000,
  latency: "minimum",
  inputChannel: 0,
  backend: "browser",
  nativeApi: "WASAPI",
  nativeInputId: -1,
  nativeOutputId: -1,
  frames: 128,
  exclusive: false,
};

export interface LatencyInfo {
  /** Processing quantum (128 frames). */
  blockMs: number;
  baseMs: number;
  outputMs: number;
  inputMs: number;
  chainMs: number;
  /** Estimated total mic -> speaker. */
  totalMs: number;
}

export interface Devices {
  inputs: MediaDeviceInfo[];
  outputs: MediaDeviceInfo[];
  canPickOutput: boolean;
}

type Listener = (s: EngineStatus) => void;

export class AudioEngine {
  ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private stream: MediaStream | null = null;
  private listeners = new Set<Listener>();
  private measureResolve: ((r: { ok: boolean; ms?: number }) => void) | null = null;
  private items: ChainItem[] = [];
  private extra: EngineCommand[] = [];
  settings = DEFAULT_SETTINGS;
  lastStatus: EngineStatus | null = null;
  private native: { frames: number; sampleRate: number; api: string; off: () => void } | null = null;

  get running(): boolean {
    return this.native !== null || this.ctx?.state === "running";
  }

  get backend(): "browser" | "native" {
    return this.native ? "native" : "browser";
  }

  /** Devices of the native backends (desktop only). */
  async listNative(): Promise<NativeDeviceList> {
    return desktop?.native ? desktop.native.list() : [];
  }

  async listDevices(): Promise<Devices> {
    const all = await navigator.mediaDevices.enumerateDevices();
    return {
      inputs: all.filter((d) => d.kind === "audioinput"),
      outputs: all.filter((d) => d.kind === "audiooutput"),
      canPickOutput: typeof (AudioContext.prototype as { setSinkId?: unknown }).setSinkId === "function",
    };
  }

  onStatus(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  send(cmd: EngineCommand): void {
    if (cmd.op === "sync") this.items = cmd.items;
    else if (cmd.op !== "param" && cmd.op !== "enable") {
      this.extra = [...this.extra.filter((c) => c.op !== cmd.op), cmd];
    }
    this.node?.port.postMessage(cmd);
    if (this.native) desktop?.native?.send(cmd);
  }

  async start(settings: StreamSettings): Promise<void> {
    await this.stop();
    this.settings = settings;
    if (settings.backend === "native" && desktop?.native) return this.startNative(settings);
    const hint: AudioContextLatencyCategory | number = settings.latency === "minimum" ? 0 : settings.latency;
    const ctx = new AudioContext({
      latencyHint: hint,
      ...(settings.sampleRate ? { sampleRate: settings.sampleRate } : {}),
    });
    this.ctx = ctx;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: settings.inputDeviceId && settings.inputDeviceId !== "default" ? { exact: settings.inputDeviceId } : undefined,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: { ideal: 2 },
          // Chrome honours this as a hint for the capture buffer
          latency: { ideal: 0 },
        } as MediaTrackConstraints,
      });
      this.stream = stream;
      await ctx.audioWorklet.addModule(workletUrl);
      const channels = stream.getAudioTracks()[0]?.getSettings().channelCount ?? 1;
      const node = new AudioWorkletNode(ctx, "lve-chain", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        channelCount: Math.max(1, channels),
        channelCountMode: "explicit",
        channelInterpretation: "discrete",
      });
      node.port.onmessage = (e) => this.onMessage(e.data);
      this.node = node;
      node.port.postMessage({ op: "sync", items: this.items } satisfies EngineCommand);
      node.port.postMessage({ op: "inputChannel", value: settings.inputChannel } satisfies EngineCommand);
      for (const c of this.extra) node.port.postMessage(c);
      this.source = ctx.createMediaStreamSource(stream);
      this.source.connect(node);
      node.connect(ctx.destination);
      const sink = settings.outputDeviceId;
      const setSinkId = (ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> }).setSinkId;
      if (sink && sink !== "default" && setSinkId) await setSinkId.call(ctx, sink);
      if (ctx.state !== "running") await ctx.resume();
    } catch (e) {
      await this.stop();
      throw e;
    }
  }

  private async startNative(settings: StreamSettings): Promise<void> {
    const nat = desktop!.native!;
    const devices = await nat.list();
    const api = devices.find((d) => d.api === settings.nativeApi);
    const pick = (id: number, kind: "inputs" | "outputs", def: "defaultIn" | "defaultOut") =>
      api?.devices.find((d) => d.id === id && d[kind] > 0) ?? api?.devices.find((d) => d[def] && d[kind] > 0) ??
      api?.devices.find((d) => d[kind] > 0);
    const din = pick(settings.nativeInputId, "inputs", "defaultIn");
    const dout = pick(settings.nativeOutputId, "outputs", "defaultOut");
    if (!din || !dout) throw new Error(`No ${settings.nativeApi} input/output device found`);
    const rate = settings.sampleRate || din.preferredSampleRate || 48000;
    nat.send({ op: "sync", items: this.items });
    for (const c of this.extra) nat.send(c);
    const res = await nat.start({
      api: settings.nativeApi, inputId: din.id, outputId: dout.id, sampleRate: rate,
      frames: settings.frames, exclusive: settings.exclusive, inputChannel: settings.inputChannel,
    });
    const off = nat.onStatus((st) => {
      this.lastStatus = st;
      this.listeners.forEach((l) => l(st));
    });
    this.native = { frames: res.frames, sampleRate: res.sampleRate, api: res.api, off };
  }

  async stop(): Promise<void> {
    if (this.native) {
      this.native.off();
      this.native = null;
      await desktop?.native?.stop();
    }
    this.node?.port.postMessage({ op: "dispose" });
    this.source?.disconnect();
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    const ctx = this.ctx;
    this.node = null;
    this.source = null;
    this.stream = null;
    this.ctx = null;
    if (ctx && ctx.state !== "closed") await ctx.close();
  }

  latency(): LatencyInfo | null {
    if (this.native) {
      // RtAudio does not report device latency here: one buffer in, one out, one queued write.
      const buf = (this.native.frames / this.native.sampleRate) * 1000;
      const chainMs = this.lastStatus?.chainLatencyMs ?? 0;
      return { blockMs: buf, baseMs: buf, outputMs: buf, inputMs: buf, chainMs, totalMs: 3 * buf + chainMs };
    }
    const ctx = this.ctx;
    if (!ctx) return null;
    const track = this.stream?.getAudioTracks()[0];
    const inputS = (track?.getSettings() as MediaTrackSettings & { latency?: number })?.latency ?? 0;
    const chainMs = this.lastStatus?.chainLatencyMs ?? 0;
    const baseMs = ctx.baseLatency * 1000;
    const outputMs = (ctx.outputLatency || 0) * 1000;
    const inputMs = inputS * 1000;
    return {
      blockMs: (128 / ctx.sampleRate) * 1000,
      baseMs,
      outputMs,
      inputMs,
      chainMs,
      totalMs: baseMs + outputMs + inputMs + chainMs,
    };
  }

  /** Audio underruns reported by Chrome's playback stats, when available. */
  underruns(): number | null {
    if (this.native) return (this.lastStatus as EngineStatus & { nativeLate?: number })?.nativeLate ?? 0;
    const stats = (this.ctx as unknown as { playbackStats?: { underrunEvents?: number } })?.playbackStats;
    return stats?.underrunEvents ?? null;
  }

  /**
   * Acoustic / cable loopback measurement: plays a click and times its return.
   * Needs the output audible by the input (speakers near the mic, or a loopback cable).
   */
  measureRoundTrip(): Promise<{ ok: boolean; ms?: number }> {
    if (this.native) return desktop!.native!.measure().catch(() => ({ ok: false }));
    if (!this.node) return Promise.resolve({ ok: false });
    return new Promise((resolve) => {
      this.measureResolve = resolve;
      this.node!.port.postMessage({ op: "measure" });
      setTimeout(() => {
        if (this.measureResolve === resolve) {
          this.measureResolve = null;
          resolve({ ok: false });
        }
      }, 3000);
    });
  }

  private onMessage(msg: { type: string; status?: EngineStatus; ok?: boolean; ms?: number }) {
    if (msg.type === "status" && msg.status) {
      this.lastStatus = msg.status;
      this.listeners.forEach((l) => l(msg.status!));
    } else if (msg.type === "measure") {
      this.measureResolve?.({ ok: !!msg.ok, ms: msg.ms });
      this.measureResolve = null;
    }
  }
}

export const engine = new AudioEngine();

// Diagnostics hook (latency test in the desktop app, console debugging).
(globalThis as unknown as { __lveEngine?: AudioEngine }).__lveEngine = engine;
