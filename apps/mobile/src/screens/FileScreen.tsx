import { defaultOutputName, encodeWav, renderChannels } from "@lve/core";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { useRef, useState } from "react";
import { ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { decodeAudioData } from "react-native-audio-api";
import { Button } from "../components/Controls";
import { presetFromItems, useAppSelector } from "../state/store";
import { c, ui } from "../theme";

export function FileScreen() {
  const items = useAppSelector((s) => s.chain.items);
  const presetName = useAppSelector((s) => s.chain.presetName);
  const [picked, setPicked] = useState<{ uri: string; name: string } | null>(null);
  const [normalize, setNormalize] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  const pick = async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: "audio/*", copyToCacheDirectory: true });
    if (!r.canceled && r.assets[0]) {
      setPicked({ uri: r.assets[0].uri, name: r.assets[0].name });
      setResult(null);
      setError(null);
    }
  };

  const run = async () => {
    if (!picked) return;
    setError(null);
    setResult(null);
    setProgress(0);
    abort.current = new AbortController();
    try {
      const t0 = Date.now();
      const buf = await decodeAudioData(picked.uri.replace(/^file:\/\//, ""));
      const channels = Array.from({ length: buf.numberOfChannels }, (_, ch) => buf.getChannelData(ch).slice());
      const res = await renderChannels(presetFromItems(items), channels, buf.sampleRate,
        { tailS: 2, compensateLatency: true, normalizeDbfs: normalize ? -1 : null }, setProgress, abort.current.signal);
      const out = new File(Paths.cache, defaultOutputName(picked.name));
      if (out.exists) out.delete();
      out.create();
      out.write(encodeWav(res.channels, res.sampleRate, 24));
      const secs = (Date.now() - t0) / 1000;
      setResult(`${res.durationS.toFixed(1)} s, ${res.channels.length} ch, peak ${res.peakDbfs.toFixed(1)} dBFS, done in ${secs.toFixed(1)} s (${(res.durationS / secs).toFixed(0)}x real time)${res.clipped ? ". Clipped: add a limiter or normalize." : ""}`);
      setProgress(null);
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(out.uri, { mimeType: "audio/wav", dialogTitle: "Save or share the processed file" });
    } catch (e) {
      setProgress(null);
      if ((e as Error).name !== "RenderCancelled") setError((e as Error).message);
    }
  };

  return (
    <ScrollView style={ui.screen} contentContainerStyle={styles.content}>
      <Text style={ui.h1}>Process a file</Text>
      <Text style={ui.dim}>Runs the current chain ({presetName}, {items.filter((i) => i.enabled).length} active modules) on an audio file and saves a 24-bit WAV. Everything happens on the phone.</Text>
      <View style={ui.card}>
        <Text style={ui.body}>{picked ? picked.name : "No file chosen"}</Text>
        <Button title={picked ? "Choose another file" : "Choose an audio file"} variant="default" onPress={pick} />
        <View style={ui.between}>
          <Text style={ui.body}>Normalize peak to -1 dBFS</Text>
          <Switch value={normalize} onValueChange={setNormalize} trackColor={{ true: c.accent, false: c.border }} />
        </View>
      </View>
      {progress === null ? (
        <Button title="Process and share" disabled={!picked} onPress={run} />
      ) : (
        <View style={{ gap: 8 }}>
          <View style={styles.track}><View style={[styles.fill, { width: `${progress * 100}%` }]} /></View>
          <Button title="Cancel" variant="default" onPress={() => abort.current?.abort()} />
        </View>
      )}
      {result && <Text style={[ui.body, { color: c.success }]}>{result}</Text>}
      {error && <Text style={[ui.body, { color: c.danger }]}>{error}</Text>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 12, gap: 12, paddingBottom: 40 },
  track: { height: 8, backgroundColor: c.bg, borderWidth: 1, borderColor: c.border },
  fill: { height: "100%", backgroundColor: c.accent },
});
