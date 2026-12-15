import { Anchor, Stack, Text, Title } from "@mantine/core";
import { PopuriCredits } from "@popuri/kit/web";
import { isDesktop, openLink } from "../state/platform";

export default function Credits() {
  return (
    <Stack maw={860} mx="auto">
      <PopuriCredits currentAppId="live-voice-enhancer" openLink={isDesktop ? openLink : undefined}>
        <Title order={4}>Live Voice Enhancer</Title>
        <Text size="sm" c="dimmed">
          Real-time voice chain: EQ, gate, compressor, de-esser, auto gain, limiter, saturation, pitch shifter, doubler,
          echo, reverb, robot and analyzer. All processing runs on your device.
        </Text>
        <Text size="sm" c="dimmed">
          Reverb after Jezar's public-domain Freeverb. Filters from Robert Bristow-Johnson's Audio EQ Cookbook. Fonts:
          Staatliches and DM Sans (SIL Open Font License). Built with{" "}
          <Anchor size="sm" onClick={() => openLink("https://mantine.dev")}>Mantine</Anchor> and React.
        </Text>
      </PopuriCredits>
    </Stack>
  );
}
