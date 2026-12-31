import { recordVoice } from "./capture";
import type { JournalBody } from "./model";
import { pack, type Packed } from "./store";

export type ClipData = { body: Extract<JournalBody, { kind: "voice" }>; files: Packed[] };
// Store a compact envelope only. Long recordings shouldn't collect
// an unbounded array of meter callbacks on the main thread.
export class Envelope {
  private group = 1;
  private peak = 0;
  private count = 0;
  private samples: number[] = [];
  add(level: number) {
    this.peak = Math.max(this.peak, Math.round(255 * Math.min(1, Math.max(0, level))));
    if (++this.count < this.group) return;
    this.samples.push(this.peak);
    this.count = this.peak = 0;
    if (this.samples.length < 512) return;
    for (let i = 0; i < 256; i++)
      this.samples[i] = Math.max(this.samples[i * 2], this.samples[i * 2 + 1]);
    this.samples.length = 256;
    this.group *= 2;
  }
  bars(width = 42) {
    const values = this.count ? [...this.samples, this.peak] : this.samples;
    return Array.from({ length: width }, (_, i) => {
      const a = Math.floor((i * values.length) / width),
        b = Math.max(a + 1, Math.floor(((i + 1) * values.length) / width));
      return Math.max(0, ...values.slice(a, b));
    });
  }
}

export class Recording {
  private envelope = new Envelope();
  private permission = new AbortController();
  private started?: number;
  private finished?: Promise<ClipData>;
  private source: ReturnType<typeof recordVoice>;
  constructor(level: (l: number) => void, interrupted: () => void) {
    this.source = recordVoice(
      (l) => {
        this.envelope.add(l);
        level(l);
      },
      interrupted,
      this.permission.signal,
    ).then((s) => {
      this.started = performance.now();
      return s;
    });
  }
  ready() {
    return this.source.then(() => {});
  }
  cancel() {
    if (this.permission.signal.aborted) return;
    this.permission.abort();
    void this.source.then(
      (s) => s.cancel(),
      () => {},
    );
  }
  stop() {
    return (this.finished ??= this.end());
  }
  private async end(): Promise<ClipData> {
    const source = await this.source;
    const duration = Math.max(
      0,
      Math.round(performance.now() - (this.started ?? performance.now())),
    );
    const file = await pack(await source.stop());
    if (!file.ref.size || this.permission.signal.aborted)
      throw new DOMException("Cancelled", "AbortError");
    return {
      body: { kind: "voice", text: "", file: file.ref, peaks: this.envelope.bars(), duration },
      files: [file],
    };
  }
}
