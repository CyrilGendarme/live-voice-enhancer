import { BUILTIN_PRESETS, parsePreset, presetToJson, type PresetData } from "@lve/core";
import { ActionIcon, Button, FileButton, Group, Menu, Modal, Paper, Select, TextInput, Tooltip } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useState } from "react";
import { TbDeviceFloppy, TbDots, TbDownload, TbEraser, TbTrash, TbUpload } from "react-icons/tb";
import { saveBytes } from "../state/platform";
import { presetFromItems, store, useAppState } from "../state/store";
import classes from "../styles/App.module.css";

const BUILTIN = BUILTIN_PRESETS;

export function PresetBar() {
  const user = useAppState((s) => s.userPresets);
  const name = useAppState((s) => s.presetName);
  const items = useAppState((s) => s.items);
  const [saving, setSaving] = useState(false);
  const [newName, setNewName] = useState("");

  const data = [
    { group: "Built-in", items: Object.entries(BUILTIN).map(([k, p]) => ({ value: `b:${k}`, label: p.name ?? k })) },
    { group: "My presets", items: Object.keys(user).map((k) => ({ value: `u:${k}`, label: k })) },
  ].filter((g) => g.items.length);

  const pick = (v: string | null) => {
    if (!v) return;
    const [kind, key] = [v.slice(0, 1), v.slice(2)];
    const p = kind === "b" ? BUILTIN[key] : user[key];
    if (p) store.loadPreset(p, p.name ?? key);
  };

  const importFile = async (file: File | null) => {
    if (!file) return;
    try {
      const p = parsePreset(await file.text());
      const presetName = p.name ?? file.name.replace(/\.json$/i, "").replace(/_/g, " ");
      store.loadPreset(p, presetName);
      store.saveUserPreset(presetName);
      notifications.show({ title: "Preset imported", message: presetName });
    } catch (e) {
      notifications.show({ color: "red", title: "Not a valid preset", message: (e as Error).message });
    }
  };

  const exportFile = async () => {
    const json = presetToJson(presetFromItems(items, name));
    const file = `${(name || "preset").toLowerCase().replace(/[^a-z0-9]+/g, "_")}.json`;
    await saveBytes(file, new TextEncoder().encode(json), "application/json");
  };

  const current = Object.keys(user).includes(name) ? `u:${name}` :
    Object.entries(BUILTIN).find(([, p]) => p.name === name)?.[0];
  const value = current ? (current.startsWith("u:") ? current : `b:${current}`) : null;

  return (
    <Paper className={classes.panel} p="sm">
      <Group gap="xs" wrap="nowrap">
        <Select style={{ flex: 1 }} size="xs" placeholder={name || "Presets"} data={data} value={value} onChange={pick}
          aria-label="Preset" searchable nothingFoundMessage="No preset" />
        <Tooltip label="Save as a preset">
          <ActionIcon variant="default" size="md" onClick={() => { setNewName(name); setSaving(true); }} aria-label="Save preset">
            <TbDeviceFloppy size={16} />
          </ActionIcon>
        </Tooltip>
        <Menu withinPortal position="bottom-end">
          <Menu.Target>
            <ActionIcon variant="default" size="md" aria-label="More preset actions"><TbDots size={16} /></ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            <FileButton onChange={importFile} accept="application/json,.json">
              {(props) => <Menu.Item leftSection={<TbUpload size={14} />} {...props}>Import preset file...</Menu.Item>}
            </FileButton>
            <Menu.Item leftSection={<TbDownload size={14} />} onClick={exportFile}>Export preset file...</Menu.Item>
            {user[name] && (
              <Menu.Item color="red" leftSection={<TbTrash size={14} />} onClick={() => store.deleteUserPreset(name)}>Delete "{name}"</Menu.Item>
            )}
            <Menu.Divider />
            <Menu.Item leftSection={<TbEraser size={14} />} onClick={() => store.clear()}>Clear chain</Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </Group>
      <Modal opened={saving} onClose={() => setSaving(false)} title="Save preset" centered>
        <form onSubmit={(e) => { e.preventDefault(); if (newName.trim()) { store.saveUserPreset(newName.trim()); setSaving(false); } }}>
          <TextInput label="Name" value={newName} onChange={(e) => setNewName(e.currentTarget.value)} data-autofocus />
          <Group justify="flex-end" mt="md">
            <Button variant="default" onClick={() => setSaving(false)}>Cancel</Button>
            <Button type="submit" disabled={!newName.trim()}>Save</Button>
          </Group>
        </form>
      </Modal>
    </Paper>
  );
}
