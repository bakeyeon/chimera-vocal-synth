/**
 * Speak's Compare on minimal pairs: what differs is named in plain words, the shared features are
 * kept, and the articulators that make the difference are the ones the face lights up.
 */
import { describe, expect, test } from "bun:test";
import { initEngine } from "./harness.ts";

await initEngine();
const { CONSONANTS, VOWELS, lyricsToSyllables, tokenizeIpa } = await import("../src/wasm/engine.ts");
const { syllablesToPhrases } = await import("../src/ui/scripts.ts");
const { compare, markText, shown } = await import("../src/ui/compare.ts");

const inv = { consonants: CONSONANTS, vowels: VOWELS };
const ko = (t: string) => syllablesToPhrases(lyricsToSyllables(t)).flatMap((p) => p.segments);
const ipa = (t: string) => tokenizeIpa(t);

describe("Compare", () => {
  test("Korean 불 / 풀 / 뿔: the release and the pitch after it differ, both at the larynx", () => {
    const c = compare(ko("불"), ko("풀"), inv);
    expect(c.diffs).toHaveLength(2);
    expect(c.diffs[0].what).toEqual(["release: lax, briefly aspirated (VOT ~45 ms) → aspirated (VOT ~90 ms)"]);
    expect(c.diffs[1].what).toEqual(["pitch: low ˨ → high ˦"]);
    // 풀 and 뿔 start alike, high: only the release differs
    expect(compare(ko("풀"), ko("뿔"), inv).diffs).toHaveLength(1);
    expect(c.regions).toEqual(["larynx"]);
    expect(c.same[0]).toContain("same place (bilabial), same manner (stop), both voiceless");
    expect(compare(ko("풀"), ko("뿔"), inv).diffs[0].what[0]).toBe("release: aspirated (VOT ~90 ms) → unaspirated (tense, VOT ~0)");
  });

  test("place, manner and voicing each light their own articulator", () => {
    const place = compare(ipa("pa"), ipa("ta"), inv);
    expect(place.diffs[0].what).toEqual(["place: bilabial → alveolar"]);
    expect(place.regions).toEqual(["lips", "tip"]);
    expect(compare(ipa("ma"), ipa("ba"), inv).diffs[0].what).toEqual(["manner: nasal → stop"]);
    expect(compare(ipa("ma"), ipa("ba"), inv).regions).toEqual(["lips", "velum"]);
    const voice = compare(ipa("sa"), ipa("za"), inv);
    expect(voice.diffs[0].what).toEqual(["voicing: voiceless → voiced"]);
    expect(voice.regions).toEqual(["larynx"]);
  });

  test("vowels: the tongue's height and backness, the lips' rounding", () => {
    expect(compare(ipa("i"), ipa("y"), inv).diffs[0].what).toEqual(["lips rounded (were spread)"]);
    expect(compare(ipa("i"), ipa("y"), inv).regions).toEqual(["lips"]);
    expect(compare(ipa("i"), ipa("ɛ"), inv).diffs[0].what).toContain("tongue lower (more open)");
    expect(compare(ipa("i"), ipa("u"), inv).diffs[0].what).toEqual(["tongue further back", "lips rounded (were spread)"]);
  });

  test("tones, length, and a sound only one side has", () => {
    expect(compare(ipa("ma˥"), ipa("ma˩"), inv).diffs[0].what).toEqual(["pitch: extra-high ˥ → extra-low ˩"]);
    expect(compare(ipa("ma˧˥"), ipa("ma˥˩"), inv).diffs[0].what).toEqual(["pitch: ˧˥ → ˥˩"]);
    expect(compare(ipa("bʌs{140}"), ipa("bʌs{90}"), inv).diffs[0].what).toEqual(["length: 140 → 90 ms"]);
    const extra = compare(ipa("pat"), ipa("pa"), inv);
    expect(extra.diffs).toEqual([{ a: "t", b: null, what: ["only A has t"], regions: ["tip"] }]);
  });

  test("the same twice: no differences", () => {
    expect(compare(ko("안녕"), ko("안녕"), inv).diffs).toEqual([]);
  });
});

describe("Compare: diacritics", () => {
  test("secondary articulation and devoicing are named, with their articulators", () => {
    expect(compare(ipa("ka"), ipa("kʷa"), inv).diffs[0].what).toEqual(["secondary articulation: none → labialized"]);
    expect(compare(ipa("ka"), ipa("kʷa"), inv).regions).toEqual(["lips"]);
    const d = compare(ipa("ana"), ipa("an\u0325a"), inv);
    expect(d.diffs[0].what).toEqual(["devoiced (folds apart)"]);
    expect(d.regions).toEqual(["larynx"]);
  });
});

describe("Compare: airstreams", () => {
  test("an ejective, an implosive and a click against their plain stops", () => {
    expect(compare(ipa("ka"), ipa("kʼa"), inv).diffs[0].what).toEqual(["airstream: pulmonic → ejective"]);
    expect(compare(ipa("ka"), ipa("kʼa"), inv).regions).toEqual(["larynx"]);
    expect(compare(ipa("ba"), ipa("ɓa"), inv).diffs[0].what).toContain("airstream: pulmonic → implosive");
    expect(compare(ipa("ta"), ipa("ǃa"), inv).diffs[0].what).toContain("airstream: pulmonic → click");
  });
});

describe("Compare: tongue tip and release", () => {
  test("dental against alveolar, unreleased against released, a nasal release", () => {
    expect(compare(ipa("ta"), ipa("t̪a"), inv).diffs[0].what).toEqual(["tongue contact: as the sound is → dental (against the teeth)"]);
    expect(compare(ipa("ta"), ipa("t̪a"), inv).regions).toEqual(["tip"]);
    const u = compare(ipa("ap"), ipa("ap̚"), inv);
    expect(u.diffs[0].what).toEqual(["lets go: released → unreleased (held, no burst)"]);
    expect(u.regions).toEqual(["lips", "larynx"]);
    expect(compare(ipa("ata"), ipa("atⁿa"), inv).regions).toEqual(["velum"]);
  });

  test("the marks are written back after the letter: combining first, then spacing", () => {
    expect(markText(ipa("t̺a")[0])).toBe("̺");
    expect(markText(ipa("tⁿa")[0])).toBe("ⁿ");
    expect(markText(ipa("p̚")[0])).toBe("̚");
    expect(markText(ipa("kʷʼa")[0])).toBe("ʷʼ");
  });

  test("Korean stop codas are unreleased: 밥 [pap̚], 국 [kuk̚]; 밤 is not", () => {
    expect(ko("밥").map(shown).join("")).toBe("pap̚");
    expect(ko("국").at(-1)?.release).toBe("unreleased");
    expect(ko("밤").at(-1)?.release).toBeUndefined();
    // a coda that moves onto the next syllable is an onset, released: 밥을 [pa.bɯl]
    expect(ko("밥을").find((s) => s.ipa === "b")?.release).toBeUndefined();
  });
});
