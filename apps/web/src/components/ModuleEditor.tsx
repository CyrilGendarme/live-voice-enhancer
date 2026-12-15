import { READOUT_HELP, analyzeSamples, formatAnalysis, moduleInfo } from "@lve/core";
import { Button, Divider, Group, Paper, SimpleGrid, Stack, Text, Title } from "@mantine/core";
import { useMemo } from "react";
import { TbRotate, TbTrash } from "react-icons/tb";
import { useEngineStatus } from "../engine/useStatus";
import { store, useAppState } from "../state/store";
import classes from "../styles/App.module.css";
import { AddModuleMenu } from "./ChainPanel";
import { HelpIcon, ParamControl } from "./ParamControl";

function Readouts({ id }: { id: string }) {
  const status = useEngineStatus(8);
  const st = status?.modules[id];
  const values = useMemo(() => {
    if (!st) return null;
    if (st.samples && status) return formatAnalysis(analyzeSamples(st.samples, status.sampleRate, st.peak, st.rms));
    return st.readouts;
  }, [st, status]);
  if (!values || Object.keys(values).length === 0) {
    return <Text size="xs" c="dimmed">Start the audio to see live read-outs.</Text>;
  }
  return (
    <SimpleGrid cols={2} spacing={6} verticalSpacing={4}>
      {Object.entries(values).map(([k, v]) => (
        <Group key={k} gap={4} wrap="nowrap" className={classes.readout}>
          <Text size="xs" c="dimmed" style={{ flex: 1 }}>{k}</Text>
          <HelpIcon text={READOUT_HELP[k] ?? ""} />
          <Text size="xs" ff="monospace">{v}</Text>
        </Group>
      ))}
    </SimpleGrid>
  );
}

export function ModuleEditor() {
  const item = useAppState((s) => s.items.find((i) => i.id === s.selectedId) ?? null);
  if (!item) {
    return (
      <Paper className={classes.panel} p="lg">
        <Stack align="center" gap="sm" py="xl">
          <Title order={3}>Pick a module</Title>
          <Text c="dimmed" ta="center" maw={380}>
            Select a module in the chain to edit it live, or add a new one. Changes are heard immediately and the chain is
            saved automatically.
          </Text>
          <AddModuleMenu />
        </Stack>
      </Paper>
    );
  }
  const info = moduleInfo(item.type);
  return (
    <Paper className={classes.panel} p="md">
      <Group justify="space-between" align="flex-start">
        <div>
          <Text size="xs" c="dimmed" tt="uppercase" lts={1}>{info.category}</Text>
          <Title order={3}>{info.displayName}</Title>
        </div>
        <Group gap="xs">
          <Button variant="default" size="xs" leftSection={<TbRotate size={14} />} onClick={() => store.resetParams(item.id)}>Reset</Button>
          <Button variant="default" color="red" size="xs" leftSection={<TbTrash size={14} />} onClick={() => store.remove(item.id)}>Remove</Button>
        </Group>
      </Group>
      <Text size="sm" c="dimmed" mt={4} mb="md">{info.description}</Text>
      <Stack gap="md">
        {info.params.map((spec) => (
          <ParamControl key={spec.name} spec={spec} value={item.params[spec.name]}
            onChange={(v) => store.setParam(item.id, spec.name, v)} />
        ))}
      </Stack>
      <Divider my="md" label="Live read-outs" labelPosition="left" />
      <Readouts id={item.id} />
      <Text size="xs" c="dimmed" mt="md">Tip: double-click a slider to reset it.</Text>
    </Paper>
  );
}
