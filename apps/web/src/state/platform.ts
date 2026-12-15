/** Small bridge to the Electron preload (window.lveDesktop); web fallbacks otherwise. */
interface DesktopBridge {
  isDesktop: true;
  platform: string;
  versions: Record<string, string>;
  openExternal(url: string): void;
  saveFile(name: string, data: Uint8Array): Promise<string | null>;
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
