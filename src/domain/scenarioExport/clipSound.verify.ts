/**
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/scenarioExport/clipSound.verify.ts
 */
import { ClipSound, SOUND_RATE, type SoundChunk } from './clipSound';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`ok: ${message}`);
  } else {
    failures++;
    (globalThis as unknown as { process: { exitCode: number } }).process.exitCode = 1;
    console.error(`FAIL: ${message}`);
  }
}

async function* from(chunks: SoundChunk[]) {
  yield* chunks;
}

/** A tone, cut in chunks whose timestamps are rounded to a millisecond. */
function tone(rate: number, channels: number, seconds: number, start = 0): SoundChunk[] {
  const chunks: SoundChunk[] = [];
  for (let at = 0; at < rate * seconds; at += 1024) {
    const frames = Math.min(1024, rate * seconds - at);
    const data = new Float32Array(frames * channels);
    for (let i = 0; i < frames; i++) {
      const value = Math.sin((2 * Math.PI * 440 * (at + i)) / rate);
      for (let c = 0; c < channels; c++) data[i * channels + c] = value;
    }
    chunks.push({ start: Math.round((start + at / rate) * 1000) / 1000, rate, channels, data });
  }
  return chunks;
}

/** The furthest the sound is from the tone it should be, between two times. */
function worst(sound: Float32Array, begin: number, end: number, start = 0): number {
  let most = 0;
  for (let i = Math.ceil(begin * SOUND_RATE); i < end * SOUND_RATE; i++) {
    const expected = Math.sin(2 * Math.PI * 440 * (i / SOUND_RATE - start));
    for (const side of [0, 1]) most = Math.max(most, Math.abs(sound[i * 2 + side] - expected));
  }
  return most;
}

async function readAll(chunks: SoundChunk[], seconds: number): Promise<Float32Array> {
  const clip = new ClipSound(from(chunks));
  const out = new Float32Array(seconds * SOUND_RATE * 2);
  for (let s = 0; s < seconds; s++) out.set(await clip.read(SOUND_RATE), s * SOUND_RATE * 2);
  return out;
}

const silent = (sound: Float32Array) => sound.every((v) => v === 0);

for (const [rate, channels] of [
  [48000, 2],
  [44100, 2],
  [44100, 1],
  [22050, 1],
  [96000, 2],
]) {
  const sound = await readAll(tone(rate, channels, 2), 3);
  const off = worst(sound, 0, 1.99);
  assert(
    off < 0.005,
    `${rate} Hz, ${channels} channel(s): the same tone (off by ${off.toFixed(4)})`,
  );
  assert(silent(sound.subarray(2.001 * SOUND_RATE * 2)), 'and silence once it is over');
}
{
  const sound = await readAll(tone(48000, 2, 1, 0.5), 2);
  assert(silent(sound.subarray(0, 0.499 * SOUND_RATE * 2)), 'sound that starts late starts late');
  assert(worst(sound, 0.5, 1.49, 0.5) < 0.005, 'and at the right moment');
}
{
  const sound = await readAll(tone(48000, 2, 1, -0.25), 1);
  assert(worst(sound, 0, 0.74, -0.25) < 0.005, 'sound from before the first picture is left out');
}
{
  const [a, b] = [tone(48000, 2, 0.5), tone(48000, 2, 0.5, 1.5)];
  const sound = await readAll([...a, ...b], 2);
  assert(
    silent(sound.subarray(0.502 * SOUND_RATE * 2, 1.499 * SOUND_RATE * 2)) &&
      worst(sound, 1.5, 1.99, 1.5) < 0.005,
    'a gap is silence, and what follows it is on time',
  );
}
{
  const data = new Float32Array([1, 0, 0.5, 9, 0.25, 0]);
  const sound = await new ClipSound(from([{ start: 0, rate: 48000, channels: 6, data }])).read(1);
  assert(
    Math.abs(sound[0] - (1 + 0.75 * Math.SQRT1_2)) < 1e-6 &&
      Math.abs(sound[1] - 0.5 * Math.SQRT1_2) < 1e-6,
    'surround sound is mixed down, with its center in both sides',
  );
}
assert(silent(await readAll([], 1)), 'no sound at all is silence');

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
} else {
  console.log('All clip sound tests passed.\n');
}
