import "@mantine/core/styles.layer.css";
import "@mantine/notifications/styles.layer.css";
import "@popuri/kit/web/fonts.css";
import "./styles/global.css";

import { AppShell, Group, MantineProvider, Tabs, Text, Title } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import { PopuriSplash, cssVariablesResolver, mantineTheme } from "@popuri/kit/web";
import { useEffect, useState } from "react";
import { HashRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import Credits from "./pages/Credits";
import ProcessFile from "./pages/ProcessFile";
import Studio from "./pages/Studio";
import { isDesktop } from "./state/platform";
import classes from "./styles/App.module.css";

function Shell() {
  const nav = useNavigate();
  const loc = useLocation();
  const tab = loc.pathname.startsWith("/file") ? "file" : loc.pathname.startsWith("/credits") ? "credits" : "studio";
  return (
    <AppShell header={{ height: 56 }} padding="md">
      <AppShell.Header className={classes.header}>
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap">
            <img src="./favicon.svg" alt="" width={28} height={28} />
            <Title order={3} className={classes.brand}>Live Voice Enhancer</Title>
            <Text size="xs" c="dimmed" visibleFrom="sm">by Popuri{isDesktop ? " · desktop" : ""}</Text>
          </Group>
          <Tabs value={tab} onChange={(v) => nav(v === "studio" ? "/" : `/${v}`)} variant="pills" radius={0}>
            <Tabs.List>
              <Tabs.Tab value="studio">Studio</Tabs.Tab>
              <Tabs.Tab value="file">Process file</Tabs.Tab>
              <Tabs.Tab value="credits">Credits</Tabs.Tab>
            </Tabs.List>
          </Tabs>
        </Group>
      </AppShell.Header>
      <AppShell.Main>
        <Routes>
          <Route path="/" element={<Studio />} />
          <Route path="/file" element={<ProcessFile />} />
          <Route path="/credits" element={<Credits />} />
          <Route path="*" element={<Studio />} />
        </Routes>
      </AppShell.Main>
    </AppShell>
  );
}

export default function App() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    document.fonts?.ready.then(() => setReady(true)) ?? setReady(true);
  }, []);
  return (
    <MantineProvider theme={mantineTheme} cssVariablesResolver={cssVariablesResolver} defaultColorScheme="dark" forceColorScheme="dark">
      <Notifications position="bottom-right" />
      <PopuriSplash appName="Live Voice Enhancer" appId="live-voice-enhancer" ready={ready} />
      <HashRouter>
        <Shell />
      </HashRouter>
    </MantineProvider>
  );
}
