// LVE_LATENCY_TEST=1 electron . : starts the stream with the smallest buffers, prints the
// latencies Chromium reports, runs the click round-trip measurement 5 times, then quits.
module.exports = async function latencyTest(win) {
  const js = `(async () => { try {
    const e = globalThis.__lveEngine;
    const out = { runs: [] };
    // Prime permission so device labels are visible, then look for a virtual-cable loopback.
    const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach((t) => t.stop());
    const devs = await navigator.mediaDevices.enumerateDevices();
    const cableIn = devs.find((d) => d.kind === "audioinput" && /CABLE Output/i.test(d.label));
    const cableOut = devs.find((d) => d.kind === "audiooutput" && /CABLE Input/i.test(d.label));
    out.loopback = cableIn && cableOut ? "VB-Audio cable" : "default devices (acoustic)";
    out.devices = { input: cableIn ? cableIn.label : "default", output: cableOut ? cableOut.label : "default" };
    const base = { inputDeviceId: cableIn ? cableIn.deviceId : "default", outputDeviceId: cableOut ? cableOut.deviceId : "default", sampleRate: 48000, inputChannel: 0, backend: "browser", nativeApi: "WASAPI", nativeInputId: -1, nativeOutputId: -1, frames: 128, exclusive: false };
    const lists = await e.listNative();
    const nid = (api, re, kind) => { const a = lists.find((l) => l.api === api); const d = a && a.devices.find((d) => re.test(d.name) && d[kind] > 0); return d ? d.id : -1; };
    out.nativeApis = lists.map((l) => l.api + ":" + l.devices.length);
    const configs = [
      { label: "browser minimum", latency: "minimum" },
      ...["WASAPI", "DS"].flatMap((api) => [64, 128, 256].map((frames) => ({ label: "native " + api + " " + frames, backend: "native", nativeApi: api, frames,
        nativeInputId: nid(api, /CABLE Output/i, "inputs"), nativeOutputId: nid(api, /CABLE Input \\(/i, "outputs") }))),
      { label: "native WASAPI 128 exclusive", backend: "native", nativeApi: "WASAPI", frames: 128, exclusive: true,
        nativeInputId: nid("WASAPI", /CABLE Output/i, "inputs"), nativeOutputId: nid("WASAPI", /CABLE Input \\(/i, "outputs") },
    ];
    for (const cfg of configs) {
      try { await e.start({ ...base, latency: "minimum", ...cfg }); } catch (err) { out.runs.push({ label: cfg.label, error: String(err) }); continue; }
      await new Promise((r) => setTimeout(r, 1500));
      const rep = e.latency();
      const measured = [];
      for (let i = 0; i < 5; i++) { const r = await e.measureRoundTrip(); measured.push(r.ok ? +r.ms.toFixed(2) : null); await new Promise((r) => setTimeout(r, 300)); }
      const st = e.lastStatus;
      // Exercise a real chain for the native run too.
      out.runs.push({ label: cfg.label, backend: e.backend, reported: rep && +rep.totalMs.toFixed(1), measured, cpuLoad: st && st.cpuLoad, overruns: st && st.overruns, underruns: e.underruns() });
      await e.stop();
    }
    return JSON.stringify(out, null, 2);
  } catch (err) { return 'THROWN ' + (err && err.stack || err); } })()`;
  try {
    const result = await win.webContents.executeJavaScript(js, true);
    console.log("LATENCY_TEST_RESULT\n" + result);
  } catch (err) {
    console.log("LATENCY_TEST_ERROR " + err);
  }
};
