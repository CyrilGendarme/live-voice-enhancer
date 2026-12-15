import AsyncStorage from "@react-native-async-storage/async-storage";
import { PopuriCredits } from "@popuri/kit/native";
import { ScrollView, Text } from "react-native";
import { ui } from "../theme";

export function CreditsScreen() {
  return (
    <ScrollView style={ui.screen} contentContainerStyle={{ padding: 12, paddingBottom: 40 }}>
      <PopuriCredits currentAppId="live-voice-enhancer" store={AsyncStorage}>
        <Text style={ui.h2}>Live Voice Enhancer</Text>
        <Text style={ui.dim}>
          Real-time voice chain: EQ, gate, compressor, de-esser, auto gain, limiter, saturation, pitch shifter,
          doubler, echo, reverb, robot and analyzer. All processing runs on your phone.
        </Text>
        <Text style={ui.dim}>
          Reverb after Jezar's public-domain Freeverb. Filters from the Audio EQ Cookbook (R. Bristow-Johnson). Audio
          engine: react-native-audio-api (Software Mansion). Fonts: Staatliches and DM Sans (SIL OFL).
        </Text>
      </PopuriCredits>
    </ScrollView>
  );
}
