/** Circular buffer with fractional read-back (port of time_based._Ring, per sample). */
export class Ring {
  readonly buf: Float64Array;
  /** Next write index. */
  pos = 0;

  constructor(size: number) {
    this.buf = new Float64Array(size);
  }

  write(x: number): void {
    this.buf[this.pos] = x;
    this.pos = this.pos + 1 === this.buf.length ? 0 : this.pos + 1;
  }

  /** Sample written `delay` samples before the last written one (integer delay). */
  tap(delay: number): number {
    const size = this.buf.length;
    let i = this.pos - 1 - delay;
    i %= size;
    if (i < 0) i += size;
    return this.buf[i];
  }

  /** Same as `tap` for a fractional delay (linear interpolation). */
  readBack(delay: number): number {
    const size = this.buf.length;
    const where = this.pos - 1 - delay;
    const fl = Math.floor(where);
    const frac = where - fl;
    let i0 = fl % size;
    if (i0 < 0) i0 += size;
    const i1 = i0 + 1 === size ? 0 : i0 + 1;
    const a = this.buf[i0];
    return a + (this.buf[i1] - a) * frac;
  }

  /** Value that sits `delay` samples before the next write position (read before writing). */
  ahead(delay: number): number {
    const size = this.buf.length;
    let i = (this.pos - delay) % size;
    if (i < 0) i += size;
    return this.buf[i];
  }
}
