/** Redux store: chain (as the UI knows it), selection, presets. Persisted to AsyncStorage. */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { BUILTIN_PRESETS, MODULE_TYPES, type ChainItem, type ParamValue, type PresetData } from "@lve/core";
import { configureStore, createSlice, type PayloadAction } from "@reduxjs/toolkit";
import { type TypedUseSelectorHook, useDispatch, useSelector } from "react-redux";

const KEY = "lve.state.v1";
let counter = 0;
const newId = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;

export function itemsFromPreset(p: PresetData): ChainItem[] {
  return (p.modules ?? [])
    .filter((m) => MODULE_TYPES[m.type])
    .map((m) => {
      const params: Record<string, ParamValue> = Object.fromEntries(MODULE_TYPES[m.type].PARAMS.map((s) => [s.name, s.default]));
      Object.assign(params, m.params ?? {});
      return { id: newId(), type: m.type, enabled: m.enabled ?? true, params };
    });
}

export const presetFromItems = (items: ChainItem[], name?: string): PresetData => ({
  version: 1,
  ...(name ? { name } : {}),
  modules: items.map(({ type, enabled, params }) => ({ type, enabled, params })),
});

export interface ChainState {
  items: ChainItem[];
  selectedId: string | null;
  bypass: boolean;
  monitor: boolean;
  presetName: string;
  userPresets: Record<string, PresetData>;
  /** Samples per processing buffer: smaller = lower latency, more risk of dropouts. */
  bufferLength: number;
  hydrated: boolean;
}

const initialState: ChainState = {
  items: itemsFromPreset(BUILTIN_PRESETS.clean_voice),
  selectedId: null,
  bypass: false,
  monitor: true,
  presetName: "Clean voice",
  userPresets: {},
  bufferLength: 256,
  hydrated: false,
};

const slice = createSlice({
  name: "chain",
  initialState,
  reducers: {
    hydrate(s, a: PayloadAction<Partial<ChainState> & { chain?: PresetData }>) {
      const { chain, ...rest } = a.payload;
      Object.assign(s, rest);
      if (chain) s.items = itemsFromPreset(chain);
      s.hydrated = true;
      s.selectedId = null;
    },
    select(s, a: PayloadAction<string | null>) {
      s.selectedId = a.payload;
    },
    add(s, a: PayloadAction<string>) {
      const [item] = itemsFromPreset({ modules: [{ type: a.payload }] });
      s.items.push(item);
      s.selectedId = item.id;
    },
    remove(s, a: PayloadAction<string>) {
      s.items = s.items.filter((i) => i.id !== a.payload);
      if (s.selectedId === a.payload) s.selectedId = null;
    },
    move(s, a: PayloadAction<{ id: string; by: number }>) {
      const i = s.items.findIndex((x) => x.id === a.payload.id);
      const j = i + a.payload.by;
      if (i < 0 || j < 0 || j >= s.items.length) return;
      const [it] = s.items.splice(i, 1);
      s.items.splice(j, 0, it);
    },
    setEnabled(s, a: PayloadAction<{ id: string; enabled: boolean }>) {
      const it = s.items.find((x) => x.id === a.payload.id);
      if (it) it.enabled = a.payload.enabled;
    },
    setParam(s, a: PayloadAction<{ id: string; name: string; value: ParamValue }>) {
      const it = s.items.find((x) => x.id === a.payload.id);
      if (it) it.params[a.payload.name] = a.payload.value;
    },
    resetParams(s, a: PayloadAction<string>) {
      const it = s.items.find((x) => x.id === a.payload);
      if (it) it.params = Object.fromEntries(MODULE_TYPES[it.type].PARAMS.map((p) => [p.name, p.default]));
    },
    loadPreset(s, a: PayloadAction<{ preset: PresetData; name: string }>) {
      s.items = itemsFromPreset(a.payload.preset);
      s.presetName = a.payload.name;
      s.selectedId = null;
    },
    saveUserPreset(s, a: PayloadAction<string>) {
      s.userPresets[a.payload] = presetFromItems(s.items, a.payload);
      s.presetName = a.payload;
    },
    deleteUserPreset(s, a: PayloadAction<string>) {
      delete s.userPresets[a.payload];
    },
    setBypass(s, a: PayloadAction<boolean>) {
      s.bypass = a.payload;
    },
    setMonitor(s, a: PayloadAction<boolean>) {
      s.monitor = a.payload;
    },
    setBufferLength(s, a: PayloadAction<number>) {
      s.bufferLength = a.payload;
    },
  },
});

export const actions = slice.actions;
export const store = configureStore({ reducer: { chain: slice.reducer } });
export type RootState = ReturnType<typeof store.getState>;
export const useAppDispatch: () => typeof store.dispatch = useDispatch;
export const useAppSelector: TypedUseSelectorHook<RootState> = useSelector;

export async function hydrateStore(): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    store.dispatch(actions.hydrate(raw ? JSON.parse(raw) : {}));
  } catch {
    store.dispatch(actions.hydrate({}));
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  store.subscribe(() => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      const s = store.getState().chain;
      AsyncStorage.setItem(KEY, JSON.stringify({
        chain: presetFromItems(s.items), bypass: s.bypass, monitor: s.monitor, presetName: s.presetName,
        userPresets: s.userPresets, bufferLength: s.bufferLength,
      }));
    }, 300);
  });
}
