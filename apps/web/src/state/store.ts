/**
 * App state: the chain as the UI knows it (ids, params), the selection, user presets
 * and stream settings. Persisted to localStorage so the last chain comes back on start.
 */
import {
  BUILTIN_PRESETS, MODULE_TYPES, type ChainItem, type ParamValue, type PresetData,
} from "@lve/core";
import { useSyncExternalStore } from "react";
import { DEFAULT_SETTINGS, engine, type StreamSettings } from "../engine/audioEngine";

export interface AppState {
  items: ChainItem[];
  selectedId: string | null;
  bypass: boolean;
  monitor: boolean;
  outputGainDb: number;
  userPresets: Record<string, PresetData>;
  presetName: string;
  settings: StreamSettings;
}

const KEY = "lve.state.v1";
const newId = () => Math.random().toString(36).slice(2, 10);

export function itemsFromPreset(p: PresetData): ChainItem[] {
  return (p.modules ?? [])
    .filter((m) => MODULE_TYPES[m.type])
    .map((m) => {
      const cls = MODULE_TYPES[m.type];
      const params: Record<string, ParamValue> = Object.fromEntries(cls.PARAMS.map((s) => [s.name, s.default]));
      Object.assign(params, m.params ?? {});
      return { id: newId(), type: m.type, enabled: m.enabled ?? true, params };
    });
}

export const presetFromItems = (items: ChainItem[], name?: string): PresetData => ({
  version: 1,
  ...(name ? { name } : {}),
  modules: items.map(({ type, enabled, params }) => ({ type, enabled, params })),
});

function load(): AppState {
  const fallback: AppState = {
    items: itemsFromPreset(BUILTIN_PRESETS.clean_voice),
    selectedId: null,
    bypass: false,
    monitor: true,
    outputGainDb: 0,
    userPresets: {},
    presetName: "Clean voice",
    settings: DEFAULT_SETTINGS,
  };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fallback;
    const saved = JSON.parse(raw);
    return {
      ...fallback,
      ...saved,
      items: itemsFromPreset({ modules: saved.chain?.modules ?? [] }),
      settings: { ...DEFAULT_SETTINGS, ...saved.settings },
      selectedId: null,
    };
  } catch {
    return fallback;
  }
}

let state = load();
const listeners = new Set<() => void>();

function persist() {
  const { items, bypass, monitor, outputGainDb, userPresets, presetName, settings } = state;
  localStorage.setItem(KEY, JSON.stringify({
    chain: presetFromItems(items), bypass, monitor, outputGainDb, userPresets, presetName, settings,
  }));
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;
function set(patch: Partial<AppState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(persist, 250);
}

const syncEngine = () => engine.send({ op: "sync", items: state.items });

export const store = {
  get: () => state,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  /** Push everything to the engine (on start). */
  pushAll() {
    syncEngine();
    engine.send({ op: "bypass", value: state.bypass });
    engine.send({ op: "monitor", value: state.monitor });
    engine.send({ op: "outputGain", value: Math.pow(10, state.outputGainDb / 20) });
  },
  select(id: string | null) {
    set({ selectedId: id });
  },
  add(type: string, index = state.items.length) {
    const [item] = itemsFromPreset({ modules: [{ type }] });
    const items = [...state.items];
    items.splice(index, 0, item);
    set({ items, selectedId: item.id });
    syncEngine();
  },
  remove(id: string) {
    const items = state.items.filter((i) => i.id !== id);
    set({ items, selectedId: state.selectedId === id ? null : state.selectedId });
    syncEngine();
  },
  duplicate(id: string) {
    const idx = state.items.findIndex((i) => i.id === id);
    if (idx < 0) return;
    const copy = { ...state.items[idx], id: newId(), params: { ...state.items[idx].params } };
    const items = [...state.items];
    items.splice(idx + 1, 0, copy);
    set({ items, selectedId: copy.id });
    syncEngine();
  },
  move(id: string, to: number) {
    const item = state.items.find((i) => i.id === id);
    if (!item) return;
    const items = state.items.filter((i) => i.id !== id);
    items.splice(Math.max(0, Math.min(to, items.length)), 0, item);
    set({ items });
    syncEngine();
  },
  setEnabled(id: string, enabled: boolean) {
    set({ items: state.items.map((i) => (i.id === id ? { ...i, enabled } : i)) });
    engine.send({ op: "enable", id, enabled });
  },
  setParam(id: string, name: string, value: ParamValue) {
    set({ items: state.items.map((i) => (i.id === id ? { ...i, params: { ...i.params, [name]: value } } : i)) });
    engine.send({ op: "param", id, name, value });
  },
  resetParams(id: string) {
    const item = state.items.find((i) => i.id === id);
    if (!item) return;
    const params = Object.fromEntries(MODULE_TYPES[item.type].PARAMS.map((s) => [s.name, s.default]));
    set({ items: state.items.map((i) => (i.id === id ? { ...i, params } : i)) });
    syncEngine();
  },
  loadPreset(p: PresetData, name: string) {
    set({ items: itemsFromPreset(p), selectedId: null, presetName: name });
    syncEngine();
  },
  saveUserPreset(name: string) {
    set({ userPresets: { ...state.userPresets, [name]: presetFromItems(state.items, name) }, presetName: name });
  },
  deleteUserPreset(name: string) {
    const userPresets = { ...state.userPresets };
    delete userPresets[name];
    set({ userPresets });
  },
  clear() {
    set({ items: [], selectedId: null, presetName: "Empty" });
    syncEngine();
  },
  setBypass(value: boolean) {
    set({ bypass: value });
    engine.send({ op: "bypass", value });
  },
  setMonitor(value: boolean) {
    set({ monitor: value });
    engine.send({ op: "monitor", value });
  },
  setOutputGain(db: number) {
    set({ outputGainDb: db });
    engine.send({ op: "outputGain", value: Math.pow(10, db / 20) });
  },
  setSettings(patch: Partial<StreamSettings>) {
    set({ settings: { ...state.settings, ...patch } });
    if (patch.inputChannel !== undefined) engine.send({ op: "inputChannel", value: patch.inputChannel });
  },
};

store.pushAll(); // queue the restored chain for when the engine starts

export function useAppState<T>(select: (s: AppState) => T): T {
  return useSyncExternalStore(store.subscribe, () => select(state));
}
