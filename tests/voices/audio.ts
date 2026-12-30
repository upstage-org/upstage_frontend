/**
 * Measurements on rendered speech, for the voice tests. Nobody listens to
 * these renders, so each property a label promises ("whisper", "monotone",
 * "very deep") is turned into a number here.
 */
import { createHash } from "node:crypto";

export type Clip = { samples: Float32Array; sampleRate: number; hash: string };

/** Decode the 16-bit mono PCM WAV that meSpeak produces. */
export const decodeWav = (wav: Buffer): Clip => {
  if (wav.toString("latin1", 0, 4) !== "RIFF" || wav.toString("latin1", 8, 12) !== "WAVE") {
    throw new Error("not a WAV file");
  }
  let at = 12;
  let sampleRate = 0;
  let channels = 1;
  let bits = 16;
  while (at + 8 <= wav.length) {
    const id = wav.toString("latin1", at, at + 4);
    const size = wav.readUInt32LE(at + 4);
    if (id === "fmt ") {
      channels = wav.readUInt16LE(at + 10);
      sampleRate = wav.readUInt32LE(at + 12);
      bits = wav.readUInt16LE(at + 22);
    } else if (id === "data") {
      if (bits !== 16 || channels !== 1)
        throw new Error(`unexpected WAV format ${bits}/${channels}`);
      const end = Math.min(wav.length, at + 8 + size);
      const n = Math.floor((end - at - 8) / 2);
      const samples = new Float32Array(n);
      for (let i = 0; i < n; i += 1) samples[i] = wav.readInt16LE(at + 8 + i * 2) / 32768;
      const hash = createHash("md5")
        .update(wav.subarray(at + 8, end))
        .digest("hex");
      return { samples, sampleRate, hash };
    }
    at += 8 + size + (size % 2);
  }
  throw new Error("WAV has no data chunk");
};

export const duration = (c: Clip) => c.samples.length / c.sampleRate;

export const rms = (x: Float32Array, from = 0, to = x.length) => {
  let sum = 0;
  for (let i = from; i < to; i += 1) sum += x[i] * x[i];
  return Math.sqrt(sum / Math.max(1, to - from));
};

/**
 * Pitch of the frames that are clearly periodic (a strong autocorrelation
 * peak between `minHz` and 450 Hz), plus how much of the audible signal
 * that is. eSpeak's breath noise repeats at about 53 Hz, so a whisper is
 * measured from 70 Hz up: it has next to no periodic frames there.
 */
export const pitch = (c: Clip, minHz = 35) => {
  const { samples: x, sampleRate: sr } = c;
  const frame = Math.round(sr * 0.12);
  const lo = Math.floor(sr / 450);
  const hi = Math.floor(sr / minHz);
  const f0: number[] = [];
  let audible = 0;
  const buf = new Float64Array(frame);
  for (let start = 0; start + frame <= x.length; start += frame >> 2) {
    if (rms(x, start, start + frame) < 0.02) continue;
    audible += 1;
    let mean = 0;
    for (let i = 0; i < frame; i += 1) mean += x[start + i];
    mean /= frame;
    for (let i = 0; i < frame; i += 1) {
      buf[i] = (x[start + i] - mean) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (frame - 1)));
    }
    let zero = 0;
    for (let i = 0; i < frame; i += 1) zero += buf[i] * buf[i];
    let best = 0;
    let bestLag = lo;
    for (let lag = lo; lag < hi; lag += 1) {
      let s = 0;
      for (let i = 0; i + lag < frame; i += 1) s += buf[i] * buf[i + lag];
      if (s > best) {
        best = s;
        bestLag = lag;
      }
    }
    if (best / (zero + 1e-9) > 0.6) f0.push(sr / bestLag);
  }
  f0.sort((a, b) => a - b);
  const at = (p: number) =>
    f0.length ? f0[Math.min(f0.length - 1, Math.floor(p * f0.length))] : 0;
  return {
    voicedShare: audible ? f0.length / audible : 0,
    p10: at(0.1),
    median: at(0.5),
    p90: at(0.9),
  };
};

const fft = (re: Float64Array, im: Float64Array) => {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k += 1) {
        const wr = Math.cos(ang * k);
        const wi = Math.sin(ang * k);
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * wr - im[b] * wi;
        const ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
};

const BANDS = 24;
const N = 512;

/** Log energy in 24 log-spaced bands (80 Hz to Nyquist) per 512-sample frame. */
export const bandSpectrogram = (c: Clip): Float64Array[] => {
  const { samples: x, sampleRate: sr } = c;
  const edges = Array.from({ length: BANDS + 1 }, (_, i) => 80 * (sr / 2 / 80) ** (i / BANDS));
  const frames: Float64Array[] = [];
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let start = 0; start + N < x.length; start += N / 2) {
    for (let i = 0; i < N; i += 1) {
      re[i] = x[start + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));
      im[i] = 0;
    }
    fft(re, im);
    const bands = new Float64Array(BANDS);
    for (let k = 0; k <= N / 2; k += 1) {
      const f = (k * sr) / N;
      if (f < edges[0]) continue;
      let b = 0;
      while (b < BANDS - 1 && f >= edges[b + 1]) b += 1;
      bands[b] += Math.hypot(re[k], im[k]);
    }
    frames.push(bands.map((v) => Math.log(v + 1e-3)));
  }
  return frames;
};

/**
 * How different two renders of the same text sound: mean absolute difference
 * of their band spectrograms, at the best alignment within ±6 frames.
 * For scale (same sentence, same language): two clearly different variants
 * are 0.4 or more apart; Klatt, Klatt 2 and Klatt 3 are under 0.3.
 */
export const spectralDistance = (a: Float64Array[], b: Float64Array[]) => {
  let best = Infinity;
  for (let lag = -6; lag <= 6; lag += 1) {
    const offA = Math.max(0, lag);
    const offB = Math.max(0, -lag);
    const m = Math.min(a.length - offA, b.length - offB);
    if (m < 20) continue;
    let sum = 0;
    for (let t = 0; t < m; t += 1) {
      const fa = a[t + offA];
      const fb = b[t + offB];
      for (let k = 0; k < BANDS; k += 1) sum += Math.abs(fa[k] - fb[k]);
    }
    best = Math.min(best, sum / (m * BANDS));
  }
  return best;
};
