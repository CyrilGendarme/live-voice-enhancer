"""Audio device listing (sounddevice / PortAudio)."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Device:
    index: int
    name: str
    host_api: str
    max_input: int
    max_output: int
    default_rate: int

    def label(self) -> str:
        return f"{self.name}  [{self.host_api}]"


def list_devices() -> tuple[list[Device], list[Device], int | None, int | None]:
    """Returns (inputs, outputs, default input index, default output index)."""
    import sounddevice as sd

    host_apis = [api["name"] for api in sd.query_hostapis()]
    inputs: list[Device] = []
    outputs: list[Device] = []
    for i, info in enumerate(sd.query_devices()):
        device = Device(
            index=i,
            name=info["name"],
            host_api=host_apis[info["hostapi"]],
            max_input=int(info["max_input_channels"]),
            max_output=int(info["max_output_channels"]),
            default_rate=int(info["default_samplerate"]),
        )
        if device.max_input > 0:
            inputs.append(device)
        if device.max_output > 0:
            outputs.append(device)
    default_in, default_out = sd.default.device
    return (inputs, outputs,
            default_in if isinstance(default_in, int) and default_in >= 0 else None,
            default_out if isinstance(default_out, int) and default_out >= 0 else None)
