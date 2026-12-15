# Live Voice Enhancer

A desktop app that processes your microphone in real time through a chain of
effects you build yourself: add modules, drag them into order, switch them on
and off, and tweak every parameter while you talk. Output goes to any audio
device (headphones, or a virtual cable into OBS / Discord / a stream).

```
 mic ──► [module 1] ──► [module 2] ──► ... ──► [module N] ──► output device
          each one: enabled flag + its own parameters, editable live
```

GUI: PyQt6 with the shared `qt_ui_kit` (dark theme and widgets) from the
`tkinter-ui-kit` repo, added as a git submodule in `libs/tkinter-ui-kit`, the
same way as in track-to-something and Rekordbox-Collection-Manager.

## Web, desktop (Electron) and mobile (Expo) versions

The Python app above is kept as the reference. Beside it, an npm-workspaces monorepo:

```
packages/core   TypeScript DSP: the 14 modules, chain, presets (same JSON), offline render, WAV
apps/web        Vite + React + Mantine UI on an AudioWorklet engine (what Electron loads)
apps/desktop    Electron: serves apps/web/dist on app:// (never a remote URL), Popuri splash
apps/mobile     Expo 58 + react-native-audio-api, Redux Toolkit (needs a dev build, not Expo Go)
```

`@popuri/kit` (theme, splash, credits) is linked from `../popuri-kit`.

```bash
npm install
npm test                 # core tests, incl. golden outputs rendered by the Python engine
npm run dev:web          # http://127.0.0.1:47341
npm run desktop          # builds the web UI and starts Electron
npm run dist:desktop     # installer (electron-builder)
cd apps/mobile && npx expo run:android   # or run:ios (dev build)
```

The TS port is checked sample by sample against the Python engine: after changing the Python
DSP, regenerate the reference with `python packages/core/scripts/gen_fixtures.py`.

Latency check: `LVE_LATENCY_TEST=1 npx electron apps/desktop` (Electron) and
`python packages/core/scripts/measure_python_latency.py` (Python) measure the round trip through a
VB-Audio virtual cable loopback. The app's "Measure round trip" button does the same with any
loopback (cable, or speakers near the mic).

## Setup

```bash
cd ~/Projects/live-voice-enhancer
./setup_repo.sh                       # git init + UI kit submodule (one time)
sudo apt install libportaudio2        # Linux only, needed by sounddevice
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

`setup_repo.sh` runs:

```bash
git init
git submodule add https://github.com/CyrilGendarme/tk-ui-kit-popuri.git libs/tkinter-ui-kit
```

When cloning later: `git clone --recurse-submodules <repo>` or
`git submodule update --init`.

## Run

```bash
python app.py
```

1. Pick the **Input** (your mic) and **Output** (headphones, or a virtual cable).
   If the mic is on the second input of an audio interface, set **Mic channel** to 2.
2. Press **Start**. Talk: the input and output meters move.
3. Select a module in the chain to edit it on the right. Changes are heard immediately.
4. **Add** inserts the module chosen in the drop-down after the selected one.
   Drag rows (or use Up / Down) to reorder; untick a row to bypass that module.
5. **Save preset** / **Load preset** store the chain as JSON in `presets/`.
   The current chain is also saved on every change in `~/.live-voice-enhancer/last_chain.json`
   and restored at the next launch.

Use headphones: a mic feeding speakers in the same room will howl.

## Processing a file

**Process file…** (header) runs the current chain on a recording instead of the
mic and saves the result: pick the input (wav, flac, ogg, mp3, aiff), the output
(`<name>_processed.wav` by default; the extension picks wav / flac / ogg / mp3 / aiff),
then **Process**. The live stream is not affected and can keep running.

- Stereo files stay stereo: each channel goes through its own copy of the chain.
- **Tail** adds silence at the end so reverb and echo are not cut.
- **Remove the chain's delay** shifts the result back by what the pitch shifter
  adds, so it lines up with the original (e.g. under a video).
- **Normalize** sets the loudest peak to a level; otherwise a warning appears if
  the result clipped.
- Two players let you compare the original and the processed file.

The same is available from code: `src.engine.offline.render_file(chain.to_dict(), "in.wav", "out.wav")`.

## Latency (getting as close to real time as possible)

The **Latency** line (after Start) shows the full mic-to-output delay:
driver input buffer + driver output buffer + what the effects add.
Every module that delays the voice shows it in the chain, e.g. `Pitch -3.0 st (+10.0 ms)`.

To get it as low as possible:
1. **Block size 64** (1.3 ms at 48 kHz) or 128. Start the stream, talk for a minute:
   if **Dropouts** stays at 0 and **DSP load (worst)** stays well under 100 %, try
   the next step down. 32 works only on a fast, quiet machine.
2. **Driver buffer: minimum** (default) asks the driver for one block of buffering.
   Use `low` if you get dropouts even with bigger blocks.
3. **Linux devices:** the app sets `PIPEWIRE_LATENCY=<block>/<rate>` and
   `PULSE_LATENCY_MSEC` before opening the stream, so PipeWire/PulseAudio do not
   add their usual ~21 ms buffer. Pick the `pipewire` (or `pulse`) device, or a
   `hw:` device to bypass the sound server completely (then nothing else can use
   that card). Set those variables yourself to override.
4. **Sample rate:** keep it equal to the sound server / interface rate
   (usually 48000) so nothing has to resample.
5. **Pitch shifter window:** the only module that delays the voice (about half
   its window). 20 ms window = +10 ms. Go down to 10 ms for speech if the slight
   roughness is acceptable.
6. Reverb pre-delay, echo and doubler only delay the *wet* copy, not your voice.
7. Close CPU-heavy apps; the audio runs in Python, so a busy machine causes dropouts first.

What the app does for you while streaming: lowers Python's GIL switch interval
to 0.5 ms (the GUI thread can no longer hold the audio thread for 5 ms), freezes
the garbage collector's start-up objects and raises its thresholds (no
collection pauses in the callback), builds every module's buffers before the
first callback, and turns off PortAudio clipping and dithering.

### Sending the voice to OBS, Discord, a stream

Pick a virtual device as **Output** and select it as the mic in the other app:
- Linux (PipeWire / PulseAudio): `pactl load-module module-null-sink sink_name=voice`
  then choose "Monitor of voice" as the input in OBS.
- Windows: VB-Audio Virtual Cable ("CABLE Input" here, "CABLE Output" in OBS).

## Modules

| Module | Category | What it does |
|---|---|---|
| Gain | Dynamics | Volume change, polarity invert |
| Noise gate | Dynamics | Mutes background noise between phrases (threshold, range, attack, hold, release) |
| Compressor | Dynamics | Evens out the level (threshold, ratio, knee, attack, release, make-up) |
| De-esser | Dynamics | Turns down harsh "s" sounds only; "Listen to band" to tune it |
| Auto gain (AGC) | Dynamics | Analysis-driven level rider toward a target loudness, ignores silence |
| Limiter | Dynamics | Last stage: keeps peaks under the ceiling |
| EQ / Filter | Filter | One band: peak, low/high shelf, high/low-pass, band-pass, notch |
| Saturation | Character | Soft tape-like warmth (drive, tone, mix) |
| Robot (ring mod) | Character | Metallic robot voice |
| Pitch shifter | Pitch | -12 to +12 semitones, low latency |
| Doubler / chorus | Time | Thicker voice from a wobbling delayed copy |
| Echo / delay | Time | Repeats with feedback and tone |
| Reverb | Time | Room ambience (Freeverb-style) with pre-delay |
| Analyzer | Analysis | Pass-through: peak/RMS level, pitch and note, brightness, band energies |

Presets in `presets/`: `clean_voice` (default), `radio_voice`, `deep_voice`, `robot`.

Ideas taken from the other projects:
- Biquad filters, dynamic EQ / de-esser and the "effect chain of stream processors"
  pattern: `Projects/Voice-Enhancer` and the `to_33rpm/audio_enhancer` in
  Rekordbox-Collection-Manager (offline file rendering; this app is the live version).
- Live analysis (levels, bands relative to a peak, one real-time thread and
  heavier analysis off that thread): `Projects/track-to-something`.
- Analysis features driving effect parameters: `Projects/audio-analysis-data-to-moshpro-effects`
  (here in a simple form: the Auto gain module).

## Code layout

```
app.py                      entry point
src/dsp/params.py           Param: how a module describes a setting (the GUI builds controls from it)
src/dsp/base.py             Module base class (thread-safe set_param, process, readouts)
src/dsp/filters.py          biquads + EQ / Filter
src/dsp/dynamics.py         gain, gate, compressor, limiter, de-esser, auto gain
src/dsp/time_based.py       delay, reverb, doubler
src/dsp/pitch.py            pitch shifter
src/dsp/character.py        saturation, ring modulator
src/dsp/analysis.py         analyzer + pitch detection
src/dsp/registry.py         list of module types shown in the GUI
src/engine/chain.py         the chain (lock-free swaps, presets)
src/engine/audio_engine.py  sounddevice duplex stream
src/engine/offline.py       apply the chain to a file
src/gui/                    PyQt6 + qt_ui_kit window
tests/                      pytest (DSP, chain, engine callback, GUI offscreen)
```

### Adding a module

1. Subclass `Module` with `type_name`, `display_name`, `category`, `description`
   and `PARAMS` (use `fparam`, `bparam`, `cparam`).
2. Implement `configure(params)` (compute coefficients), `reset()` (clear state)
   and `process_block(block)` (mono float64 array in, same length out).
   Optionally `readouts()` for live values in the GUI.
3. Add the class to `MODULE_TYPES` in `src/dsp/registry.py`.

The GUI, presets and tests (`tests/test_dsp.py` runs every registered module)
pick it up automatically.

## Tests

```bash
pytest -q
```

The GUI test runs offscreen and is skipped if PyQt6 or the kit is missing.

## Notes and limits

- Audio is processed in mono (one mic) and copied to every output channel.
- The pitch shifter is the low-latency delay-line type: a little warble on big
  shifts, and formants move with the pitch.
- The limiter has no look-ahead; a hard clip at the ceiling catches what gets through.
- CPU for all 14 modules at once, measured in a test container at 48 kHz:
  about 210 us per callback, i.e. 16 % of the time budget at 64-sample blocks,
  9 % at 128. A typical voice chain (8 modules) is roughly half of that.

### Desktop audio engines

The desktop app has two engines, picked in the Audio panel:

- **Native (low latency)**: RtAudio (prebuilt `audify` N-API binary, no compiler needed) in a worker
  thread of the Electron main process, running the same `@lve/core` chain. Drivers: ASIO (when an ASIO
  driver is installed), WASAPI (shared or exclusive) and DirectSound, with a buffer size from 32 to 512.
- **Browser (Web Audio)**: Chromium's AudioWorklet, the same engine as the web build.

Measured round trip through a VB-Audio cable loopback (`LVE_LATENCY_TEST=1 npm run desktop`):
Web Audio ~90 ms, native WASAPI 128 ~107 ms (exclusive ~104 ms). The cable itself is the bottleneck in
that setup, so judge the real numbers with an audio interface and its ASIO driver.
