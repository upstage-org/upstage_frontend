/**
 * Avatar voice tests (#1583): every voice and variant on offer is rendered
 * with the real meSpeak library in Chromium and the audio is measured.
 * Run with `pnpm test:voices`. See ./audio.ts for the measurements.
 */
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Browser, type Page } from "@playwright/test";

import {
  getVariantList,
  getVoiceList,
  retiredVariants,
  variants,
} from "../../src/services/speech/voice";
import {
  bandSpectrogram,
  decodeWav,
  duration,
  pitch,
  rms,
  spectralDistance,
  type Clip,
} from "./audio";

const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../public");
const ORIGIN = "http://voices.test";

const ENGLISH = "Welcome to UpStage! The quick brown fox jumps over the lazy dog.";

// A greeting each voice should be able to read, in what its label asks for.
const SAMPLES: Record<string, string> = {
  ca: "Benvinguts a UpStage! Bon dia a tothom.",
  cs: "Vítejte v UpStage! Dobrý den všem.",
  de: "Willkommen bei UpStage! Guten Tag zusammen.",
  eo: "Bonvenon al UpStage! Bonan tagon al ĉiuj.",
  es: "¡Bienvenidos a UpStage! Buenos días a todos.",
  "es-la": "¡Bienvenidos a UpStage! Buenos días a todos.",
  fi: "Tervetuloa UpStageen! Hyvää päivää kaikille.",
  fr: "Bienvenue sur UpStage ! Bonjour à tous.",
  hu: "Üdvözöljük az UpStage-en! Jó napot mindenkinek.",
  it: "Benvenuti su UpStage! Buongiorno a tutti.",
  kn: "ನಮಸ್ಕಾರ ಸುಸ್ವಾಗತ",
  la: "Salvete omnes! Gallia est omnis divisa in partes tres.",
  lv: "Laipni lūdzam UpStage! Labdien visiem.",
  nl: "Welkom bij UpStage! Goedendag allemaal.",
  pl: "Witamy w UpStage! Dzień dobry wszystkim.",
  pt: "Bem-vindos ao UpStage! Bom dia a todos.",
  "pt-pt": "Bem-vindos ao UpStage! Bom dia a todos.",
  ro: "Bine ați venit la UpStage! Bună ziua tuturor.",
  sk: "Vitajte v UpStage! Dobrý deň všetkým.",
  sv: "Välkommen till UpStage! God dag allihopa.",
  tr: "UpStage e hoş geldiniz! Herkese iyi günler.",
  zh: "huan1 ying2 lai2 dao4. da4 jia1 hao3.",
  "zh-yue": "fun1 jing4 lei4 dou3. daai6 gaa1 hou2.",
};

type Params = { variant?: string; pitch?: number; speed?: number; amplitude?: number };

let page: Page;
const cache = new Map<string, Clip>();

const render = async (
  voice: string,
  text: string,
  params: Params = {},
  on: Page = page,
): Promise<Clip> => {
  const key = JSON.stringify([voice, text, params]);
  const hit = on === page ? cache.get(key) : undefined;
  if (hit) return hit;
  const dataUrl = await on.evaluate(
    ({ voice, text, params }) =>
      new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`render timed out: ${voice}`)), 30_000);
        const done = (fn: () => void) => {
          clearTimeout(timer);
          fn();
        };
        window.meSpeak.loadVoice(voice, (loaded: boolean) => {
          if (!loaded) return done(() => reject(new Error(`voice did not load: ${voice}`)));
          const options = { pitch: 50, speed: 175, amplitude: 100, ...params, rawdata: "mime" };
          // meSpeak answers through the callback when it renders in its
          // worker and through the return value when it does not.
          const direct: unknown = (window.meSpeak.speak as (...a: unknown[]) => unknown)(
            text,
            options,
            (ok: boolean, _id: number, stream: string) =>
              done(() => (ok ? resolve(stream) : reject(new Error(`speak failed: ${voice}`)))),
          );
          if (typeof direct === "string" && direct.startsWith("data:")) done(() => resolve(direct));
        });
      }),
    { voice, text, params },
  );
  const clip = decodeWav(Buffer.from(dataUrl.replace(/^data:[^,]*,/, ""), "base64"));
  if (on === page) cache.set(key, clip);
  return clip;
};

const english = (variant?: string, extra: Params = {}) =>
  render("en/en-us", ENGLISH, variant ? { variant, ...extra } : extra);

const offeredVoices = getVoiceList()
  .map((o) => o.value)
  .filter(Boolean);
const offeredVariants = getVariantList().map((o) => o.value);

test.describe.configure({ mode: "serial" });

// A page with meSpeak and nothing else, served from `public/`.
const openPage = async (browser: Browser) => {
  const page = await browser.newPage();
  await page.route(`${ORIGIN}/**`, (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/") {
      return route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><meta charset="utf-8"><script src="/js/mespeak/mespeak.js"></script>',
      });
    }
    const file = path.join(publicDir, decodeURIComponent(pathname));
    if (!file.startsWith(publicDir) || !existsSync(file)) return route.fulfill({ status: 404 });
    return route.fulfill({
      body: readFileSync(file),
      contentType: file.endsWith(".json") ? "application/json" : "text/javascript",
    });
  });
  await page.goto(`${ORIGIN}/`);
  await page.waitForFunction(() => Boolean(window.meSpeak));
  return page;
};

test.beforeAll(async ({ browser }) => {
  page = await openPage(browser);
});

test.afterAll(async () => {
  await page?.close();
});

test.describe("voices (languages)", () => {
  for (const voice of offeredVoices) {
    test(`${voice} speaks`, async () => {
      const clip = await render(voice, SAMPLES[voice] ?? ENGLISH);
      expect(duration(clip)).toBeGreaterThan(1);
      expect(rms(clip.samples)).toBeGreaterThan(0.03);
      // loud enough to hear, and not clipping
      expect(clip.samples.filter((s) => Math.abs(s) > 0.99).length).toBeLessThan(
        clip.samples.length * 0.001,
      );
    });
  }

  test("the English accents are six different voices", async () => {
    const accents = offeredVoices.filter((v) => v.startsWith("en/"));
    expect(accents).toHaveLength(6);
    const specs = await Promise.all(
      accents.map(async (v) => bandSpectrogram(await render(v, ENGLISH))),
    );
    for (let i = 0; i < accents.length; i += 1) {
      for (let j = i + 1; j < accents.length; j += 1) {
        expect(
          spectralDistance(specs[i], specs[j]),
          `${accents[i]} vs ${accents[j]}`,
        ).toBeGreaterThan(0.3);
      }
    }
  });

  test("Chinese voices read Pinyin / Jyutping but are silent on characters, as their labels say", async () => {
    expect(rms((await render("zh", "ni3 hao3")).samples)).toBeGreaterThan(0.03);
    expect(rms((await render("zh-yue", "nei5 hou2")).samples)).toBeGreaterThan(0.03);
    expect(rms((await render("zh", "你好")).samples)).toBeLessThan(0.005);
    expect(rms((await render("zh-yue", "你好")).samples)).toBeLessThan(0.005);
  });

  test("Greek is retired because it does not read Greek", async ({ browser }) => {
    // If this starts failing the voice works again: put it back on offer.
    expect(offeredVoices).not.toContain("el");
    // On its own the voice is silent on an everyday word...
    const fresh = await openPage(browser);
    try {
      expect(rms((await render("el", "καλημέρα.", {}, fresh)).samples)).toBeLessThan(0.005);
    } finally {
      await fresh.close();
    }
    // ...and once an English voice has been used in the tab (the usual case
    // on a stage) it makes sound, but far too much of it for one word of
    // four syllables: it is not reading the word.
    await english();
    expect(duration(await render("el", "καλημέρα."))).toBeGreaterThan(1.4);
  });
});

test.describe("variants", () => {
  for (const variant of offeredVariants) {
    test(`${variant} speaks and is its own voice`, async () => {
      const clip = await english(variant);
      expect(duration(clip)).toBeGreaterThan(3);
      expect(rms(clip.samples)).toBeGreaterThan(0.02);
      // meSpeak does not fail on a variant it does not have: it speaks the
      // plain voice. Identical audio means the variant file is missing.
      expect(clip.hash).not.toBe((await english()).hash);
    });
  }

  test("no two variants on offer sound alike", async () => {
    const specs = new Map<string, Float64Array[]>();
    for (const v of offeredVariants) specs.set(v, bandSpectrogram(await english(v)));
    const closest: string[] = [];
    for (let i = 0; i < offeredVariants.length; i += 1) {
      for (let j = i + 1; j < offeredVariants.length; j += 1) {
        const [a, b] = [offeredVariants[i], offeredVariants[j]];
        const d = spectralDistance(specs.get(a)!, specs.get(b)!);
        if (d < 0.35) closest.push(`${a} ~ ${b} (${d.toFixed(2)})`);
      }
    }
    expect(closest).toEqual([]);
  });

  test("the retired variants are duplicates (why they were retired)", async () => {
    expect(retiredVariants.sort()).toEqual(["klatt2", "klatt3", "whisper"]);
    // "Whisper (male)" was Male 7 under another name.
    expect((await english("whisper")).hash).toBe((await english("m7")).hash);
    const klatt = bandSpectrogram(await english("klatt"));
    for (const k of ["klatt2", "klatt3"]) {
      expect(spectralDistance(klatt, bandSpectrogram(await english(k))), k).toBeLessThan(0.3);
    }
  });

  test("retired variants still play for avatars that have them", async () => {
    for (const v of retiredVariants) {
      expect(variants[v]).toBeTruthy();
      expect(rms((await english(v)).samples)).toBeGreaterThan(0.02);
    }
  });

  test("an unknown variant falls back to the plain voice", async () => {
    expect((await english("no-such-variant")).hash).toBe((await english()).hash);
  });

  test("both whispers are whispers: no voiced sound", async () => {
    expect(pitch(await english("m3"), 70).voicedShare).toBeGreaterThan(0.3);
    expect(pitch(await english("f1"), 70).voicedShare).toBeGreaterThan(0.3);
    for (const v of ["whisperf", "whisperm"]) {
      expect(pitch(await english(v), 70).voicedShare, v).toBeLessThan(0.05);
    }
  });

  test("female variants are pitched above male variants", async () => {
    const median = async (v: string) => pitch(await english(v)).median;
    const female = await Promise.all(["f1", "f2", "f3", "f4", "f5"].map(median));
    const male = await Promise.all(["m1", "m2", "m3", "m4", "m5", "m6", "m7"].map(median));
    expect(Math.min(...female)).toBeGreaterThan(Math.max(...male) + 30);
  });

  test("Child is high, Giant is very deep", async () => {
    const [child, giant, f, m] = await Promise.all(
      ["child", "giant", "f3", "m4"].map(async (v) => pitch(await english(v)).median),
    );
    expect(child).toBeGreaterThan(250);
    expect(child).toBeGreaterThan(f + 40);
    expect(giant).toBeGreaterThan(0);
    expect(giant).toBeLessThan(75);
    expect(giant).toBeLessThan(m - 20);
  });

  test("Robot and Alien are monotone", async () => {
    const natural = pitch(await english("m3"));
    expect(natural.median - natural.p10).toBeGreaterThan(4);
    for (const v of ["robot", "alien"]) {
      const p = pitch(await english(v));
      expect(p.voicedShare, v).toBeGreaterThan(0.3);
      expect(p.median - p.p10, v).toBeLessThan(2);
    }
  });

  test("Cave rings on after the last word", async () => {
    expect(duration(await english("cave"))).toBeGreaterThan(duration(await english("m3")) + 0.1);
  });
});

test.describe("sliders", () => {
  test("Pitch raises and lowers the voice", async () => {
    const low = pitch(await english("m3", { pitch: 0 })).median;
    const high = pitch(await english("m3", { pitch: 100 })).median;
    expect(high).toBeGreaterThan(low + 30);
  });

  test("Rate makes speech faster and slower", async () => {
    const slow = duration(await english("m3", { speed: 80 }));
    const fast = duration(await english("m3", { speed: 270 }));
    expect(slow).toBeGreaterThan(fast * 1.8);
  });

  test("Volume makes speech louder and quieter", async () => {
    const quiet = rms((await english("m3", { amplitude: 20 })).samples);
    const loud = rms((await english("m3", { amplitude: 100 })).samples);
    expect(loud).toBeGreaterThan(quiet * 2);
  });

  test("shouting (volume ×5) is louder than full volume", async () => {
    // services/speech multiplies the amplitude by 5 for "shout".
    const full = rms((await english("m3", { amplitude: 100 })).samples);
    const shout = rms((await english("m3", { amplitude: 500 })).samples);
    expect(shout).toBeGreaterThan(full * 1.3);
  });
});
