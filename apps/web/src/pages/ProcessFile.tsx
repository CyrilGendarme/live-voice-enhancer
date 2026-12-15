import { defaultOutputName } from "@lve/core";
import { Alert, Box, Button, Group, NumberInput, Paper, Progress, SegmentedControl, Stack, Switch, Text, Title } from "@mantine/core";
import { useRef, useState } from "react";
import { TbFileMusic, TbPlayerStop, TbWand } from "react-icons/tb";
import { saveBytes } from "../state/platform";
import { presetFromItems, useAppState } from "../state/store";
import classes from "../styles/App.module.css";

interface Done {
  name: string;
  savedAs: string | null;
  durationS: number;
  peakDbfs: number;
  clipped: boolean;
  renderMs: number;
  channels: number;
  sampleRate: number;
}

export default function ProcessFile() {
  const items = useAppState((s) => s.items);
  const presetName = useAppState((s) => s.presetName);
  const [file, setFile] = useState<File | null>(null);
  const [tail, setTail] = useState<number>(2);
  const [compensate, setCompensate] = useState(true);
  const [normalize, setNormalize] = useState(false);
  const [normDb, setNormDb] = useState<number>(-1);
  const [bits, setBits] = useState<"16" | "24" | "32">("24");
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const worker = useRef<Worker | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const pick = (f: File | undefined | null) => {
    if (!f) return;
    setFile(f);
    setDone(null);
    setError(null);
  };

  const run = async () => {
    if (!file) return;
    setError(null);
    setDone(null);
    setProgress(0);
    try {
      // Decode at the file's own rate (an OfflineAudioContext would resample to its rate).
      const bytes = await file.arrayBuffer();
      const probe = new AudioContext();
      const buf = await probe.decodeAudioData(bytes);
      await probe.close();
      const channels = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c).slice());
      const w = new Worker(new URL("../engine/render.worker.ts", import.meta.url), { type: "module" });
      worker.current = w;
      w.onmessage = async (e) => {
        const m = e.data;
        if (m.type === "progress") setProgress(m.value);
        else if (m.type === "error") { setError(m.message); setProgress(null); w.terminate(); }
        else if (m.type === "done") {
          w.terminate();
          worker.current = null;
          setProgress(null);
          const name = defaultOutputName(file.name);
          const savedAs = await saveBytes(name, m.wav, "audio/wav");
          setDone({ name, savedAs, durationS: m.durationS, peakDbfs: m.peakDbfs, clipped: m.clipped, renderMs: m.renderMs, channels: m.channels, sampleRate: m.sampleRate });
        }
      };
      w.postMessage({
        chain: presetFromItems(items),
        channels,
        sampleRate: buf.sampleRate,
        options: { tailS: tail, compensateLatency: compensate, normalizeDbfs: normalize ? normDb : null },
        bits: Number(bits),
      }, channels.map((c) => c.buffer));
    } catch (e) {
      setProgress(null);
      setError(`Could not read this file: ${(e as Error).message}`);
    }
  };

  const cancel = () => {
    worker.current?.postMessage({ cancel: true });
    worker.current?.terminate();
    worker.current = null;
    setProgress(null);
  };

  return (
    <Stack maw={720} mx="auto" gap="md">
      <div>
        <Title order={2}>Process a file</Title>
        <Text c="dimmed" size="sm">
          Runs the current chain (<b>{presetName}</b>, {items.filter((i) => i.enabled).length} active modules) on an
          audio file, faster than real time, and saves a WAV. Stereo files stay stereo. Nothing is uploaded: it all
          happens on this device.
        </Text>
      </div>
      <Paper
        className={classes.dropZone}
        data-over={dragOver || undefined}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => { e.preventDefault(); setDragOver(false); pick(e.dataTransfer.files[0]); }}
        onClick={() => input.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
      >
        <input ref={input} type="file" hidden accept="audio/*,.wav,.flac,.mp3,.ogg,.m4a,.aiff,.aif"
          onChange={(e) => pick(e.currentTarget.files?.[0])} />
        <Stack align="center" gap={6}>
          <TbFileMusic size={36} />
          <Text fw={500}>{file ? file.name : "Drop an audio file here, or click to choose"}</Text>
          <Text size="xs" c="dimmed">{file ? `${(file.size / 1e6).toFixed(1)} MB` : "WAV, FLAC, MP3, OGG, M4A, AIFF"}</Text>
        </Stack>
      </Paper>
      <Paper className={classes.panel} p="md">
        <Stack gap="sm">
          <Group grow>
            <NumberInput size="xs" label="Tail (s)" description="Silence added so echoes fade out" min={0} max={20} step={0.5}
              value={tail} onChange={(v) => setTail(Number(v) || 0)} />
            <Box>
              <Text size="xs" fw={500}>Output format</Text>
              <Text size="xs" c="dimmed" mb={4}>WAV bit depth</Text>
              <SegmentedControl size="xs" fullWidth value={bits} onChange={(v) => setBits(v as never)}
                data={[{ value: "16", label: "16-bit" }, { value: "24", label: "24-bit" }, { value: "32", label: "32 float" }]} />
            </Box>
          </Group>
          <Switch size="xs" label="Compensate the chain delay (pitch shifter) so the output lines up with the input"
            checked={compensate} onChange={(e) => setCompensate(e.currentTarget.checked)} />
          <Group gap="xs">
            <Switch size="xs" label="Normalize peak to" checked={normalize} onChange={(e) => setNormalize(e.currentTarget.checked)} />
            <NumberInput size="xs" w={90} disabled={!normalize} value={normDb} min={-24} max={0} step={0.5} suffix=" dBFS"
              onChange={(v) => setNormDb(Number(v))} aria-label="Normalize level" />
          </Group>
        </Stack>
      </Paper>
      <Group>
        {progress === null ? (
          <Button leftSection={<TbWand size={16} />} disabled={!file} onClick={run}>Process and save</Button>
        ) : (
          <Button variant="default" leftSection={<TbPlayerStop size={16} />} onClick={cancel}>Cancel</Button>
        )}
      </Group>
      {progress !== null && <Progress value={progress * 100} animated aria-label="Render progress" />}
      {error && <Alert color="red" title="Render failed">{error}</Alert>}
      {done && (
        <Alert color={done.clipped ? "yellow" : "green"} title={done.savedAs ? "Saved" : "Rendered (not saved)"}>
          <Text size="sm">{done.savedAs ?? done.name}: {done.durationS.toFixed(1)} s, {done.channels} ch, {done.sampleRate / 1000} kHz,
            peak {Number.isFinite(done.peakDbfs) ? done.peakDbfs.toFixed(1) : "-inf"} dBFS, rendered in {(done.renderMs / 1000).toFixed(2)} s
            ({(done.durationS / (done.renderMs / 1000)).toFixed(0)}x real time).</Text>
          {done.clipped && <Text size="sm">The result went over 0 dBFS and was clipped: add a limiter or turn on normalize.</Text>}
        </Alert>
      )}
    </Stack>
  );
}
