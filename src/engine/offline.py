"""Apply the effect chain to an audio file instead of the live stream.

The live chain is not touched: the file is processed by fresh copies of its
modules (same types, settings and enabled flags), one copy per channel, so a
stereo file stays stereo. Block-based like the live path, so the result
sounds the same as live, just without real-time limits.
"""

from __future__ import annotations

import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

import numpy as np

from .chain import Chain

#: Extensions soundfile (libsndfile) can write; reading also accepts aiff, mp3...
OUTPUT_FORMATS = {".wav": "PCM_24", ".flac": "PCM_24", ".ogg": "VORBIS", ".mp3": "MPEG_LAYER_III", ".aiff": "PCM_24"}
INPUT_FILTER = "Audio files (*.wav *.flac *.ogg *.mp3 *.aiff *.aif)"
RENDER_BLOCK = 1024


class RenderCancelled(Exception):
    pass


@dataclass
class RenderOptions:
    #: Seconds of silence appended so reverb / echo tails are not cut.
    tail_s: float = 2.0
    #: Remove the delay the chain adds (pitch shifter) so the output lines up with the input.
    compensate_latency: bool = True
    #: Scale the result so its peak is at this level (dBFS); None keeps the level.
    normalize_dbfs: float | None = None


@dataclass(frozen=True)
class RenderResult:
    output_path: Path
    sample_rate: int
    channels: int
    duration_s: float
    peak_dbfs: float
    clipped: bool


def default_output_path(input_path: Path) -> Path:
    return input_path.with_name(f"{input_path.stem}_processed.wav")


def process_array(chain_data: dict[str, Any], audio: np.ndarray, sample_rate: int,
                  options: RenderOptions | None = None,
                  progress: Callable[[float], None] | None = None,
                  cancel: threading.Event | None = None) -> np.ndarray:
    """Run `audio` (samples,) or (samples, channels) through copies of the chain described by `chain_data`."""
    options = options or RenderOptions()
    work = np.asarray(audio, dtype=np.float64)
    mono_in = work.ndim == 1
    if mono_in:
        work = work[:, None]
    n, channels = work.shape

    chains = []
    for _ in range(channels):
        chain = Chain()
        chain.sample_rate = sample_rate
        chain.load_dict(chain_data)
        chains.append(chain)
    latency = int(round(chains[0].latency_samples())) if options.compensate_latency else 0
    tail = int(options.tail_s * sample_rate)
    padded = np.concatenate([work, np.zeros((tail + latency, channels))])
    out = np.empty_like(padded)

    total = padded.shape[0]
    for start in range(0, total, RENDER_BLOCK):
        if cancel is not None and cancel.is_set():
            raise RenderCancelled()
        end = min(start + RENDER_BLOCK, total)
        for c, chain in enumerate(chains):
            out[start:end, c] = chain.process(padded[start:end, c])
        if progress is not None and (start // RENDER_BLOCK) % 32 == 0:
            progress(end / total)
    if progress is not None:
        progress(1.0)

    out = out[latency:]
    if options.normalize_dbfs is not None:
        peak = float(np.max(np.abs(out))) if out.size else 0.0
        if peak > 0:
            out *= 10 ** (options.normalize_dbfs / 20.0) / peak
    return out[:, 0] if mono_in else out


def render_file(chain_data: dict[str, Any], input_path: Path, output_path: Path,
                options: RenderOptions | None = None,
                progress: Callable[[float], None] | None = None,
                cancel: threading.Event | None = None) -> RenderResult:
    import soundfile as sf

    input_path, output_path = Path(input_path), Path(output_path)
    ext = output_path.suffix.lower()
    if ext not in OUTPUT_FORMATS:
        raise ValueError(f"Unsupported output format {ext!r}; use one of {', '.join(OUTPUT_FORMATS)}")
    if output_path.resolve() == input_path.resolve():
        raise ValueError("Choose an output file different from the input file")

    audio, sample_rate = sf.read(str(input_path), dtype="float64", always_2d=True)
    processed = process_array(chain_data, audio, sample_rate, options, progress, cancel)
    peak = float(np.max(np.abs(processed))) if processed.size else 0.0
    clipped = peak > 1.0
    output_path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(output_path), np.clip(processed, -1.0, 1.0), sample_rate, subtype=OUTPUT_FORMATS[ext])
    return RenderResult(
        output_path=output_path,
        sample_rate=int(sample_rate),
        channels=processed.shape[1],
        duration_s=processed.shape[0] / sample_rate,
        peak_dbfs=20 * np.log10(peak) if peak > 0 else -float("inf"),
        clipped=clipped,
    )
