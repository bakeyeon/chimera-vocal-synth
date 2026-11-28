/**
 * Speak's reading rules: a CSV that says how a source writes a language, turning text copied from
 * a grammar into IPA. The case that prompted it: Ngangoum (2015) writes Fe'fe' with Greek α for
 * /a/ and a vertical line above for mid tone, so the copied sentence lost vowels and tones.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { initEngine } from "./harness.ts";
import { applyRules, csvRows, csvToRows, nextStatus, parsePlace, parseRules, rowError, rowsToCsv, setConsonant, setLanguage, setVowel } from "../src/ui/rules.ts";

const FEFE = readFileSync(new URL("../public/data/rules/fefe-ngangoum2015.csv", import.meta.url), "utf8");

describe("csvRows", () => {
  test("quoted fields keep commas and doubled quotes; CRLF and a BOM are read", () => {
    expect(csvRows('﻿letter,",",ʔ\r\nletter,"say ""a""",x')).toEqual([
      ["letter", ",", "ʔ"],
      ["letter", 'say "a"', "x"],
    ]);
  });
});

describe("parseRules", () => {
  test("the Fe'fe' example reads with no errors", () => {
    const r = parseRules(FEFE);
    expect(r.errors).toEqual([]);
    // 5 reading rules, the name, Hyman's 24 consonants (8 not underlying), Sadembouo & Chumbow's 10 vowels
    expect(r.count).toBe(40);
    expect(r.aspiration).toBe(false);
    expect(r.language).toBe("Fe'fe'");
    expect([...r.consonants.values()].filter((s) => s === "allophone")).toHaveLength(8);
    expect([...r.vowels.keys()]).toEqual(["i", "ʉ", "u", "e", "ø", "ɛ", "a", "ɐ", "ʌ", "ɔ"]);
  });

  test("a bad row is named by its line, and the rest still read", () => {
    const r = parseRules("type,from,to\nletter,α,a\nsound,x,y\ntone,ˈ,medium\ntone,ab,high\nsetting,speed,on");
    expect(r.count).toBe(1);
    expect(r.errors).toHaveLength(4);
    expect(r.errors[0]).toMatch(/^Line 3: "sound"/);
    expect(r.errors[1]).toMatch(/^Line 4: "medium"/);
  });

  test("Korean types and levels read too", () => {
    const r = parseRules("글자,α,a\n성조,ˈ,중\n설정,aspiration,끔");
    expect(r.errors).toEqual([]);
    expect(r.count).toBe(3);
  });
});

describe("applyRules", () => {
  const fefe = parseRules(FEFE);

  test("Ngangoum's (8) as copied from the thesis: Greek α, a capital, vertical-line mids", () => {
    // Pάʔ ŋgɛ́ nte̍e̍, mbάʔ ndø̍ø̍ wúzά: 'Don't go to the market and don't prepare food!'
    const ipa = applyRules("Pάʔ ŋgɛ́ nte̍e̍, mbάʔ ndø̍ø̍  wúzά", fefe);
    expect(ipa).toBe("p˭áʔ ŋgɛ́ nt˭ēē, mbáʔ ndø̄ø̄  wúzá".normalize("NFC"));
  });

  test("a vertical line above means mid only when the rules say so; IPA's own marks pass through", () => {
    expect(applyRules("e̍", parseRules(""))).toBe("e̍");
    expect(applyRules("é è", parseRules(""))).toBe("é è");
  });

  test("tones map in one pass: a source acute meaning low is not then read as high", () => {
    const r = parseRules("tone,ˊ,low\ntone,ˋ,high");
    expect(applyRules("á à", r)).toBe("à á");
  });

  test("letter rules: longest first, one pass, capitals when lowercase is off", () => {
    expect(applyRules("ngaa", parseRules("letter,n,ŋ\nletter,ng,ŋg\nletter,aa,aː"))).toBe("ŋgaː");
    expect(applyRules("ab", parseRules("letter,a,b\nletter,b,c"))).toBe("bc");
    expect(applyRules("Ab", parseRules("setting,lowercase,off\nletter,A,ʔa"))).toBe("ʔab");
  });

  test("unmarked vowels get the unmarked level; marked ones and long marks keep theirs", () => {
    const r = parseRules("tone,unmarked,low");
    expect(applyRules("ba bá baː", r)).toBe("bà bá baː̀".normalize("NFC"));
  });

  test("aspiration off leaves affricates and marked stops alone", () => {
    const r = parseRules("setting,aspiration,off");
    expect(applyRules("pa tʃa tsa kʰa t˭a", r)).toBe("p˭a tʃa tsa kʰa t˭a");
  });
});

describe("through the engine", () => {
  test("the converted sentence has nothing the voice skips, and keeps its tones", async () => {
    await initEngine();
    const { skippedIpa, tokenizeIpa } = await import("../src/wasm/engine.ts");
    const ipa = applyRules("Pάʔ ŋgɛ́ nte̍e̍, mbάʔ ndø̍ø̍  wúzά", parseRules(FEFE));
    expect(skippedIpa(ipa)).toEqual({ unknown: [], noSound: [], ignoredMarks: [] });
    const tones = tokenizeIpa(ipa).filter((s) => s.tone).map((s) => `${s.ipa}${s.tone}`);
    expect(tones).toEqual(["a4", "ɛ4", "e3", "e3", "a4", "ø3", "ø3", "u4", "a4"]);
  });
});

describe("the table editor's rows", () => {
  test("the Fe'fe' example becomes rows (its # line a comment) and back, reading the same", () => {
    const rows = csvToRows(FEFE);
    expect(rows.slice(0, 7).map((r) => r.type)).toEqual(["comment", "language", "letter", "tone", "tone", "tone", "setting"]);
    expect(rows[3]).toEqual({ type: "tone", from: "ˊ", to: "high", note: "symbols list" });
    expect(rows.filter((r) => r.type === "comment")).toHaveLength(4);
    const again = parseRules(rowsToCsv(rows));
    expect(again.errors).toEqual([]);
    expect(applyRules("Pάʔ nte̍e̍", again)).toBe(applyRules("Pάʔ nte̍e̍", parseRules(FEFE)));
  });

  test("commas, quotes and combining marks in a cell survive the round trip", () => {
    const rows = [{ type: "letter" as const, from: ",", to: "ʔ", note: 'a "comma", really' }, { type: "letter" as const, from: "ŋ", to: "ŋ̍", note: "" }];
    expect(csvToRows(rowsToCsv(rows))).toEqual(rows);
  });

  test("an unknown type is kept as a comment, not lost", () => {
    expect(csvToRows("sound,x,y")).toEqual([{ type: "comment", from: "", to: "", note: "sound,x,y" }]);
  });

  test("each row says what is wrong with it; an empty row is not wrong yet", () => {
    expect(rowError({ type: "letter", from: "", to: "", note: "" })).toBeNull();
    expect(rowError({ type: "letter", from: "", to: "x", note: "" })).toBe('a letter rule needs "from"');
    expect(rowError({ type: "tone", from: "ˈ", to: "medium", note: "" })).toMatch(/is not a tone/);
    expect(rowError({ type: "tone", from: "ˈ", to: "mid", note: "" })).toBeNull();
    expect(parseRules(rowsToCsv([{ type: "letter", from: "", to: "", note: "" }])).errors).toEqual([]);
  });
});

describe("a language's inventory", () => {
  test("language, consonant and vowel rows read into the inventory, Korean types too", () => {
    const r = parseRules(["language,Fe'fe'", "consonant,t,phoneme", "consonant,ʃ,allophone", "자음,k", "vowel,ɐ,0.8 0.5", "vowel,u,0 1 1", "모음,i"].join("\n"));
    expect(r.errors).toEqual([]);
    expect(r.language).toBe("Fe'fe'");
    expect([...r.consonants]).toEqual([["t", "phoneme"], ["ʃ", "allophone"], ["k", "phoneme"]]);
    expect([...r.vowels]).toEqual([["ɐ", [0.8, 0.5, null]], ["u", [0, 1, 1]], ["i", null]]);
  });

  test("a bad place or status is named; places are 0 to 1", () => {
    const r = parseRules(["vowel,a,1.5 0", "vowel,a,high front", "consonant,t,maybe"].join("\n"));
    expect(r.errors).toHaveLength(3);
    expect(parsePlace("0.3 0.2")).toEqual([0.3, 0.2, null]);
    expect(parsePlace("1 2")).toBeNull();
  });

  test("the charts edit rows: marking cycles phoneme, allophone, none; vowels move and go", () => {
    let csv = "";
    csv = setConsonant(csv, "t", nextStatus(undefined));
    expect(parseRules(csv).consonants.get("t")).toBe("phoneme");
    csv = setConsonant(csv, "t", nextStatus("phoneme"));
    expect(parseRules(csv).consonants.get("t")).toBe("allophone");
    csv = setConsonant(csv, "t", nextStatus("allophone"));
    expect(parseRules(csv).consonants.has("t")).toBe(false);
    csv = setVowel(csv, "ɐ", null);
    expect(parseRules(csv).vowels.get("ɐ")).toBeNull();
    csv = setVowel(csv, "ɐ", [0.75, 0.42, null]);
    expect(parseRules(csv).vowels.get("ɐ")).toEqual([0.75, 0.42, null]);
    csv = setVowel(csv, "ɐ", undefined);
    expect(parseRules(csv).vowels.size).toBe(0);
    csv = setLanguage(csv, "Fe'fe'");
    expect(csvToRows(csv)[0]).toEqual({ type: "language", from: "Fe'fe'", to: "", note: "" });
  });

  test("the charts leave the other rows alone", () => {
    const csv = setVowel(setConsonant(FEFE, "p", "allophone"), "ʉ", [0, 0.5, null]);
    expect(applyRules("Pάʔ", parseRules(csv))).toBe(applyRules("Pάʔ", parseRules(FEFE)));
  });
});

describe("contour tones in the rules", () => {
  test("a mark can mean a contour, by name, tone letters or Chao digits", () => {
    const r = parseRules(["tone,ˇ,rising", "tone,ˆ,214", "tone,˜,˥˩"].join("\n"));
    expect(r.errors).toEqual([]);
    expect(applyRules("mǎ", r)).toBe("mǎ");
    expect(applyRules("mâ", r)).toBe("ma˨˩˦");
    expect(applyRules("mã", r)).toBe("ma˥˩");
  });

  test("the voice reads what they make: levels and contours on the right vowels", async () => {
    await initEngine();
    const { tokenizeIpa } = await import("../src/wasm/engine.ts");
    const ipa = applyRules("mâ mǎ", parseRules(["tone,ˆ,falling", "tone,ˇ,35"].join("\n")));
    expect(tokenizeIpa(ipa).filter((s) => s.contour).map((s) => s.contour)).toEqual([[5, 1], [3, 5]]);
  });

  test("an unmarked vowel takes a level only", () => {
    expect(parseRules("tone,unmarked,rising").errors[0]).toMatch(/takes a level/);
  });
});
