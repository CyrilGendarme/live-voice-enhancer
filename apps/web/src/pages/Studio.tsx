import { Grid, Stack } from "@mantine/core";
import { ChainPanel } from "../components/ChainPanel";
import { IOPanel } from "../components/IOPanel";
import { ModuleEditor } from "../components/ModuleEditor";
import { PresetBar } from "../components/PresetBar";

export default function Studio() {
  return (
    <Grid gutter="md">
      <Grid.Col span={{ base: 12, md: 5, lg: 4 }}>
        <Stack gap="md">
          <IOPanel />
          <PresetBar />
          <ChainPanel />
        </Stack>
      </Grid.Col>
      <Grid.Col span={{ base: 12, md: 7, lg: 8 }}>
        <ModuleEditor />
      </Grid.Col>
    </Grid>
  );
}
