/**
 * Speak reads Hangul, kana, Cyrillic and Han through Sing's front ends (it said nothing for Korean
 * before): syllables become spoken phrases, with what the front ends decide kept.
 */
import { describe, expect, test } from "bun:test";
import { initEngine } from "./harness.ts";

await initEngine();
const { lyricsToSyllables, planPhrases } = await import("../src/wasm/engine.ts");
const { readsAsSyllables, syllablesToPhrases } = await import("../src/ui/scripts.ts");

const segs = (text: string) => syllablesToPhrases(lyricsToSyllables(text)).flatMap((p) => p.segments);

describe("Speak's scripts", () => {
  test("which text goes through the song front ends", () => {
    for (const t of ["안녕하세요", "こんにちは", "Привет", "你好"]) expect(readsAsSyllables(t), t).toBe(true);
    for (const t of ["Hello", "Merhaba", "ˈhɛloʊ"]) expect(readsAsSyllables(t), t).toBe(false);
  });

  test("Korean keeps its three stop series: 불 풀 뿔", () => {
    const first = (t: string) => segs(t)[0];
    expect(first("불")).toMatchObject({ ipa: "p", aspirated: true, vot: 0.045 });
    expect(first("풀")).toMatchObject({ ipa: "p", aspirated: true, vot: 0.09 });
    expect(first("뿔")).toMatchObject({ ipa: "p", aspirated: false });
  });

  test("words and phrases follow the text: two phrases, each word ending where it should", () => {
    const ph = syllablesToPhrases(lyricsToSyllables("안녕하세요. 반갑습니다."));
    expect(ph).toHaveLength(2);
    expect(ph[0].words).toEqual(["안녕하세요"]);
    expect(ph[0].segments.filter((s) => s.wordEnd)).toHaveLength(1);
    // and the planner takes them as speech
    const plan = planPhrases(ph, { body: { female: 0, child: 0 }, rate: 1, f0: 110, t0: 0 });
    expect(plan.segments.length).toBeGreaterThan(10);
  });

  test("Japanese and Russian say their sounds", () => {
    expect(segs("こんにちは").map((s) => s.ipa).join("")).toContain("tɕi");
    expect(segs("Привет").length).toBeGreaterThan(4);
  });

  test("Mandarin's tones come as contours; a third tone dips in full only at the end", () => {
    // toned pinyin needs no lexicon: ni3 hao3 is sandhied to ni2 hao3
    const s = segs("ni3hao3 ma1").filter((g) => g.tone);
    expect(s.map((g) => g.contour ?? g.tone)).toEqual([[3, 5], [2, 1], 5]);
    expect(segs("hao3").find((g) => g.tone)?.contour).toEqual([2, 1, 4]);
  });
});
