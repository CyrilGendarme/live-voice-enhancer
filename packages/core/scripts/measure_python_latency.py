"""Electrical round-trip latency of the Python engine through a virtual cable loopback.

Plays a click on the "CABLE Input" playback device and times its return on "CABLE Output"
(VB-Audio Virtual Cable), with the same sounddevice settings as src/engine/audio_engine.py.
Usage: python packages/core/scripts/measure_python_latency.py
"""
import time

import numpy as np
import sounddevice as sd

SR = 48_000


def find(hostapi: int, needle: str, kind: str) -> int | None:
    for i, d in enumerate(sd.query_devices()):
        if d["hostapi"] == hostapi and needle.lower() in d["name"].lower() and d[f"max_{kind}_channels"] > 0:
            return i
    return None


def measure(hostapi_name: str, block: int, runs: int = 3) -> list[float | None]:
    h = [i for i, h in enumerate(sd.query_hostapis()) if h["name"] == hostapi_name][0]
    dev_in, dev_out = find(h, "CABLE Output", "input"), find(h, "CABLE Input", "output")
    if dev_in is None or dev_out is None:
        raise RuntimeError("VB-Audio cable not found")
    results = []
    for _ in range(runs):
        state = {"n": 0, "sent": None, "hit": None}

        def cb(indata, outdata, frames, t, status):
            outdata.fill(0)
            n = state["n"]
            if state["sent"] is None and n >= SR * 0.3:
                outdata[: min(frames, 96), :] = 0.8
                state["sent"] = n
            elif state["sent"] is not None and state["hit"] is None:
                idx = np.flatnonzero(np.abs(indata[:, 0]) > 0.2)
                if idx.size:
                    state["hit"] = n + int(idx[0])
            state["n"] = n + frames

        with sd.Stream(device=(dev_in, dev_out), samplerate=SR, blocksize=block, channels=(1, 2),
                       dtype="float32", latency=block / SR, callback=cb) as st:
            reported = [round(x * 1000, 1) for x in st.latency]
            time.sleep(3.0)
        results.append(round((state["hit"] - state["sent"]) / SR * 1000, 2) if state["hit"] else None)
    print(f"{hostapi_name:15s} block {block:4d}: reported in/out {reported} ms, measured round trip {results} ms")
    return results


if __name__ == "__main__":
    for api in ("MME", "Windows DirectSound", "Windows WASAPI"):
        for block in (64, 256):
            try:
                measure(api, block)
            except Exception as e:  # noqa: BLE001
                print(api, block, "error:", e)
