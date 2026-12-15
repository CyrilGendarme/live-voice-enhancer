import { formatParam, fromNormalized, toNormalized, type ParamSpec, type ParamValue } from "@lve/core";
import { ActionIcon, Group, SegmentedControl, Select, Slider, Switch, Text, Tooltip } from "@mantine/core";
import { TbHelpCircle } from "react-icons/tb";

export function HelpIcon({ text }: { text: string }) {
  if (!text) return null;
  return (
    <Tooltip label={text} multiline w={300} withArrow openDelay={150}>
      <ActionIcon variant="subtle" color="gray" size="xs" aria-label={text}>
        <TbHelpCircle size={14} />
      </ActionIcon>
    </Tooltip>
  );
}

const STEPS = 1000;

export function ParamControl({ spec, value, onChange }: {
  spec: ParamSpec; value: ParamValue; onChange: (v: ParamValue) => void;
}) {
  const label = (
    <Group gap={4} wrap="nowrap">
      <Text size="sm" fw={500}>{spec.label}</Text>
      <HelpIcon text={spec.help} />
    </Group>
  );
  if (spec.kind === "bool") {
    return (
      <Group justify="space-between" py={4}>
        {label}
        <Switch checked={Boolean(value)} onChange={(e) => onChange(e.currentTarget.checked)} aria-label={spec.label} />
      </Group>
    );
  }
  if (spec.kind === "choice") {
    return (
      <div>
        {label}
        {spec.choices.length <= 4 ? (
          <SegmentedControl fullWidth size="xs" mt={4} data={spec.choices} value={String(value)} onChange={onChange} />
        ) : (
          <Select mt={4} size="xs" data={spec.choices} value={String(value)} allowDeselect={false}
            onChange={(v) => v && onChange(v)} aria-label={spec.label} />
        )}
      </div>
    );
  }
  const num = Number(value);
  const step = Math.pow(10, -spec.decimals);
  const round = (v: number) => Math.round(v / step) * step;
  return (
    <div>
      <Group justify="space-between" wrap="nowrap">
        {label}
        <Text size="sm" ff="monospace" c="var(--mantine-color-brand-4)">{formatParam(spec, num)}</Text>
      </Group>
      <Slider
        mt={6}
        min={0}
        max={STEPS}
        step={1}
        value={toNormalized(spec, num) * STEPS}
        onChange={(t) => onChange(round(fromNormalized(spec, t / STEPS)))}
        label={null}
        aria-label={spec.label}
        onDoubleClick={() => onChange(spec.default)}
        size="sm"
      />
    </div>
  );
}
