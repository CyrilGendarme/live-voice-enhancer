import { READOUT_HELP, analyzeSamples, formatAnalysis, moduleInfo } from "@lve/core";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Button, Help, ParamControl } from "../components/Controls";
import { useEngineStatus } from "../engine/useEngineStatus";
import { actions, useAppDispatch, useAppSelector } from "../state/store";
import { ui } from "../theme";

export function ModuleScreen({ id, onBack }: { id: string; onBack: () => void }) {
  const dispatch = useAppDispatch();
  const item = useAppSelector((s) => s.chain.items.find((i) => i.id === id));
  const status = useEngineStatus(6);
  if (!item) {
    return (
      <View style={[ui.screen, { padding: 16, gap: 12 }]}>
        <Text style={ui.body}>This module was removed.</Text>
        <Button title="Back" variant="default" onPress={onBack} />
      </View>
    );
  }
  const info = moduleInfo(item.type);
  const st = status?.modules[id];
  const readouts = st?.samples && status ? formatAnalysis(analyzeSamples(st.samples, status.sampleRate, st.peak, st.rms)) : st?.readouts;
  return (
    <ScrollView style={ui.screen} contentContainerStyle={styles.content}>
      <View style={ui.between}>
        <Button title="‹ Chain" variant="default" onPress={onBack} />
        <View style={ui.row}>
          <Button title="Reset" variant="default" onPress={() => dispatch(actions.resetParams(id))} />
          <Button title="Remove" variant="danger" onPress={() => { dispatch(actions.remove(id)); onBack(); }} />
        </View>
      </View>
      <View style={ui.card}>
        <Text style={ui.dim}>{info.category.toUpperCase()}</Text>
        <Text style={ui.h1}>{info.displayName}</Text>
        <Text style={ui.dim}>{info.description}</Text>
      </View>
      <View style={ui.card}>
        {info.params.map((spec) => (
          <ParamControl key={spec.name} spec={spec} value={item.params[spec.name]}
            onChange={(v) => dispatch(actions.setParam({ id, name: spec.name, value: v }))} />
        ))}
      </View>
      <View style={ui.card}>
        <Text style={ui.h2}>Live read-outs</Text>
        {!readouts || Object.keys(readouts).length === 0 ? (
          <Text style={ui.dim}>Start the audio to see live read-outs.</Text>
        ) : (
          Object.entries(readouts).map(([k, v]) => (
            <View key={k} style={styles.readout}>
              <Text style={[ui.dim, { flex: 1 }]}>{k}</Text>
              <Text style={ui.mono}>{v}</Text>
              <Help text={READOUT_HELP[k] ?? ""} />
            </View>
          ))
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 12, gap: 12, paddingBottom: 40 },
  readout: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
});
