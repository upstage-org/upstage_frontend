import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  getDefaultVariant,
  getDefaultVoice,
  getVariantList,
  getVoiceList,
  isValidVoice,
  retiredVariants,
  retiredVoices,
  variants,
  voices,
} from "./voice";

const mespeak = resolve(__dirname, "../../../public/js/mespeak");

describe("avatar voice catalogue (#1583)", () => {
  it("gives every offered voice and variant its own label", () => {
    for (const list of [getVoiceList(), getVariantList()]) {
      const labels = list.map((o) => o.label);
      expect(new Set(labels).size).toBe(labels.length);
    }
  });

  it("does not offer retired entries, except to an avatar that already has one", () => {
    const offered = getVariantList().map((o) => o.value);
    for (const key of retiredVariants) {
      expect(offered).not.toContain(key);
      expect(getVariantList(key).map((o) => o.value)).toContain(key);
      expect(variants[key]).toBeTruthy();
    }
    const offeredVoices = getVoiceList().map((o) => o.value);
    for (const key of retiredVoices) {
      expect(offeredVoices).not.toContain(key);
      expect(getVoiceList(key).map((o) => o.value)).toContain(key);
      // still plays for an avatar that has it
      expect(isValidVoice(key)).toBe(true);
    }
  });

  it("keeps the defaults on offer", () => {
    expect(getVoiceList().map((o) => o.value)).toContain(getDefaultVoice());
    expect(getVariantList().map((o) => o.value)).toContain(getDefaultVariant());
  });

  it("has a variant file in the meSpeak core for every variant key", () => {
    // An unknown variant does not fail: meSpeak silently speaks the plain
    // voice, so a typo here would go unnoticed.
    const core = readFileSync(resolve(mespeak, "mespeak-core.js"), "utf8");
    const start = core.indexOf("optionFiles={");
    const table = core.slice(start, core.indexOf("};", start));
    for (const key of Object.keys(variants)) {
      expect(table, key).toContain(`'${key}':'language variant`);
    }
  });

  it("has a voice file for every voice key", () => {
    for (const key of Object.keys(voices)) {
      const file = JSON.parse(readFileSync(resolve(mespeak, "voices", `${key}.json`), "utf8"));
      expect(file.voice_id, key).toBe(key);
    }
  });
});
