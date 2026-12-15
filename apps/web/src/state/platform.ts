import type { EngineCommand, EngineStatus } from "@lve/core";

export type NativeApi = "ASIO" | "WASAPI" | "DS";
export interface NativeDevice {
  id: number;
  name: string;
  inputs: number;
  outputs: number;
  defaultIn: boolean;
  defaultOut: boolean;
  sampleRates: number[];
  preferredSampleRate: number;
}
export type NativeDeviceList = { api: NativeApi; devices: NativeDevice[]; error?: string }[];
export interface NativeAudio {
  list(): Promise<NativeDeviceList>;
  start(o: { api: NativeApi; inputId: number; outputId: number; sampleRate: number; frames: number; exclusive: boolean; inputChannel: number }):
    Promise<{ api: string; frames: number; sampleRate: number }>;
  stop(): Promise<void>;
  measure(): Promise<{ ok: boolean; ms?: number }>;
  send(cmd: EngineCommand): void;
  onStatus(fn: (s: EngineStatus) => void): () => void;
}

/** Small bridge to the Electron preload (window.lveDesktop); web fallbacks otherwise. */
interface DesktopBridge {
  isDesktop: true;
  platform: string;
  versions: Record<string, string>;
  openExternal(url: string): void;
  saveFile(name: string, data: Uint8Array): Promise<string | null>;
  native?: NativeAudio;
}

declare global {
  interface Window {
    lveDesktop?: DesktopBridge;
  }
}

export const desktop = typeof window !== "undefined" ? window.lveDesktop : undefined;
export const isDesktop = !!desktop;

export function openLink(url: string): void {
  if (desktop) desktop.openExternal(url);
  else window.open(url, "_blank", "noopener");
}

/** Save bytes: native dialog on desktop, browser download on the web. Returns where, or null if cancelled. */
export async function saveBytes(name: string, data: Uint8Array, mime: string): Promise<string | null> {
  if (desktop) return desktop.saveFile(name, data);
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return name;
}
