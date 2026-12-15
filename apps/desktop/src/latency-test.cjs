// LVE_LATENCY_TEST=1 electron . : starts the stream with the smallest buffers, prints the
// latencies Chromium reports, runs the click round-trip measurement 5 times, then quits.
module.exports = async function latencyTest(win) {
  const js = `(async () => {
    const e = globalThis.__lveEngine;
    const out = { runs: [] };
    // Prime permission so device labels are visible, then look for a virtual-cable loopback.
    const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach((t) => t.stop());
    const devs = await navigator.mediaDevices.enumerateDevices();
    const cableIn = devs.find((d) => d.kind === "audioinput" && /CABLE Output/i.test(d.label));
    const cableOut = devs.find((d) => d.kind === "audiooutput" && /CABLE Input/i.test(d.label));
    out.loopback = cableIn && cableOut ? "VB-Audio cable" : "default devices (acoustic)";
    out.devices = { input: cableIn ? cableIn.label : "default", output: cableOut ? cableOut.label : "default" };
    for (const latency of ["minimum", "interactive"]) {
      await e.start({ inputDeviceId: cableIn ? cableIn.deviceId : "default", outputDeviceId: cableOut ? cableOut.deviceId : "default", sampleRate: 48000, latency, inputChannel: 0 });
      await new Promise((r) => setTimeout(r, 1500));
      const rep = e.latency();
      const measured = [];
      for (let i = 0; i < 5; i++) { const r = await e.measureRoundTrip(); measured.push(r.ok ? +r.ms.toFixed(2) : null); await new Promise((r) => setTimeout(r, 300)); }
      const st = e.lastStatus;
      out.runs.push({ latency, sampleRate: e.ctx.sampleRate, reported: rep, measured, cpuLoad: st && st.cpuLoad, overruns: st && st.overruns, underruns: e.underruns() });
      await e.stop();
    }
    return JSON.stringify(out, null, 2);
  })()`;
  try {
    const result = await win.webContents.executeJavaScript(js, true);
    console.log("LATENCY_TEST_RESULT\n" + result);
  } catch (err) {
    console.log("LATENCY_TEST_ERROR " + err);
  }
};
