import { formatParam, fromNormalized, toNormalized, type ParamSpec, type ParamValue } from "@lve/core";
import Slider from "@react-native-community/slider";
import { useState } from "react";
import { Pressable, StyleSheet, Switch, Text, View, type PressableProps } from "react-native";
import { c, t, ui } from "../theme";

export function Button({ title, variant = "accent", style, ...rest }: PressableProps & { title: string; variant?: "accent" | "default" | "danger" }) {
  return (
    <Pressable
      accessibilityRole="button"
      {...rest}
      style={({ pressed }) => [
        styles.btn,
        variant === "accent" && { backgroundColor: pressed ? c.accentHover : c.accent, borderColor: c.accent },
        variant === "danger" && { borderColor: c.danger },
        rest.disabled && { opacity: 0.4 },
        pressed && variant !== "accent" && { backgroundColor: c.hover },
        typeof style === "object" ? style : null,
      ]}
    >
      <Text style={[styles.btnText, variant === "danger" && { color: c.danger }]}>{title}</Text>
    </Pressable>
  );
}

export function Help({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  return (
    <>
      <Pressable onPress={() => setOpen(!open)} hitSlop={10} accessibilityLabel="Help" accessibilityRole="button">
        <Text style={styles.help}>?</Text>
      </Pressable>
      {open && <Text style={[ui.dim, styles.helpText]}>{text}</Text>}
    </>
  );
}

export function ParamControl({ spec, value, onChange }: { spec: ParamSpec; value: ParamValue; onChange: (v: ParamValue) => void }) {
  const [helpOpen, setHelpOpen] = useState(false);
  const header = (
    <View style={ui.between}>
      <Pressable style={ui.row} onPress={() => setHelpOpen(!helpOpen)} disabled={!spec.help} accessibilityRole="button">
        <Text style={ui.body}>{spec.label}</Text>
        {spec.help ? <Text style={styles.help}>?</Text> : null}
      </Pressable>
      {spec.kind === "bool" ? (
        <Switch value={Boolean(value)} onValueChange={onChange} trackColor={{ true: c.accent, false: c.border }} thumbColor={c.textBright} accessibilityLabel={spec.label} />
      ) : spec.kind === "float" ? (
        <Text style={[ui.mono, { color: c.accentText }]}>{formatParam(spec, value)}</Text>
      ) : null}
    </View>
  );
  return (
    <View style={styles.param}>
      {header}
      {helpOpen && <Text style={ui.dim}>{spec.help}</Text>}
      {spec.kind === "float" && (
        <Slider
          style={{ height: 36 }}
          minimumValue={0}
          maximumValue={1}
          value={toNormalized(spec, Number(value))}
          onValueChange={(u) => {
            const step = Math.pow(10, -spec.decimals);
            onChange(Math.round(fromNormalized(spec, u) / step) * step);
          }}
          minimumTrackTintColor={c.accent}
          maximumTrackTintColor={c.border}
          thumbTintColor={c.textBright}
          accessibilityLabel={spec.label}
        />
      )}
      {spec.kind === "choice" && (
        <View style={styles.chips}>
          {spec.choices.map((ch) => (
            <Pressable key={ch} onPress={() => onChange(ch)} style={[styles.chip, ch === value && styles.chipOn]} accessibilityRole="button" accessibilityState={{ selected: ch === value }}>
              <Text style={[ui.dim, ch === value && { color: c.textBright }]}>{ch}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

const toDb = (v: number) => (v > 0 ? 20 * Math.log10(v) : -120);

export function Meter({ label, value }: { label: string; value: number }) {
  const db = toDb(value);
  const pct = Math.max(0, Math.min(1, (db + 60) / 60));
  const color = db > -3 ? c.danger : db > -12 ? c.warning : c.success;
  return (
    <View style={ui.row} accessibilityLabel={`${label} level ${db.toFixed(0)} dB`}>
      <Text style={[ui.dim, { width: 30 }]}>{label}</Text>
      <View style={styles.track}><View style={[styles.fill, { width: `${pct * 100}%`, backgroundColor: color }]} /></View>
      <Text style={[ui.mono, { width: 48, textAlign: "right" }]}>{db <= -119 ? "-inf" : db.toFixed(1)}</Text>
    </View>
  );
}

export function Badge({ text, tone = "default" }: { text: string; tone?: "default" | "warn" | "bad" | "good" }) {
  const color = tone === "bad" ? c.danger : tone === "warn" ? c.warning : tone === "good" ? c.success : c.textDim;
  return <Text style={[styles.badge, { borderColor: color, color }]}>{text}</Text>;
}

const styles = StyleSheet.create({
  btn: { borderWidth: 1, borderColor: c.border, paddingVertical: 10, paddingHorizontal: 14, alignItems: "center", minHeight: 44, justifyContent: "center" },
  btnText: { fontFamily: t.fonts.display, fontSize: 16, letterSpacing: 1.6, color: c.textBright, textTransform: "uppercase" },
  help: { color: c.textDim, borderWidth: 1, borderColor: c.border, width: 18, height: 18, textAlign: "center", fontSize: 11, lineHeight: 16 },
  helpText: { marginTop: 4 },
  param: { gap: 4, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: c.separator },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { borderWidth: 1, borderColor: c.border, paddingHorizontal: 10, paddingVertical: 6, minHeight: 32 },
  chipOn: { borderColor: c.accent, backgroundColor: c.accentDim },
  track: { flex: 1, height: 10, backgroundColor: c.bg, borderWidth: 1, borderColor: c.border, overflow: "hidden" },
  fill: { height: "100%" },
  badge: { borderWidth: 1, paddingHorizontal: 8, paddingVertical: 2, fontSize: 12, fontFamily: t.fonts.text },
});
