import { nativeTheme } from "@popuri/kit/native";
import { StyleSheet } from "react-native";

export const t = nativeTheme;
export const c = nativeTheme.colors;

export const ui = StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.bg },
  card: { backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, padding: 14, gap: 10 },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  between: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  h1: { ...nativeTheme.text.title },
  h2: { ...nativeTheme.text.heading },
  body: { ...nativeTheme.text.body },
  dim: { ...nativeTheme.text.dim },
  mono: { fontFamily: "monospace", fontSize: 12, color: c.text },
});
