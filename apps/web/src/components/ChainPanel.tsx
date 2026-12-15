import { CATEGORIES, allModuleInfo, createModule, type ChainItem } from "@lve/core";
import { ActionIcon, Badge, Box, Button, Group, Menu, Paper, ScrollArea, Stack, Switch, Text, Title, Tooltip } from "@mantine/core";
import { useState } from "react";
import { TbArrowDown, TbArrowUp, TbCopy, TbDots, TbGripVertical, TbPlus, TbRotate, TbTrash } from "react-icons/tb";
import { useEngineStatus } from "../engine/useStatus";
import { store, useAppState } from "../state/store";
import classes from "../styles/App.module.css";

const INFO = allModuleInfo();

function titleOf(item: ChainItem): string {
  try {
    return createModule(item.type, item.enabled, item.params).title();
  } catch {
    return item.type;
  }
}

export function AddModuleMenu({ label = "Add module" }: { label?: string }) {
  return (
    <Menu position="bottom-start" withinPortal shadow="md" width={300}>
      <Menu.Target>
        <Button leftSection={<TbPlus size={16} />} size="xs">{label}</Button>
      </Menu.Target>
      <Menu.Dropdown>
        {CATEGORIES.map((cat) => (
          <div key={cat}>
            <Menu.Label>{cat}</Menu.Label>
            {INFO.filter((m) => m.category === cat).map((m) => (
              <Tooltip key={m.type} label={m.description} multiline w={260} position="right" openDelay={300}>
                <Menu.Item onClick={() => store.add(m.type)}>{m.displayName}</Menu.Item>
              </Tooltip>
            ))}
          </div>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}

export function ChainPanel() {
  const items = useAppState((s) => s.items);
  const selectedId = useAppState((s) => s.selectedId);
  const status = useEngineStatus(10);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);

  return (
    <Paper className={classes.panel} p="sm">
      <Group justify="space-between" mb="xs">
        <Title order={4}>Chain</Title>
        <AddModuleMenu />
      </Group>
      <Text size="xs" c="dimmed" mb="xs">Signal flows top to bottom. Drag to reorder, switch to bypass a module.</Text>
      <ScrollArea.Autosize mah="calc(100vh - 330px)" type="auto" offsetScrollbars>
        <Stack gap={4}>
          {items.length === 0 && (
            <Text c="dimmed" size="sm" ta="center" py="lg">Empty chain: the voice passes through unchanged.</Text>
          )}
          {items.map((item, idx) => {
            const info = INFO.find((m) => m.type === item.type)!;
            const st = status?.modules[item.id];
            const gr = st?.stats.grDb;
            return (
              <Box
                key={item.id}
                className={classes.chainItem}
                data-selected={item.id === selectedId || undefined}
                data-disabled={!item.enabled || undefined}
                data-over={overIdx === idx || undefined}
                draggable
                onDragStart={(e) => { setDragId(item.id); e.dataTransfer.effectAllowed = "move"; }}
                onDragOver={(e) => { e.preventDefault(); setOverIdx(idx); }}
                onDragLeave={() => setOverIdx(null)}
                onDrop={(e) => { e.preventDefault(); if (dragId) store.move(dragId, idx); setDragId(null); setOverIdx(null); }}
                onDragEnd={() => { setDragId(null); setOverIdx(null); }}
                onClick={() => store.select(item.id)}
                role="button"
                tabIndex={0}
                aria-pressed={item.id === selectedId}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") store.select(item.id);
                  if (e.altKey && e.key === "ArrowUp") store.move(item.id, idx - 1);
                  if (e.altKey && e.key === "ArrowDown") store.move(item.id, idx + 1);
                  if (e.key === "Delete") store.remove(item.id);
                }}
              >
                <Group gap="xs" wrap="nowrap">
                  <TbGripVertical size={16} className={classes.grip} />
                  <Text size="xs" c="dimmed" w={16} ta="right">{idx + 1}</Text>
                  <Box style={{ flex: 1, minWidth: 0 }}>
                    <Text size="sm" fw={500} truncate>{titleOf(item)}</Text>
                    <Group gap={6}>
                      <Badge size="xs" variant="outline" color="gray">{info.category}</Badge>
                      {gr !== undefined && gr > 0.1 && (
                        <Text size="xs" c="var(--mantine-color-brand-4)" ff="monospace">-{gr.toFixed(1)} dB</Text>
                      )}
                      {st?.stats.open !== undefined && (
                        <Text size="xs" c={st.stats.open ? "#4CC38A" : "dimmed"}>{st.stats.open ? "open" : "closed"}</Text>
                      )}
                    </Group>
                  </Box>
                  <Switch size="xs" checked={item.enabled} onClick={(e) => e.stopPropagation()}
                    onChange={(e) => store.setEnabled(item.id, e.currentTarget.checked)}
                    aria-label={`${info.displayName} enabled`} />
                  <Menu withinPortal position="bottom-end">
                    <Menu.Target>
                      <ActionIcon variant="subtle" color="gray" size="sm" onClick={(e) => e.stopPropagation()} aria-label="Module actions">
                        <TbDots size={16} />
                      </ActionIcon>
                    </Menu.Target>
                    <Menu.Dropdown onClick={(e) => e.stopPropagation()}>
                      <Menu.Item leftSection={<TbArrowUp size={14} />} disabled={idx === 0} onClick={() => store.move(item.id, idx - 1)}>Move up</Menu.Item>
                      <Menu.Item leftSection={<TbArrowDown size={14} />} disabled={idx === items.length - 1} onClick={() => store.move(item.id, idx + 1)}>Move down</Menu.Item>
                      <Menu.Item leftSection={<TbCopy size={14} />} onClick={() => store.duplicate(item.id)}>Duplicate</Menu.Item>
                      <Menu.Item leftSection={<TbRotate size={14} />} onClick={() => store.resetParams(item.id)}>Reset settings</Menu.Item>
                      <Menu.Divider />
                      <Menu.Item color="red" leftSection={<TbTrash size={14} />} onClick={() => store.remove(item.id)}>Remove</Menu.Item>
                    </Menu.Dropdown>
                  </Menu>
                </Group>
              </Box>
            );
          })}
        </Stack>
      </ScrollArea.Autosize>
    </Paper>
  );
}
