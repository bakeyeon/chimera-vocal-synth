/**
 * The language presets for Rules: each file reads with no errors, names its language, and lists
 * only sounds the voice knows (a typo in a hand-written inventory shows up here).
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { initEngine } from "./harness.ts";
import { parseRules } from "../src/ui/rules.ts";
import { PRESETS, presetFor } from "../src/ui/presets.ts";

const read = (file: string) => readFileSync(new URL(`../public/data/rules/${file}`, import.meta.url), "utf8");

describe("presets", () => {
  test("every preset reads cleanly and names its language", () => {
    for (const p of PRESETS) {
      const r = parseRules(read(p.file));
      expect(r.errors, p.name).toEqual([]);
      expect(r.language, p.name).toBe(p.name);
      expect(r.consonants.size, p.name).toBeGreaterThan(10);
      expect(r.vowels.size, p.name).toBeGreaterThanOrEqual(5);
    }
  });

  test("names in other languages find them", () => {
    expect(presetFor("한국어")?.name).toBe("Korean");
    expect(presetFor("  Deutsch ")?.name).toBe("German");
    expect(presetFor("日本語")?.name).toBe("Japanese");
    expect(presetFor("페페어")?.name).toBe("Fe'fe'");
    expect(presetFor("Klingon")).toBeNull();
  });

  test("every sound a preset lists is one the voice says", async () => {
    await initEngine();
    const { skippedIpa } = await import("../src/wasm/engine.ts");
    for (const p of PRESETS) {
      const r = parseRules(read(p.file));
      const syms = [...r.consonants.keys(), ...r.vowels.keys()];
      const bad = syms.filter((s) => {
        const k = skippedIpa(`a${s}a`);
        return k.unknown.length + k.noSound.length + k.ignoredMarks.length > 0;
      });
      expect(bad, p.name).toEqual([]);
    }
  });

  test("Spanish spelling reads into IPA", async () => {
    const { applyRules } = await import("../src/ui/rules.ts");
    const es = parseRules(read("presets/spanish.csv"));
    // the accent marks stress, not a high tone; aspiration off says k unaspirated
    expect(applyRules("¿Qué hora es?", es)).toBe("¿k˭ˈe ora es?");
    expect(applyRules("Está aquí", es)).toBe("est˭ˈa ak˭ˈi");
    expect(applyRules("Guillermo come cerezas", es)).toBe("giʝermo k˭ome seresas");
  });
});
