/**
 * The sound of a video in an exported MP4. A file has one sound track, with
 * one sample rate, however many videos it holds and whatever each was
 * recorded with: every video's sound is brought to stereo at SOUND_RATE.
 */

export const SOUND_RATE = 48_000;
export const SOUND_CHANNELS = 2;

/** Decoded sound, its channels interleaved. */
export interface SoundChunk {
  /** In seconds, from the beginning of the video. May be negative. */
  start: number;
  rate: number;
  channels: number;
  data: Float32Array;
}

/** Timestamps are rounded, some containers' to a millisecond. A difference
 * this small is not a gap, and treating it as one would be heard as a click. */
const JITTER_SECONDS = 0.005;

/** Mixed as browsers do it (the Web Audio API's "speakers" rules). */
function toStereo({ data, channels }: SoundChunk): Float32Array {
  if (channels === 2) return data;
  const frames = Math.floor(data.length / channels);
  const out = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) {
    const at = i * channels;
    for (let side = 0; side < 2; side++) {
      let value = data[at + (channels === 1 ? 0 : side)];
      if (channels === 4) value = 0.5 * (value + data[at + 2 + side]);
      // Left, right, center, low, and the two at the back.
      if (channels === 6) value += Math.SQRT1_2 * (data[at + 2] + data[at + 4 + side]);
      out[i * 2 + side] = value;
    }
  }
  return out;
}

/**
 * Reads a video's sound from its beginning, any number of frames at a time,
 * holding no more of it than that. Where there is none, it reads silence.
 */
export class ClipSound {
  private readonly source: AsyncIterator<SoundChunk, unknown>;
  private held: { start: number; rate: number; frames: number; stereo: Float32Array }[] = [];
  private end: number | null = null;
  private finished = false;
  private position = 0;

  constructor(source: AsyncIterator<SoundChunk, unknown>) {
    this.source = source;
  }

  /** The next frames, as interleaved stereo at SOUND_RATE. */
  async read(frames: number): Promise<Float32Array<ArrayBuffer>> {
    const out = new Float32Array(frames * SOUND_CHANNELS);
    const until = (this.position + frames) / SOUND_RATE;
    // One past the end too: the last frames may lie between two chunks.
    while (!this.finished && (this.held.at(-1)?.start ?? -Infinity) <= until) await this.pull();

    let c = 0;
    for (let i = 0; i < frames; i++) {
      const time = (this.position + i) / SOUND_RATE;
      while (c < this.held.length && time >= this.endOf(c)) c++;
      const chunk = this.held[c];
      if (!chunk) break;
      // A hair before its start is a rounding error, not silence.
      const at = (time - chunk.start) * chunk.rate;
      if (at < -1e-6) continue;
      const lower = Math.min(chunk.frames - 1, Math.max(0, Math.floor(at)));
      const mix = Math.max(0, at - lower);
      const next = this.held[c + 1];
      for (let side = 0; side < 2; side++) {
        const a = chunk.stereo[lower * 2 + side];
        const b =
          lower + 1 < chunk.frames
            ? chunk.stereo[(lower + 1) * 2 + side]
            : next?.start === this.endOf(c)
              ? next.stereo[side]
              : a;
        out[i * 2 + side] = a + (b - a) * mix;
      }
    }
    this.position += frames;
    this.held = this.held.filter((_, k) => this.endOf(k) > until);
    return out;
  }

  async close(): Promise<void> {
    this.finished = true;
    this.held = [];
    await this.source.return?.();
  }

  private endOf(index: number): number {
    const { start, frames, rate } = this.held[index];
    return start + frames / rate;
  }

  private async pull(): Promise<void> {
    const { done, value } = await this.source.next();
    if (done) {
      this.finished = true;
      return;
    }
    const chunk = value as SoundChunk;
    const stereo = toStereo(chunk);
    const frames = stereo.length / 2;
    if (!frames) return;
    const follows = this.end !== null && Math.abs(chunk.start - this.end) < JITTER_SECONDS;
    // On the grid of what is written, so that sound already at SOUND_RATE is
    // copied as it is.
    const start = follows ? this.end! : Math.round(chunk.start * SOUND_RATE) / SOUND_RATE;
    this.held.push({ start, rate: chunk.rate, frames, stereo });
    this.end = start + frames / chunk.rate;
  }
}
