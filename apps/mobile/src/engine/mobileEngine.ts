/**
 * Mobile engine: mic (AudioRecorder) -> @lve/core LiveProcessor -> AudioBufferQueueSourceNode -> output.
 *
 * The chain runs on the JS thread, one recorder buffer at a time (bufferLength samples).
 * Round-trip latency is about 2 x bufferLength plus the OS buffers. A worklet version
 * (react-native-audio-worklets, audio thread) can replace this once the core runs inside
 * a worklet runtime; the LiveProcessor API stays the same.
 */
import { LiveProcessor, type ChainItem, type EngineCommand, type EngineStatus } from "@lve/core";
import { AudioContext, AudioManager, AudioRecorder, type AudioBufferQueueSourceNode } from "react-native-audio-api";

export interface MobileStatus extends EngineStatus {
  /** Output buffers that ran dry (audible gaps). */
  underruns: number;
  queueDepth: number;
  latencyMs: number;
  bufferLength: number;
}

const MAX_QUEUE = 4;

export class MobileEngine {
  private ctx: AudioContext | null = null;
  private recorder: AudioRecorder | null = null;
  private queue: AudioBufferQueueSourceNode | null = null;
  private lp: LiveProcessor | null = null;
  private depth = 0;
  private underruns = 0;
  private dropped = 0;
  private bufferLength = 256;
  private items: ChainItem[] = [];
  private pending: EngineCommand[] = [];

  get running(): boolean {
    return this.ctx !== null;
  }

  send(cmd: EngineCommand): void {
    if (cmd.op === "sync") this.items = cmd.items;
    else if (cmd.op !== "param" && cmd.op !== "enable") this.pending = [...this.pending.filter((c) => c.op !== cmd.op), cmd];
    this.lp?.handle(cmd);
  }

  async start(bufferLength: number): Promise<void> {
    await this.stop();
    const perm = await AudioManager.requestRecordingPermissions();
    if (perm !== "Granted") throw new Error("Microphone permission was not granted");
    AudioManager.setSystemOptions({
      ios: { category: "playAndRecord", mode: "measurement", options: ["defaultToSpeaker", "allowBluetoothA2DP"] },
    });
    await AudioManager.setAudioSessionActivity(true);
    const sampleRate = AudioManager.getDevicePreferredSampleRate() || 48000;
    const ctx = new AudioContext({ sampleRate, latencyHint: "interactive" });
    const lp = new LiveProcessor(sampleRate);
    lp.sync(this.items);
    this.pending.forEach((c) => lp.handle(c));
    const queue = ctx.createBufferQueueSource();
    queue.connect(ctx.destination);
    queue.onbufferended = () => {
      this.depth = Math.max(0, this.depth - 1);
      if (this.depth === 0) this.underruns++;
    };
    // One buffer of silence ahead absorbs the jitter between the mic callback and the output.
    queue.enqueueBuffer(ctx.createBuffer(1, bufferLength, sampleRate));
    this.depth = 1;
    queue.start();

    const recorder = new AudioRecorder();
    const out = new Float32Array(bufferLength * 4);
    const result = recorder.onAudioReady({ sampleRate, bufferLength, channelCount: 1 }, (e) => {
      const frames = e.numFrames;
      const input = e.buffer.getChannelData(0);
      const o = out.subarray(0, frames);
      lp.process([input], [o], frames);
      if (this.depth >= MAX_QUEUE) {
        this.dropped++; // output fell behind: drop to keep latency bounded
        return;
      }
      const buf = ctx.createBuffer(1, frames, sampleRate);
      buf.copyToChannel(o.slice(), 0);
      queue.enqueueBuffer(buf);
      this.depth++;
    });
    if (result.status === "error") throw new Error(result.message);
    const started = await recorder.start();
    if (started.status === "error") throw new Error(started.message);
    await ctx.resume();
    this.ctx = ctx;
    this.recorder = recorder;
    this.queue = queue;
    this.lp = lp;
    this.bufferLength = bufferLength;
    this.underruns = 0;
    this.dropped = 0;
  }

  async stop(): Promise<void> {
    const { recorder, queue, ctx } = this;
    this.recorder = null;
    this.queue = null;
    this.ctx = null;
    this.lp = null;
    try {
      await recorder?.stop();
      recorder?.clearOnAudioReady?.();
      queue?.stop();
      await ctx?.close();
      await AudioManager.setAudioSessionActivity(false);
    } catch {
      // already stopped
    }
  }

  status(): MobileStatus | null {
    if (!this.lp || !this.ctx) return null;
    const st = this.lp.status();
    const sr = st.sampleRate;
    const bufMs = (this.bufferLength / sr) * 1000;
    return {
      ...st,
      overruns: st.overruns + this.dropped,
      underruns: this.underruns,
      queueDepth: this.depth,
      bufferLength: this.bufferLength,
      latencyMs: bufMs * (1 + this.depth) + (this.ctx.baseLatency ?? 0) * 1000 + st.chainLatencyMs,
    };
  }
}

export const engine = new MobileEngine();
