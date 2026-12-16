import { nativeFontAssets, PopuriSplash } from "@popuri/kit/native";
import { useFonts } from "expo-font";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { BackHandler, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { Provider } from "react-redux";
import { CreditsScreen } from "./src/screens/CreditsScreen";
import { FileScreen } from "./src/screens/FileScreen";
import { ModuleScreen } from "./src/screens/ModuleScreen";
import { StudioScreen } from "./src/screens/StudioScreen";
import { hydrateStore, store } from "./src/state/store";
import { c, t } from "./src/theme";

SplashScreen.preventAutoHideAsync().catch(() => {});

type Tab = "studio" | "file" | "credits";
const TABS: { key: Tab; label: string }[] = [
  { key: "studio", label: "Studio" },
  { key: "file", label: "File" },
  { key: "credits", label: "Credits" },
];

function Main() {
  const [tab, setTab] = useState<Tab>("studio");
  const [editing, setEditing] = useState<string | null>(null);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (editing) { setEditing(null); return true; }
      if (tab !== "studio") { setTab("studio"); return true; }
      return false;
    });
    return () => sub.remove();
  }, [editing, tab]);

  return (
    <SafeAreaView style={styles.root} edges={["top", "bottom"]}>
      <View style={styles.header}>
        <Text style={styles.brand}>Live Voice Enhancer</Text>
        <Text style={styles.by}>by Popuri</Text>
      </View>
      <View style={{ flex: 1 }}>
        {editing ? (
          <ModuleScreen id={editing} onBack={() => setEditing(null)} />
        ) : tab === "studio" ? (
          <StudioScreen onEdit={setEditing} />
        ) : tab === "file" ? (
          <FileScreen />
        ) : (
          <CreditsScreen />
        )}
      </View>
      <View style={styles.tabs} accessibilityRole="tablist">
        {TABS.map((tb) => {
          const on = tb.key === tab && !editing;
          return (
            <Pressable key={tb.key} style={[styles.tab, on && styles.tabOn]} onPress={() => { setEditing(null); setTab(tb.key); }}
              accessibilityRole="tab" accessibilityState={{ selected: on }}>
              <Text style={[styles.tabText, on && { color: c.textBright }]}>{tb.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

export default function App() {
  const [fontsLoaded] = useFonts(nativeFontAssets);
  const [storeReady, setStoreReady] = useState(false);
  useEffect(() => {
    hydrateStore().finally(() => setStoreReady(true));
    SplashScreen.hideAsync().catch(() => {}); // PopuriSplash takes over from the native splash
  }, []);
  return (
    <Provider store={store}>
      <SafeAreaProvider>
        <StatusBar style="light" />
        <View style={{ flex: 1, backgroundColor: c.bg }}>
          {fontsLoaded && storeReady && <Main />}
          <PopuriSplash appName="Live Voice Enhancer" appId="live-voice-enhancer" ready={fontsLoaded && storeReady} />
        </View>
      </SafeAreaProvider>
    </Provider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.bg },
  header: { flexDirection: "row", alignItems: "baseline", gap: 8, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: c.panel, borderBottomWidth: 1, borderBottomColor: c.border },
  brand: { fontFamily: t.fonts.display, fontSize: 22, letterSpacing: 2, color: c.textBright, textTransform: "uppercase" },
  by: { fontFamily: t.fonts.text, fontSize: 11, color: c.textDim, letterSpacing: 1.5, textTransform: "uppercase" },
  tabs: { flexDirection: "row", borderTopWidth: 1, borderTopColor: c.border, backgroundColor: c.panel },
  tab: { flex: 1, alignItems: "center", paddingVertical: 12, minHeight: 48 },
  tabOn: { borderTopWidth: 2, borderTopColor: c.accent },
  tabText: { fontFamily: t.fonts.display, fontSize: 16, letterSpacing: 1.5, color: c.textDim, textTransform: "uppercase" },
});
