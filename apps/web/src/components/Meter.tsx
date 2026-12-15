import { Box, Group, Text } from "@mantine/core";
import classes from "../styles/App.module.css";

const toDb = (v: number) => (v > 0 ? 20 * Math.log10(v) : -120);

/** Horizontal peak meter, -60..0 dBFS. */
export function Meter({ label, value, db }: { label: string; value?: number; db?: number }) {
  const level = db ?? toDb(value ?? 0);
  const pct = Math.max(0, Math.min(100, ((level + 60) / 60) * 100));
  const color = level > -3 ? "var(--mantine-color-red-6)" : level > -12 ? "#E8A33D" : "#4CC38A";
  return (
    <Group gap="xs" wrap="nowrap" className={classes.meterRow}>
      <Text size="xs" c="dimmed" w={38} ta="right">{label}</Text>
      <Box className={classes.meterTrack} role="meter" aria-label={`${label} level`} aria-valuemin={-60} aria-valuemax={0} aria-valuenow={Math.round(level)}>
        <Box className={classes.meterFill} style={{ width: `${pct}%`, background: color }} />
        {[-48, -36, -24, -12, -6].map((t) => (
          <Box key={t} className={classes.meterTick} style={{ left: `${((t + 60) / 60) * 100}%` }} />
        ))}
      </Box>
      <Text size="xs" ff="monospace" w={52} ta="right">{level <= -119 ? "-inf" : level.toFixed(1)}</Text>
    </Group>
  );
}
