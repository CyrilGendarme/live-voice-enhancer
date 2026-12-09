"""Level-driven modules: gain, noise gate, compressor, limiter, de-esser, auto gain.

Envelopes run at a control rate (one value per CONTROL_FRAME samples) and the
resulting gain is interpolated back to audio rate. This keeps the per-sample
Python loop out of the audio callback (a few thousand iterations per second
instead of 48 000) without audible zipper noise.
"""

from __future__ import annotations

from typing import Any

import numpy as np

from .base import Module, db_to_lin, lin_to_db, time_coeff
from .filters import Biquad, biquad_coefficients
from .params import bparam, fparam

CONTROL_FRAME = 16
_EPS = 1e-12


def frame_levels(block: np.ndarray, mode: str = "peak") -> np.ndarray:
    """Per-frame peak or RMS (linear) of `block`, CONTROL_FRAME samples per frame."""
    n = block.size
    frames = -(-n // CONTROL_FRAME)
    if n == frames * CONTROL_FRAME:  # usual case (block sizes are powers of two): no copy
        shaped = block.reshape(frames, CONTROL_FRAME)
    else:
        padded = np.zeros(frames * CONTROL_FRAME)
        padded[:n] = block
        shaped = padded.reshape(frames, CONTROL_FRAME)
    if mode == "rms":
        return np.sqrt(np.mean(shaped * shaped, axis=1))
    return np.max(np.abs(shaped), axis=1)


_POSITIONS = np.arange(1, 1 << 16, dtype=np.float64)  # 1, 2, 3... (reused, never reallocated)
_FRAME_ENDS = np.arange(0, 1 << 16, CONTROL_FRAME, dtype=np.float64)  # 0, 16, 32...


def expand_gain(frame_gain: np.ndarray, n: int, previous: float) -> np.ndarray:
    """Linear gain per sample from one gain per frame, ramping from `previous`."""
    frames = frame_gain.size
    xp = _FRAME_ENDS[:frames + 1].copy()
    xp[-1] = min(xp[-1], n)
    fp = np.empty(frames + 1)
    fp[0] = previous
    fp[1:] = frame_gain
    return np.interp(_POSITIONS[:n], xp, fp)


class _ControlRate:
    """Helper for attack/release coefficients at control rate."""

    def __init__(self) -> None:
        self.attack = 0.0
        self.release = 0.0

    def set(self, sample_rate: int, attack_ms: float, release_ms: float) -> None:
        rate = sample_rate / CONTROL_FRAME
        self.attack = time_coeff(attack_ms, rate)
        self.release = time_coeff(release_ms, rate)


def _compressor_gain_db(level_db: np.ndarray, threshold: float, ratio: float, knee: float) -> np.ndarray:
    """Gain reduction in dB (positive numbers) of a soft-knee compressor."""
    slope = 1.0 - 1.0 / ratio if np.isfinite(ratio) else 1.0
    over = level_db - threshold
    gr = np.where(over > 0.0, over * slope, 0.0)
    if knee > 0.0:
        in_knee = np.abs(over) <= knee / 2.0
        gr = np.where(in_knee, slope * (over + knee / 2.0) ** 2 / (2.0 * knee), gr)
        gr = np.where(over < -knee / 2.0, 0.0, gr)
    return gr


class Gain(Module):
    type_name = "gain"
    display_name = "Gain"
    category = "Dynamics"
    description = "Plain volume change. Put one at the start to set the input level."
    PARAMS = (
        fparam("gain_db", "Gain", 0.0, -40.0, 30.0, "dB", decimals=1),
        bparam("invert", "Invert polarity", False),
    )

    def title(self) -> str:
        return f"Gain {self.params['gain_db']:+.1f} dB"

    def configure(self, params: dict[str, Any]) -> None:
        self._target = db_to_lin(params["gain_db"]) * (-1.0 if params["invert"] else 1.0)

    def reset(self) -> None:
        self._current = None

    def process_block(self, block: np.ndarray) -> np.ndarray:
        if self._current is None:
            self._current = self._target
        ramp = np.linspace(self._current, self._target, block.size + 1)[1:]
        self._current = self._target
        return block * ramp


class NoiseGate(Module):
    type_name = "noise_gate"
    display_name = "Noise gate"
    category = "Dynamics"
    description = "Mutes (or lowers) the signal between phrases to remove background noise and hiss."
    PARAMS = (
        fparam("threshold_db", "Threshold", -50.0, -90.0, 0.0, "dBFS", decimals=1),
        fparam("range_db", "Range", 40.0, 0.0, 90.0, "dB", decimals=1,
               help="How much the gate lowers the signal when closed."),
        fparam("attack_ms", "Attack", 2.0, 0.1, 50.0, "ms", log=True, decimals=1),
        fparam("hold_ms", "Hold", 80.0, 0.0, 500.0, "ms", decimals=0),
        fparam("release_ms", "Release", 120.0, 5.0, 1000.0, "ms", log=True, decimals=0),
    )

    def configure(self, p: dict[str, Any]) -> None:
        self._open_thr = p["threshold_db"]
        self._close_thr = p["threshold_db"] - 4.0  # hysteresis
        self._floor = db_to_lin(-p["range_db"])
        self._coeffs = _ControlRate()
        self._coeffs.set(self.sample_rate, p["attack_ms"], p["release_ms"])
        self._hold_frames = int(p["hold_ms"] / 1000.0 * self.sample_rate / CONTROL_FRAME)

    def reset(self) -> None:
        self._gain = 0.0
        self._open = False
        self._hold = 0
        self.last_gain_db = -120.0

    def process_block(self, block: np.ndarray) -> np.ndarray:
        levels_db = 20.0 * np.log10(frame_levels(block, "rms") + _EPS)
        gains = np.empty(levels_db.size)
        g, is_open, hold = self._gain, self._open, self._hold
        att, rel, floor = self._coeffs.attack, self._coeffs.release, self._floor
        for i, level in enumerate(levels_db):
            if level >= self._open_thr:
                is_open, hold = True, self._hold_frames
            elif level < self._close_thr:
                if hold > 0:
                    hold -= 1
                else:
                    is_open = False
            target = 1.0 if is_open else floor
            c = att if target > g else rel
            g = c * g + (1.0 - c) * target
            gains[i] = g
        previous = self._gain
        self._gain, self._open, self._hold = g, is_open, hold
        self.last_gain_db = lin_to_db(g)
        return block * expand_gain(gains, block.size, previous)

    def readouts(self) -> dict[str, str]:
        return {"Gate": "open" if self._open else "closed",
                "Gain": f"{self.last_gain_db:.1f} dB"}


class Compressor(Module):
    type_name = "compressor"
    display_name = "Compressor"
    category = "Dynamics"
    description = "Evens out the voice level: loud parts are turned down, then make-up gain brings everything up."
    PARAMS = (
        fparam("threshold_db", "Threshold", -20.0, -60.0, 0.0, "dBFS", decimals=1),
        fparam("ratio", "Ratio", 3.0, 1.0, 20.0, ":1", log=True, decimals=1),
        fparam("knee_db", "Knee", 6.0, 0.0, 24.0, "dB", decimals=1),
        fparam("attack_ms", "Attack", 5.0, 0.1, 100.0, "ms", log=True, decimals=1),
        fparam("release_ms", "Release", 120.0, 10.0, 1000.0, "ms", log=True, decimals=0),
        fparam("makeup_db", "Make-up gain", 4.0, 0.0, 30.0, "dB", decimals=1),
    )

    def title(self) -> str:
        p = self.params
        return f"{self.display_name} {p['ratio']:.1f}:1 @ {p['threshold_db']:.0f} dB"

    def _ratio(self, p: dict[str, Any]) -> float:
        return p["ratio"]

    def configure(self, p: dict[str, Any]) -> None:
        self._thr = p["threshold_db"]
        self._knee = p["knee_db"]
        self._r = self._ratio(p)
        self._coeffs = _ControlRate()
        self._coeffs.set(self.sample_rate, p["attack_ms"], p["release_ms"])
        self._makeup = db_to_lin(p["makeup_db"])

    def reset(self) -> None:
        self._gr = 0.0
        self._prev_gain = 1.0
        self.last_gr_db = 0.0

    def process_block(self, block: np.ndarray) -> np.ndarray:
        levels_db = 20.0 * np.log10(frame_levels(block, "peak") + _EPS)
        target = _compressor_gain_db(levels_db, self._thr, self._r, self._knee)
        smoothed = np.empty(target.size)
        gr, att, rel = self._gr, self._coeffs.attack, self._coeffs.release
        for i, t in enumerate(target):
            c = att if t > gr else rel
            gr = c * gr + (1.0 - c) * t
            smoothed[i] = gr
        self._gr = gr
        self.last_gr_db = gr
        frame_gain = 10.0 ** (-smoothed / 20.0) * self._makeup
        gain = expand_gain(frame_gain, block.size, self._prev_gain)
        self._prev_gain = float(frame_gain[-1])
        return block * gain

    def readouts(self) -> dict[str, str]:
        return {"Gain reduction": f"{self.last_gr_db:.1f} dB"}


class Limiter(Compressor):
    type_name = "limiter"
    display_name = "Limiter"
    description = "Last safety stage: stops peaks from going over the ceiling (no clipping on the stream)."
    PARAMS = (
        fparam("threshold_db", "Threshold", -6.0, -30.0, 0.0, "dBFS", decimals=1),
        fparam("ceiling_db", "Ceiling", -1.0, -12.0, 0.0, "dBFS", decimals=1),
        fparam("attack_ms", "Attack", 0.5, 0.1, 10.0, "ms", log=True, decimals=1),
        fparam("release_ms", "Release", 80.0, 10.0, 1000.0, "ms", log=True, decimals=0),
    )

    def title(self) -> str:
        return f"Limiter @ {self.params['ceiling_db']:.1f} dB"

    def configure(self, p: dict[str, Any]) -> None:
        super().configure({**p, "ratio": float("inf"), "knee_db": 0.0,
                           "makeup_db": p["ceiling_db"] - p["threshold_db"]})
        self._ceiling = db_to_lin(p["ceiling_db"])

    def _ratio(self, p: dict[str, Any]) -> float:
        return float("inf")

    def process_block(self, block: np.ndarray) -> np.ndarray:
        # No look-ahead, so the fastest transients can still poke through:
        # a hard clip at the ceiling catches them.
        return np.clip(super().process_block(block), -self._ceiling, self._ceiling)


class DeEsser(Module):
    type_name = "de_esser"
    display_name = "De-esser"
    category = "Dynamics"
    description = (
        "Turns down harsh 's' and 't' sounds only. Tick 'Listen to band' to hear what it "
        "detects, move the frequency to the harshest spot, then lower the threshold."
    )
    PARAMS = (
        fparam("freq", "Frequency", 6500.0, 2000.0, 12000.0, "Hz", log=True, decimals=0),
        fparam("q", "Q", 2.0, 0.5, 8.0, decimals=2),
        fparam("threshold_db", "Threshold", -30.0, -60.0, 0.0, "dBFS", decimals=1),
        fparam("max_reduction_db", "Max reduction", 9.0, 0.0, 24.0, "dB", decimals=1),
        fparam("attack_ms", "Attack", 1.0, 0.1, 20.0, "ms", log=True, decimals=1),
        fparam("release_ms", "Release", 80.0, 10.0, 500.0, "ms", log=True, decimals=0),
        bparam("listen", "Listen to band", False),
    )

    def __init__(self, **values: Any) -> None:
        super().__init__(**values)
        self._band = Biquad()

    def configure(self, p: dict[str, Any]) -> None:
        self._band.set(*biquad_coefficients("band-pass", self.sample_rate, p["freq"], p["q"]))
        self._thr = p["threshold_db"]
        self._max = p["max_reduction_db"]
        self._coeffs = _ControlRate()
        self._coeffs.set(self.sample_rate, p["attack_ms"], p["release_ms"])
        self._listen = p["listen"]

    def reset(self) -> None:
        self._band.reset()
        self._gr = 0.0
        self._prev_gain = 1.0

    def process_block(self, block: np.ndarray) -> np.ndarray:
        band = self._band(block)
        levels_db = 20.0 * np.log10(frame_levels(band, "peak") + _EPS)
        target = np.clip((levels_db - self._thr) * 0.75, 0.0, self._max)
        smoothed = np.empty(target.size)
        gr, att, rel = self._gr, self._coeffs.attack, self._coeffs.release
        for i, t in enumerate(target):
            c = att if t > gr else rel
            gr = c * gr + (1.0 - c) * t
            smoothed[i] = gr
        self._gr = gr
        frame_gain = 10.0 ** (-smoothed / 20.0)
        gain = expand_gain(frame_gain, block.size, self._prev_gain)
        self._prev_gain = float(frame_gain[-1])
        if self._listen:
            return band
        return block - (1.0 - gain) * band

    def readouts(self) -> dict[str, str]:
        return {"Reduction": f"{self._gr:.1f} dB"}


class AutoGain(Module):
    type_name = "auto_gain"
    display_name = "Auto gain (AGC)"
    category = "Dynamics"
    description = (
        "Analysis-driven level rider: measures the voice level and slowly moves the gain "
        "toward the target. Stops adjusting below the noise floor so silence is not boosted."
    )
    PARAMS = (
        fparam("target_db", "Target level", -20.0, -40.0, -6.0, "dBFS RMS", decimals=1),
        fparam("max_gain_db", "Max boost", 18.0, 0.0, 40.0, "dB", decimals=1),
        fparam("max_cut_db", "Max cut", 12.0, 0.0, 40.0, "dB", decimals=1),
        fparam("noise_floor_db", "Noise floor", -55.0, -90.0, -20.0, "dBFS", decimals=1),
        fparam("speed_ms", "Speed", 1500.0, 100.0, 10000.0, "ms", log=True, decimals=0),
    )

    def configure(self, p: dict[str, Any]) -> None:
        self._p = p
        rate = self.sample_rate / CONTROL_FRAME
        self._level_coeff = time_coeff(300.0, rate)
        self._gain_coeff = time_coeff(p["speed_ms"], rate)

    def reset(self) -> None:
        self._level_ms = 0.0
        self._gain_db = 0.0
        self._prev_gain = 1.0

    def process_block(self, block: np.ndarray) -> np.ndarray:
        p = self._p
        levels = frame_levels(block, "rms")
        gains = np.empty(levels.size)
        lvl, g = self._level_ms, self._gain_db
        lc, gc = self._level_coeff, self._gain_coeff
        floor = p["noise_floor_db"]
        for i, level in enumerate(levels):
            lvl = lc * lvl + (1.0 - lc) * level * level
            level_db = 10.0 * np.log10(lvl + _EPS)
            if level_db > floor:
                wanted = min(max(p["target_db"] - level_db, -p["max_cut_db"]), p["max_gain_db"])
                g = gc * g + (1.0 - gc) * wanted
            gains[i] = g
        self._level_ms, self._gain_db = lvl, g
        frame_gain = 10.0 ** (gains / 20.0)
        out = block * expand_gain(frame_gain, block.size, self._prev_gain)
        self._prev_gain = float(frame_gain[-1])
        return out

    def readouts(self) -> dict[str, str]:
        return {"Input level": f"{10.0 * np.log10(self._level_ms + _EPS):.1f} dBFS",
                "Applied gain": f"{self._gain_db:+.1f} dB"}
