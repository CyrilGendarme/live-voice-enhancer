"""Hover help for every module parameter, shown by the "?" next to each control.

Kept apart from the DSP code so the texts are easy to edit in one place.
A `help=` given directly on a Param takes precedence.
"""

from __future__ import annotations

from .base import Module
from .params import Param

_MIX = "Balance between your untouched voice (0) and the effect (1)."

HELP: dict[tuple[str, str], str] = {
    ("gain", "gain_db"): "Volume change in decibels. +6 dB is about twice as loud, -6 dB half as loud.",
    ("gain", "invert"): "Flips the waveform upside down. Only useful when mixing with another mic picking up the same voice.",

    ("noise_gate", "threshold_db"): "Level above which the gate opens. Set it just above the background noise, "
                                    "watching the input meter while you stay silent.",
    ("noise_gate", "range_db"): "How much the gate lowers the signal when closed. 90 dB is full mute, 10-20 dB "
                                "only softens the noise and sounds more natural.",
    ("noise_gate", "attack_ms"): "How fast the gate opens when you start talking. Too slow cuts the first consonant.",
    ("noise_gate", "hold_ms"): "How long the gate stays open after you go quiet, so word endings and short pauses are not chopped.",
    ("noise_gate", "release_ms"): "How fast the gate closes once the hold is over. Longer is smoother.",

    ("eq_band", "type"): "peak: boost or cut around the frequency. low/high shelf: everything below/above. "
                         "high-pass: removes below (rumble). low-pass: removes above (hiss). "
                         "band-pass: keeps only around it. notch: removes a narrow band (hum).",
    ("eq_band", "freq"): "Centre or corner frequency. Voice: 80-120 Hz rumble, 200-400 Hz boxiness, "
                         "2-5 kHz presence and clarity, 8-12 kHz air.",

    ("de_esser", "freq"): "Where the harsh 's' sounds are, usually 5-8 kHz. Tick 'Listen to band' and move this "
                          "until the 's' sounds loudest.",
    ("de_esser", "q"): "Width of the detected band. Higher is narrower and more targeted.",
    ("de_esser", "threshold_db"): "Level of the 's' band above which it is turned down. Lower = acts more often.",
    ("de_esser", "max_reduction_db"): "Most the 's' band can be turned down. 6-10 dB is usually enough; more sounds lispy.",
    ("de_esser", "attack_ms"): "How fast the reduction kicks in. Keep it short to catch the start of the 's'.",
    ("de_esser", "release_ms"): "How fast it lets go after the 's'.",
    ("de_esser", "listen"): "Play only the detected band to find the right frequency. Untick before going live.",

    ("compressor", "threshold_db"): "Level above which the voice is turned down. Lower = more of your voice is compressed.",
    ("compressor", "ratio"): "How strongly: at 4:1, 4 dB over the threshold comes out as 1 dB over. "
                             "2-4:1 natural, 6:1+ radio-like.",
    ("compressor", "knee_db"): "Softens the transition around the threshold. 0 = hard, 6-12 dB = gentle.",
    ("compressor", "attack_ms"): "How fast it reacts to a loud sound. Very short flattens consonants; 5-20 ms keeps them punchy.",
    ("compressor", "release_ms"): "How fast it stops reducing after a loud sound. Too short pumps, too long sounds squashed.",
    ("compressor", "makeup_db"): "Gain added after compression to bring the overall level back up. "
                                 "Roughly the gain reduction shown below.",

    ("auto_gain", "target_db"): "Average voice level it aims for. -20 dBFS is a good live level; put a limiter after it.",
    ("auto_gain", "max_gain_db"): "Most it is allowed to boost a quiet voice.",
    ("auto_gain", "max_cut_db"): "Most it is allowed to turn down a loud voice.",
    ("auto_gain", "noise_floor_db"): "Below this level it freezes, so silence and background noise are not boosted.",
    ("auto_gain", "speed_ms"): "How fast it follows level changes. Slow (1-3 s) rides the level like an engineer; "
                               "fast starts behaving like a compressor.",

    ("limiter", "threshold_db"): "Level where limiting starts. The make-up gain brings it up to the ceiling.",
    ("limiter", "ceiling_db"): "Output never goes above this. -1 dBFS leaves a safety margin for streaming encoders.",
    ("limiter", "attack_ms"): "How fast it clamps peaks. Keep it short; anything faster is caught by a hard clip.",
    ("limiter", "release_ms"): "How fast it recovers after a peak.",

    ("saturation", "drive_db"): "How hard the signal is pushed into the soft clipper. More drive = more distortion.",
    ("saturation", "mix"): _MIX,
    ("saturation", "output_db"): "Level after the effect, to compensate for the extra loudness of the drive.",

    ("pitch_shift", "semitones"): "Pitch change in semitones. 12 = one octave. Negative = deeper voice.",
    ("pitch_shift", "cents"): "Fine adjustment, 100 cents = 1 semitone.",
    ("pitch_shift", "window_ms"): "Length of the grains. It delays your voice by about half of it (20 ms -> +10 ms). "
                                  "Shorter = closer to real time but rougher, longer = smoother.",
    ("pitch_shift", "mix"): _MIX + " Below 1 you hear both voices.",

    ("doubler", "delay_ms"): "Delay of the copy. 10-25 ms sounds like a second take, above 30 ms like a slap echo.",
    ("doubler", "depth_ms"): "How much the copy's delay wobbles. More = more chorus-like movement.",
    ("doubler", "rate_hz"): "Speed of the wobble.",
    ("doubler", "mix"): _MIX,

    ("delay", "time_ms"): "Time between repeats. Only the repeats are delayed, not your voice.",
    ("delay", "feedback"): "How much of each repeat is fed back: 0 = one echo, 0.5 = several, 0.9 = very long tail.",
    ("delay", "tone_hz"): "Low-pass on the repeats: lower makes each repeat darker, like tape echo.",
    ("delay", "mix"): _MIX,

    ("reverb", "room"): "Size of the virtual room: longer tail when higher.",
    ("reverb", "pre_delay_ms"): "Gap before the reverb starts. 10-30 ms keeps the voice clear in front of the room. "
                                "Delays the reverb only, not your voice.",
    ("reverb", "mix"): _MIX + " 0.05-0.2 for a natural room.",

    ("ring_mod", "freq"): "Frequency of the sine the voice is multiplied with. 30-80 Hz robot, higher = bell-like/metallic.",
    ("ring_mod", "mix"): _MIX,

    ("analyzer", "window_ms"): "How much recent audio each read-out is computed on. Longer is steadier and catches "
                               "lower pitches, shorter reacts faster. Does not affect the sound or latency.",
    ("analyzer", "meter_release_ms"): "How fast the peak and RMS read-outs fall back after a loud sound. "
                                      "Longer is easier to read.",
}


def param_help(module: Module | type[Module], param: Param) -> str:
    return param.help or HELP.get((module.type_name, param.name), "")


#: Hover help for the live read-outs, by read-out name.
READOUT_HELP: dict[str, str] = {
    "Peak": "Highest sample level recently, in dBFS (0 = digital maximum). Keep peaks under about -3 dBFS.",
    "RMS": "Average loudness. Speech usually sits 10-20 dB below its peaks.",
    "Pitch": "Fundamental frequency of the voice and the nearest note (with how many cents off). "
             "'-' when there is no clear pitch (silence, 's' sounds, noise).",
    "Brightness (centroid)": "Spectral centroid: the 'centre of gravity' of the spectrum. Higher = brighter or harsher voice.",
    "Low band": "Share of energy in 80-300 Hz (warmth, boom), relative to the whole signal.",
    "Mid band": "Share of energy in 300 Hz-3 kHz (body, intelligibility).",
    "Presence band": "Share of energy in 3-8 kHz (clarity, also harshness and 's' sounds).",
    "Air band": "Share of energy in 8-16 kHz (breath, sparkle).",
    "Gain reduction": "How much the module is turning the voice down right now.",
    "Reduction": "How much the 's' band is being turned down right now.",
    "Gate": "open: your voice passes. closed: the signal is lowered by the range.",
    "Gain": "Gain the gate applies right now (0 dB = fully open).",
    "Input level": "Voice level the auto gain measures (smoothed over about 0.3 s).",
    "Applied gain": "Gain the auto gain applies right now.",
}
