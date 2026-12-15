/** Minimal WAV codec: write PCM 16/24-bit or float32, read PCM 8/16/24/32 and float32/64. */

export function encodeWav(channels: Float32Array[], sampleRate: number, bits: 16 | 24 | 32 = 24): Uint8Array {
  const nch = channels.length;
  const n = channels[0]?.length ?? 0;
  const bytes = bits / 8;
  const dataSize = n * nch * bytes;
  const buf = new ArrayBuffer(44 + dataSize);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + dataSize, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, bits === 32 ? 3 : 1, true); // 3 = IEEE float
  v.setUint16(22, nch, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * nch * bytes, true);
  v.setUint16(32, nch * bytes, true);
  v.setUint16(34, bits, true);
  str(36, "data");
  v.setUint32(40, dataSize, true);
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < nch; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i]));
      if (bits === 32) v.setFloat32(o, s, true);
      else if (bits === 16) v.setInt16(o, Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), true);
      else {
        const x = Math.round(s < 0 ? s * 0x800000 : s * 0x7fffff);
        v.setUint8(o, x & 0xff);
        v.setUint8(o + 1, (x >> 8) & 0xff);
        v.setUint8(o + 2, (x >> 16) & 0xff);
      }
      o += bytes;
    }
  }
  return new Uint8Array(buf);
}

export function decodeWav(data: ArrayBuffer | Uint8Array): { channels: Float32Array[]; sampleRate: number } {
  const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const tag = (o: number) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("Not a WAV file");
  let o = 12, fmt = 1, nch = 1, sr = 44100, bits = 16;
  let dataOff = -1, dataLen = 0;
  while (o + 8 <= u8.length) {
    const id = tag(o), len = v.getUint32(o + 4, true);
    if (id === "fmt ") {
      fmt = v.getUint16(o + 8, true);
      nch = v.getUint16(o + 10, true);
      sr = v.getUint32(o + 12, true);
      bits = v.getUint16(o + 22, true);
      if (fmt === 0xfffe) fmt = v.getUint16(o + 32, true); // WAVE_FORMAT_EXTENSIBLE sub-format
    } else if (id === "data") {
      dataOff = o + 8;
      dataLen = Math.min(len, u8.length - dataOff);
      break;
    }
    o += 8 + len + (len & 1);
  }
  if (dataOff < 0) throw new Error("WAV has no data chunk");
  const bps = bits / 8;
  const n = Math.floor(dataLen / (bps * nch));
  const channels = Array.from({ length: nch }, () => new Float32Array(n));
  let p = dataOff;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < nch; c++) {
      let s: number;
      if (fmt === 3) s = bits === 64 ? v.getFloat64(p, true) : v.getFloat32(p, true);
      else if (bits === 8) s = (u8[p] - 128) / 128;
      else if (bits === 16) s = v.getInt16(p, true) / 32768;
      else if (bits === 24) s = ((u8[p] | (u8[p + 1] << 8) | (u8[p + 2] << 16)) << 8 >> 8) / 8388608;
      else s = v.getInt32(p, true) / 2147483648;
      channels[c][i] = s;
      p += bps;
    }
  }
  return { channels, sampleRate: sr };
}
