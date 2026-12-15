import { BUILTIN_PRESETS, CATEGORIES, allModuleInfo, createModule, type ChainItem } from "@lve/core";
import { useEffect, useState } from "react";
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { Badge, Button, Meter } from "../components/Controls";
import { engine } from "../engine/mobileEngine";
import { useEngineStatus } from "../engine/useEngineStatus";
import { actions, useAppDispatch, useAppSelector } from "../state/store";
import { c, ui } from "../theme";

const INFO = allModuleInfo();
const BUFFERS = [128, 256, 512, 1024];

function titleOf(item: ChainItem): string {
  try { return createModule(item.type, item.enabled, item.params).title(); } catch { return item.type; }
}

export function StudioScreen({ onEdit }: { onEdit: (id: string) => void }) {
  const dispatch = useAppDispatch();
  const s = useAppSelector((st) => st.chain);
  const status = useEngineStatus();
  const [running, setRunning] = useState(engine.running);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [presets, setPresets] = useState(false);
  const [saveName, setSaveName] = useState<string | null>(null);

  // Keep the engine in step with the store.
  useEffect(() => engine.send({ op: "sync", items: s.items }), [s.items]);
  useEffect(() => engine.send({ op: "bypass", value: s.bypass }), [s.bypass]);
  useEffect(() => engine.send({ op: "monitor", value: s.monitor }), [s.monitor]);

  const toggle = async () => {
    setBusy(true);
    try {
      if (engine.running) await engine.stop();
      else await engine.start(s.bufferLength);
    } catch (e) {
      Alert.alert("Could not start audio", (e as Error).message);
    } finally {
      setRunning(engine.running);
      setBusy(false);
    }
  };

  const setBuffer = async (b: number) => {
    dispatch(actions.setBufferLength(b));
    if (engine.running) {
      await engine.start(b).catch((e) => Alert.alert("Could not restart audio", (e as Error).message));
      setRunning(engine.running);
    }
  };

  return (
    <ScrollView style={ui.screen} contentContainerStyle={styles.content}>
      <View style={ui.card}>
        <View style={ui.between}>
          <Text style={ui.h2}>Audio</Text>
          <Button title={running ? "Stop" : "Start"} variant={running ? "default" : "accent"} onPress={toggle} disabled={busy} />
        </View>
        <Text style={ui.dim}>Use headphones: the phone speaker next to the mic will howl.</Text>
        <Meter label="In" value={running ? status?.inputPeak ?? 0 : 0} />
        <Meter label="Out" value={running ? status?.outputPeak ?? 0 : 0} />
        <View style={ui.between}>
          <Text style={ui.body}>Bypass chain</Text>
          <Switch value={s.bypass} onValueChange={(v) => { dispatch(actions.setBypass(v)); }} trackColor={{ true: c.accent, false: c.border }} />
        </View>
        <View style={ui.between}>
          <Text style={ui.body}>Monitor (hear the result)</Text>
          <Switch value={s.monitor} onValueChange={(v) => { dispatch(actions.setMonitor(v)); }} trackColor={{ true: c.accent, false: c.border }} />
        </View>
        <Text style={ui.dim}>Buffer (smaller = lower latency, more risk of dropouts)</Text>
        <View style={styles.chips}>
          {BUFFERS.map((b) => (
            <Pressable key={b} onPress={() => setBuffer(b)} style={[styles.chip, b === s.bufferLength && styles.chipOn]} accessibilityRole="button">
              <Text style={[ui.dim, b === s.bufferLength && { color: c.textBright }]}>{b}</Text>
            </Pressable>
          ))}
        </View>
        <View style={styles.badges}>
          <Badge text={`Latency ${running && status ? `${status.latencyMs.toFixed(0)} ms` : "-"}`} tone={status && status.latencyMs > 40 ? "warn" : "default"} />
          <Badge text={`DSP ${running && status ? `${(status.cpuLoad * 100).toFixed(1)} %` : "-"}`} tone={status && status.cpuLoad > 0.6 ? "bad" : "default"} />
          <Badge text={`Dropouts ${running && status ? status.underruns + status.overruns : 0}`} tone={status && status.underruns + status.overruns > 0 ? "bad" : "default"} />
          {running && status ? <Badge text={`${status.sampleRate / 1000} kHz`} /> : null}
        </View>
        {status?.error ? <Text style={{ color: c.danger }}>{status.error}</Text> : null}
      </View>

      <View style={ui.card}>
        <View style={ui.between}>
          <View style={{ flex: 1 }}>
            <Text style={ui.dim}>Preset</Text>
            <Text style={ui.body} numberOfLines={1}>{s.presetName}</Text>
          </View>
          <Button title="Presets" variant="default" onPress={() => setPresets(true)} />
          <Button title="Save" variant="default" onPress={() => setSaveName(s.presetName)} />
        </View>
      </View>

      <View style={ui.card}>
        <View style={ui.between}>
          <Text style={ui.h2}>Chain</Text>
          <Button title="+ Add" onPress={() => setAdding(true)} />
        </View>
        <Text style={ui.dim}>Signal flows top to bottom. Tap a module to edit it.</Text>
        {s.items.length === 0 && <Text style={[ui.dim, { textAlign: "center", paddingVertical: 20 }]}>Empty chain: the voice passes through unchanged.</Text>}
        {s.items.map((item, idx) => {
          const st = status?.modules[item.id];
          return (
            <Pressable key={item.id} onPress={() => onEdit(item.id)} style={({ pressed }) => [styles.item, !item.enabled && { opacity: 0.5 }, pressed && { backgroundColor: c.hover }]} accessibilityRole="button" accessibilityLabel={`Edit ${titleOf(item)}`}>
              <View style={{ flex: 1 }}>
                <Text style={ui.body} numberOfLines={1}>{idx + 1}. {titleOf(item)}</Text>
                <View style={ui.row}>
                  <Text style={ui.dim}>{INFO.find((m) => m.type === item.type)?.category}</Text>
                  {st?.stats.grDb !== undefined && st.stats.grDb > 0.1 ? <Text style={[ui.mono, { color: c.accentText }]}>-{st.stats.grDb.toFixed(1)} dB</Text> : null}
                </View>
              </View>
              <Pressable hitSlop={8} onPress={() => dispatch(actions.move({ id: item.id, by: -1 }))} disabled={idx === 0} accessibilityLabel="Move up"><Text style={[styles.arrow, idx === 0 && { opacity: 0.3 }]}>▲</Text></Pressable>
              <Pressable hitSlop={8} onPress={() => dispatch(actions.move({ id: item.id, by: 1 }))} disabled={idx === s.items.length - 1} accessibilityLabel="Move down"><Text style={[styles.arrow, idx === s.items.length - 1 && { opacity: 0.3 }]}>▼</Text></Pressable>
              <Switch value={item.enabled} onValueChange={(v) => { dispatch(actions.setEnabled({ id: item.id, enabled: v })); }} trackColor={{ true: c.accent, false: c.border }} accessibilityLabel="Enabled" />
            </Pressable>
          );
        })}
      </View>

      <Modal visible={adding} transparent animationType="slide" onRequestClose={() => setAdding(false)}>
        <View style={styles.sheetWrap}>
          <ScrollView style={styles.sheet} contentContainerStyle={{ gap: 6, padding: 16 }}>
            <Text style={ui.h2}>Add a module</Text>
            {CATEGORIES.map((cat) => (
              <View key={cat} style={{ gap: 4 }}>
                <Text style={[ui.dim, { marginTop: 8 }]}>{cat}</Text>
                {INFO.filter((m) => m.category === cat).map((m) => (
                  <Pressable key={m.type} style={styles.item} onPress={() => { dispatch(actions.add(m.type)); setAdding(false); }} accessibilityRole="button">
                    <View style={{ flex: 1 }}>
                      <Text style={ui.body}>{m.displayName}</Text>
                      <Text style={ui.dim} numberOfLines={2}>{m.description}</Text>
                    </View>
                  </Pressable>
                ))}
              </View>
            ))}
            <Button title="Close" variant="default" onPress={() => setAdding(false)} />
          </ScrollView>
        </View>
      </Modal>

      <Modal visible={presets} transparent animationType="slide" onRequestClose={() => setPresets(false)}>
        <View style={styles.sheetWrap}>
          <ScrollView style={styles.sheet} contentContainerStyle={{ gap: 6, padding: 16 }}>
            <Text style={ui.h2}>Presets</Text>
            <Text style={ui.dim}>Built-in</Text>
            {Object.entries(BUILTIN_PRESETS).map(([k, p]) => (
              <Pressable key={k} style={styles.item} onPress={() => { dispatch(actions.loadPreset({ preset: p, name: p.name ?? k })); setPresets(false); }}>
                <Text style={ui.body}>{p.name ?? k}</Text>
              </Pressable>
            ))}
            {Object.keys(s.userPresets).length > 0 && <Text style={ui.dim}>My presets</Text>}
            {Object.entries(s.userPresets).map(([k, p]) => (
              <View key={k} style={styles.item}>
                <Pressable style={{ flex: 1 }} onPress={() => { dispatch(actions.loadPreset({ preset: p, name: k })); setPresets(false); }}>
                  <Text style={ui.body}>{k}</Text>
                </Pressable>
                <Pressable hitSlop={8} onPress={() => dispatch(actions.deleteUserPreset(k))} accessibilityLabel={`Delete ${k}`}>
                  <Text style={{ color: c.danger }}>Delete</Text>
                </Pressable>
              </View>
            ))}
            <Button title="Close" variant="default" onPress={() => setPresets(false)} />
          </ScrollView>
        </View>
      </Modal>

      <Modal visible={saveName !== null} transparent animationType="fade" onRequestClose={() => setSaveName(null)}>
        <View style={[styles.sheetWrap, { justifyContent: "center", padding: 24 }]}>
          <View style={[ui.card]}>
            <Text style={ui.h2}>Save preset</Text>
            <TextInput value={saveName ?? ""} onChangeText={setSaveName} style={styles.input} placeholder="Name" placeholderTextColor={c.textDisabled} autoFocus />
            <View style={[ui.row, { justifyContent: "flex-end" }]}>
              <Button title="Cancel" variant="default" onPress={() => setSaveName(null)} />
              <Button title="Save" disabled={!saveName?.trim()} onPress={() => { dispatch(actions.saveUserPreset(saveName!.trim())); setSaveName(null); }} />
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 12, gap: 12, paddingBottom: 40 },
  chips: { flexDirection: "row", gap: 6 },
  chip: { borderWidth: 1, borderColor: c.border, paddingHorizontal: 12, paddingVertical: 8 },
  chipOn: { borderColor: c.accent, backgroundColor: c.accentDim },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  item: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1, borderColor: c.border, backgroundColor: c.panel, padding: 10, minHeight: 52 },
  arrow: { color: c.textDim, fontSize: 16, paddingHorizontal: 4 },
  sheetWrap: { flex: 1, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "flex-end" },
  sheet: { maxHeight: "85%", backgroundColor: c.surface, borderTopWidth: 1, borderColor: c.border },
  input: { borderWidth: 1, borderColor: c.border, backgroundColor: c.input, color: c.text, padding: 10, fontSize: 16 },
});
