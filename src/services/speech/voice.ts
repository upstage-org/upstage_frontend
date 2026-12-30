import type { AvatarVoice } from "models/studio";

// Labels say what the voice is, not just "regional" (issue #1583). The keys
// are meSpeak voice ids and are stored on avatars: never rename a key.
export const voices: { [key: string]: string } = {
  ca: "Catalan",
  cs: "Czech",
  de: "German",
  el: "Greek",
  "en/en": "English, British",
  "en/en-n": "English, Northern England (Lancashire)",
  "en/en-rp": "English, Received Pronunciation",
  "en/en-sc": "English, Scottish",
  "en/en-us": "English, US",
  "en/en-wm": "English, West Midlands",
  eo: "Esperanto",
  es: "Spanish",
  "es-la": "Spanish, Latin America",
  fi: "Finnish",
  fr: "French",
  hu: "Hungarian",
  it: "Italian",
  kn: "Kannada",
  la: "Latin",
  lv: "Latvian",
  nl: "Dutch",
  pl: "Polish",
  pt: "Portuguese, Brazil",
  "pt-pt": "Portuguese, European",
  ro: "Romanian",
  sk: "Slovak",
  sv: "Swedish",
  tr: "Turkish",
  // These two do not read Chinese characters (they stay silent); they speak
  // romanised text with tone numbers.
  zh: "Chinese, Mandarin (type Pinyin: ni3 hao3)",
  "zh-yue": "Chinese, Cantonese (type Jyutping: nei5 hou2)",
};

// Voices that still play for avatars that already use them but are no longer
// offered. Greek does not read Greek script: on its own it is silent on most
// words ("καλημέρα" renders as silence), and once an English voice has been
// used in the tab it makes about three times too much sound for the word
// (measured 2026-12-31, tests/voices).
export const retiredVoices: string[] = ["el"];

// "No voice" stays pinned at the top; the languages below it are sorted by
// their displayed label. `current` is the value the select is showing: a
// retired voice is listed only for an avatar that already has it.
export const getVoiceList = (current?: string) => {
  return [
    {
      value: "",
      label: "No voice",
    },
  ].concat(
    Object.keys(voices)
      .filter((key) => !retiredVoices.includes(key) || key === current)
      .map((key) => ({
        value: key,
        label: voices[key],
      }))
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" })),
  );
};

export const getDefaultVoice = () => {
  return "en/en-us";
};

export const isValidVoice = (voice: string) => {
  return Object.keys(voices).includes(voice);
};

// Variant keys are eSpeak variant files inside /js/mespeak/mespeak-core.js
// (see public/js/mespeak/UPSTAGE_CHANGES.md) and are stored on avatars: never
// rename a key. The order here is the order of the picker.
export const variants: { [key: string]: string } = {
  f1: "Female 1 (clear)",
  f2: "Female 2 (slight echo)",
  f3: "Female 3 (high, slight echo)",
  f4: "Female 4 (expressive, slight echo)",
  f5: "Female 5 (breathy)",
  m1: "Male 1 (soft)",
  m2: "Male 2 (slight echo)",
  m3: "Male 3 (plain)",
  m4: "Male 4 (low, emphatic)",
  m5: "Male 5 (level intonation)",
  m6: "Male 6 (neutral)",
  m7: "Male 7 (dark, muffled)",
  child: "Child",
  elder: "Elderly (shaky, breathy)",
  giant: "Giant (very deep)",
  whisperf: "Whisper (female)",
  whisperm: "Whisper (male)",
  croak: "Croak (creaky)",
  klatt: "Klatt (classic synthesiser)",
  robot: "Robot (monotone)",
  alien: "Alien (monotone, metallic)",
  cave: "Cave (long echo)",
  // Retired, see retiredVariants.
  klatt2: "Klatt 2 (nearly the same as Klatt)",
  klatt3: "Klatt 3 (nearly the same as Klatt)",
  whisper: 'Male 7 (formerly "Whisper (male)")',
};

// Still play for avatars that already use them, no longer offered (#1583):
// klatt2 and klatt3 are all but indistinguishable from klatt, and "whisper"
// is the same variant file as m7, not a whisper. The real male whisper is
// `whisperm`.
export const retiredVariants: string[] = ["klatt2", "klatt3", "whisper"];

// `current` is the value the select is showing: a retired variant is listed
// only for an avatar that already has it.
export const getVariantList = (current?: string) => {
  return Object.keys(variants)
    .filter((key) => !retiredVariants.includes(key) || key === current)
    .map((key) => ({
      value: key,
      label: variants[key],
    }));
};

export const getDefaultVariant = () => {
  return "f1";
};

export const getDefaultAvatarVoice = () => {
  return {
    voice: "",
    variant: getDefaultVariant(),
    pitch: 50,
    speed: 175,
    amplitude: 50,
  } as AvatarVoice;
};

export const defaultTestMessage = "Welcome to UpStage!";
