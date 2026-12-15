import { Badge, Button, Group, Paper, Select, SimpleGrid, Slider, Stack, Switch, Text, Title, Tooltip } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useCallback, useEffect, useState } from "react";
import { TbMicrophone, TbPlayerStop, TbRuler } from "react-icons/tb";
import { engine, type Devices } from "../engine/audioEngine";
import { desktop, type NativeApi, type NativeDeviceList } from "../state/platform";
import { useEngineStatus } from "../engine/useStatus";
import { store, useAppState } from "../state/store";
import classes from "../styles/App.module.css";
import { Meter } from "./Meter";
import { HelpIcon } from "./ParamControl";

const RATES = ["0", "44100", "48000", "96000"];
const FRAMES = ["32", "64", "128", "256", "512"];
const API_LABEL: Record<NativeApi, string> = { ASIO: "ASIO", WASAPI: "WASAPI", DS: "DirectSound" };

export function IOPanel() {
  const settings = useAppState((s) => s.settings);
  const bypass = useAppState((s) => s.bypass);
  const monitor = useAppState((s) => s.monitor);
  const outputGainDb = useAppState((s) => s.outputGainDb);
  const status = useEngineStatus(20);
  const [devices, setDevices] = useState<Devices | null>(null);
  const [running, setRunning] = useState(engine.running);
  const [busy, setBusy] = useState(false);
  const [roundTrip, setRoundTrip] = useState<number | null>(null);
  const [nativeDevs, setNativeDevs] = useState<NativeDeviceList>([]);
  const canNative = !!desktop?.native;
  const isNative = canNative && settings.backend === "native";

  useEffect(() => {
    if (canNative) engine.listNative().then(setNativeDevs).catch(() => setNativeDevs([]));
  }, [canNative]);

  const refreshDevices = useCallback(async () => {
    try {
      setDevices(await engine.listDevices());
    } catch {
      setDevices({ inputs: [], outputs: [], canPickOutput: false });
    }
  }, []);

  useEffect(() => {
    refreshDevices();
    navigator.mediaDevices?.addEventListener?.("devicechange", refreshDevices);
    return () => navigator.mediaDevices?.removeEventListener?.("devicechange", refreshDevices);
  }, [refreshDevices]);

  const start = async () => {
    setBusy(true);
    try {
      store.pushAll();
      await engine.start(store.get().settings);
      setRunning(true);
      refreshDevices(); // labels become visible once the mic permission is granted
    } catch (e) {
      notifications.show({ color: "red", title: "Could not start audio", message: (e as Error).message });
      setRunning(false);
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    await engine.stop();
    setRunning(false);
  };

  const restartIfRunning = async () => {
    if (engine.running) await start();
  };

  const measure = async () => {
    const r = await engine.measureRoundTrip();
    if (r.ok && r.ms !== undefined) {
      setRoundTrip(r.ms);
    } else {
      notifications.show({
        color: "yellow",
        title: "No click heard back",
        message: "Put the output where the mic hears it (speakers, or a loopback cable from output to input) and try again.",
      });
    }
  };

  const lat = running ? engine.latency() : null;
  const underruns = running ? engine.underruns() : null;
  const devOptions = (list: MediaDeviceInfo[] | undefined, kind: string) => [
    { value: "default", label: "System default" },
    ...(list ?? []).filter((d) => d.deviceId && d.deviceId !== "default")
      .map((d, i) => ({ value: d.deviceId, label: d.label || `${kind} ${i + 1}` })),
  ];

  return (
    <Paper className={classes.panel} p="sm">
      <Group justify="space-between" mb="xs" wrap="nowrap">
        <Title order={4}>Audio</Title>
        {running ? (
          <Button color="gray" variant="default" size="xs" leftSection={<TbPlayerStop size={16} />} onClick={stop}>Stop</Button>
        ) : (
          <Button size="xs" leftSection={<TbMicrophone size={16} />} onClick={start} loading={busy}>Start</Button>
        )}
      </Group>
      {canNative && (
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" mb="xs">
          <Select size="xs" label={<>Audio engine <HelpIcon text="Browser: Chromium's Web Audio (simple, but ~90 ms on most Windows machines). Native: RtAudio in a background thread with the same effects, using ASIO, WASAPI or DirectSound. ASIO or WASAPI exclusive gives the lowest latency." /></>}
            value={settings.backend} allowDeselect={false}
            data={[{ value: "native", label: "Native (low latency)" }, { value: "browser", label: "Browser (Web Audio)" }]}
            onChange={(v) => { store.setSettings({ backend: (v ?? "browser") as "browser" | "native" }); restartIfRunning(); }} />
          {isNative && (
            <Select size="xs" label="Driver" value={settings.nativeApi} allowDeselect={false}
              data={nativeDevs.filter((a) => a.devices.length).map((a) => ({ value: a.api, label: API_LABEL[a.api] }))}
              onChange={(v) => { store.setSettings({ nativeApi: (v ?? "WASAPI") as NativeApi, nativeInputId: -1, nativeOutputId: -1 }); restartIfRunning(); }} />
          )}
        </SimpleGrid>
      )}
      {isNative ? (
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
          {(() => {
            const devs = nativeDevs.find((a) => a.api === settings.nativeApi)?.devices ?? [];
            const opts = (kind: "inputs" | "outputs") => [
              { value: "-1", label: "System default" },
              ...devs.filter((d) => d[kind] > 0).map((d) => ({ value: String(d.id), label: d.name })),
            ];
            return (
              <>
                <Select size="xs" label="Input" data={opts("inputs")} value={String(settings.nativeInputId)} allowDeselect={false}
                  onChange={(v) => { store.setSettings({ nativeInputId: Number(v) }); restartIfRunning(); }} />
                <Select size="xs" label="Output" data={opts("outputs")} value={String(settings.nativeOutputId)} allowDeselect={false}
                  onChange={(v) => { store.setSettings({ nativeOutputId: Number(v) }); restartIfRunning(); }} />
              </>
            );
          })()}
          <Select size="xs" label="Input channel" value={String(settings.inputChannel)} allowDeselect={false}
            data={[{ value: "0", label: "Mix all to mono" }, { value: "1", label: "Channel 1" }, { value: "2", label: "Channel 2" }]}
            onChange={(v) => store.setSettings({ inputChannel: Number(v) })} />
          <Group grow gap="xs">
            <Select size="xs" label="Sample rate" value={String(settings.sampleRate)} allowDeselect={false}
              data={RATES.map((r) => ({ value: r, label: r === "0" ? "Device" : `${Number(r) / 1000} kHz` }))}
              onChange={(v) => { store.setSettings({ sampleRate: Number(v) }); restartIfRunning(); }} />
            <Select size="xs" label="Buffer" value={String(settings.frames)} allowDeselect={false}
              data={FRAMES.map((f) => ({ value: f, label: `${f} samples` }))}
              onChange={(v) => { store.setSettings({ frames: Number(v) }); restartIfRunning(); }} />
          </Group>
          {settings.nativeApi === "WASAPI" && (
            <Tooltip label="Takes the device for this app only. Much lower latency, but other apps can't play or record on it meanwhile.">
              <div><Switch size="xs" mt={4} label="Exclusive mode" checked={settings.exclusive}
                onChange={(e) => { store.setSettings({ exclusive: e.currentTarget.checked }); restartIfRunning(); }} /></div>
            </Tooltip>
          )}
        </SimpleGrid>
      ) : (
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
          <Select size="xs" label="Input" data={devOptions(devices?.inputs, "Microphone")} value={settings.inputDeviceId}
            allowDeselect={false} onChange={(v) => { store.setSettings({ inputDeviceId: v ?? "default" }); restartIfRunning(); }} />
          <Select size="xs" label="Output" disabled={!devices?.canPickOutput}
            description={devices && !devices.canPickOutput ? "Output choice not supported by this browser" : undefined}
            data={devOptions(devices?.outputs, "Output")} value={settings.outputDeviceId}
            allowDeselect={false} onChange={(v) => { store.setSettings({ outputDeviceId: v ?? "default" }); restartIfRunning(); }} />
          <Select size="xs" label="Input channel" value={String(settings.inputChannel)} allowDeselect={false}
            data={[{ value: "0", label: "Mix all to mono" }, { value: "1", label: "Channel 1" }, { value: "2", label: "Channel 2" }]}
            onChange={(v) => store.setSettings({ inputChannel: Number(v) })} />
          <Group grow gap="xs">
            <Select size="xs" label="Sample rate" value={String(settings.sampleRate)} allowDeselect={false}
              data={RATES.map((r) => ({ value: r, label: r === "0" ? "Device" : `${Number(r) / 1000} kHz` }))}
              onChange={(v) => { store.setSettings({ sampleRate: Number(v) }); restartIfRunning(); }} />
            <Select size="xs" label="Latency" value={settings.latency} allowDeselect={false}
              data={[{ value: "minimum", label: "Minimum" }, { value: "interactive", label: "Low" }, { value: "balanced", label: "Safe" }]}
              onChange={(v) => { store.setSettings({ latency: (v ?? "minimum") as never }); restartIfRunning(); }} />
          </Group>
        </SimpleGrid>
      )}

      <Stack gap={4} mt="sm">
        <Meter label="In" value={status && running ? status.inputPeak : 0} />
        <Meter label="Out" value={status && running ? status.outputPeak : 0} />
      </Stack>

      <Group gap="md" mt="sm">
        <Switch size="xs" label="Bypass chain" checked={bypass} onChange={(e) => store.setBypass(e.currentTarget.checked)} />
        <Tooltip label="Off: the chain still runs (meters, analysis) but nothing is played. Use it with speakers to avoid feedback.">
          <div><Switch size="xs" label="Monitor" checked={monitor} onChange={(e) => store.setMonitor(e.currentTarget.checked)} /></div>
        </Tooltip>
      </Group>
      <Group gap="xs" mt="xs" wrap="nowrap">
        <Text size="xs" c="dimmed" w={70}>Output</Text>
        <Slider style={{ flex: 1 }} size="xs" min={-24} max={12} step={0.5} value={outputGainDb}
          onChange={store.setOutputGain} label={(v) => `${v > 0 ? "+" : ""}${v} dB`} aria-label="Output gain" />
        <Text size="xs" ff="monospace" w={52} ta="right">{outputGainDb > 0 ? "+" : ""}{outputGainDb.toFixed(1)} dB</Text>
      </Group>

      <Group gap="xs" mt="sm" className={classes.statsRow}>
        <Tooltip multiline w={300} label={lat
          ? `Block ${lat.blockMs.toFixed(1)} ms + context ${lat.baseMs.toFixed(1)} ms + output ${lat.outputMs.toFixed(1)} ms + input ${lat.inputMs.toFixed(1)} ms + chain ${lat.chainMs.toFixed(1)} ms (as reported by the ${isNative ? "native engine" : "browser"}; the measured round trip is the real number)`
          : "Start the audio to see the latency."}>
          <Badge variant="outline" color={lat && lat.totalMs > 20 ? "yellow" : "gray"}>
            Latency {lat ? `${lat.totalMs.toFixed(1)} ms` : "-"}
          </Badge>
        </Tooltip>
        {roundTrip !== null && <Badge variant="outline" color={roundTrip > 20 ? "yellow" : "green"}>Measured {roundTrip.toFixed(1)} ms</Badge>}
        <Badge variant="outline" color={status && status.cpuLoad > 0.7 ? "red" : "gray"}>
          DSP {status && running ? `${(status.cpuLoad * 100).toFixed(1)} %` : "-"}
        </Badge>
        <Tooltip label="Blocks that took longer than real time to process, plus playback underruns reported by the browser.">
          <Badge variant="outline" color={status && (status.overruns > 0 || (underruns ?? 0) > 0) ? "red" : "gray"}>
            Dropouts {status && running ? status.overruns + (underruns ?? 0) : 0}
          </Badge>
        </Tooltip>
        {status?.sampleRate && running ? <Badge variant="outline" color="gray">{status.sampleRate / 1000} kHz</Badge> : null}
        <Button size="compact-xs" variant="subtle" leftSection={<TbRuler size={14} />} disabled={!running} onClick={measure}>Measure round trip</Button>
        <HelpIcon text="Plays a short click and times how long it takes to come back into the input. Use speakers near the mic or a cable from the output to the input." />
      </Group>
      {status?.error && <Text size="xs" c="red" mt={4}>{status.error}</Text>}
    </Paper>
  );
}
