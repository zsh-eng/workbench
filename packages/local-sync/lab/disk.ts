import type { Disk } from "../src/opfs/log.js";

/** A crash can retain a prefix, including an entire unacknowledged frame. */
export class PowerLoss extends Error {}
export class SimDisk implements Disk {
  data = new Uint8Array(1024);
  size = 0;
  durableSize = 0;
  close() {}
  budget = Infinity;
  chunk = Infinity;
  failFlush = false;
  getSize() {
    return this.size;
  }
  truncate(size: number) {
    this.size = size;
  }
  flush() {
    if (this.failFlush && this.size !== this.durableSize) {
      this.failFlush = false;
      throw new PowerLoss();
    }
    this.durableSize = this.size;
  }
  read(bytes: Uint8Array, { at }: { at: number }) {
    const count = Math.min(bytes.length, this.chunk, this.size - at);
    bytes.set(this.data.subarray(at, at + count));
    return count;
  }
  write(bytes: Uint8Array, { at }: { at: number }) {
    if (this.budget === 0) {
      this.budget = Infinity;
      throw new PowerLoss();
    }
    const count = Math.min(bytes.length, this.chunk, this.budget);
    if (at + count > this.data.length) {
      const data = new Uint8Array(Math.max(this.data.length * 2, at + count));
      data.set(this.data);
      this.data = data;
    }
    this.data.set(bytes.subarray(0, count), at);
    this.size = Math.max(this.size, at + count);
    this.budget -= count;
    return count;
  }
}
