/**
 * Speak's Compare: two utterances (a minimal pair, 불 / 풀 / 뿔) lined up sound by sound, what
 * differs between each pair of sounds said in plain words, and which articulators make the
 * difference, for the face to light up. Pure: Speak hands it the segments it would say.
 */
import type { Segment, VowelRef } from "../wasm/types.ts";
import type { ConsonantInfo } from "../wasm/engine.ts";

/** the face's handles that can light up (render/anatomy.ts `handles`) */
export type Region = "lips" | "tip" | "tongue" | "velum" | "larynx";

export const REGION_NAMES: Record<Region, string> = { lips: "Lips", tip: "Tongue tip", tongue: "Tongue body", velum: "Soft palate", larynx: "Larynx (voice, pitch)" };

/** one pair of sounds that differ (a sound only one side has: the other is null) */
export interface Difference {
  a: string | null;
  b: string | null;
  /** what differs, each a short phrase ("aspiration: lax (VOT ~45 ms) → aspirated (VOT ~90 ms)") */
  what: string[];
  regions: Region[];
}

export interface Comparison {
  diffs: Difference[];
  /** every articulator any difference uses, in the face's order */
  regions: Region[];
  /** what A and B share at each place a difference is found ("same place (bilabial), same manner (stop)") */
  same: string[];
}

export interface Inventory {
  consonants: readonly ConsonantInfo[];
  vowels: readonly VowelRef[];
}

const ORDER: Region[] = ["lips", "tip", "tongue", "velum", "larynx"];
const VOWEL_LETTERS = new Set("iyɨʉɯuɪʏʊeøɘɵɤoəɛœɜɞʌɔæɐaɶɑɒɝɚɿʅ");
const isVowel = (s: Segment) => [...s.ipa].every((c) => VOWEL_LETTERS.has(c));
const TONE_LETTER = ["", "˩", "˨", "˧", "˦", "˥"];

/** the articulators a place of articulation is made with */
function placeRegions(place: string): Region[] {
  if (/labial-velar/.test(place)) return ["lips", "tongue"];
  if (/bilabial|labiodental|labial/.test(place)) return ["lips"];
  if (/dental|alveolar|retroflex|postalveolar|alveolo/.test(place)) return ["tip"];
  if (/palatal|velar|uvular/.test(place)) return ["tongue"];
  return ["larynx"];
}

/** how a stop's release is said, as the front end set it */
function aspiration(s: Segment): string | null {
  if (s.aspirated === false) return "unaspirated (tense, VOT ~0)";
  if (s.aspirated === true && s.vot !== undefined && s.vot < 0.07) return `lax, briefly aspirated (VOT ~${Math.round(s.vot * 1000)} ms)`;
  if (s.aspirated === true) return `aspirated (VOT ~${Math.round((s.vot ?? 0.05) * 1000)} ms)`;
  return null;
}

function toneText(s: Segment): string | null {
  if (s.contour && s.contour.length > 1) return s.contour.map((l) => TONE_LETTER[l]).join("");
  return s.tone ? TONE_LETTER[s.tone] : null;
}

const LEVEL_NAME = ["", "extra-low", "low", "mid", "high", "extra-high"];
/** a vowel's pitch as the summary says it: a level by name and letter, a contour by its letters */
function pitchText(s: Segment): string {
  if (s.contour && s.contour.length > 1) return toneText(s)!;
  return s.tone ? `${LEVEL_NAME[s.tone]} ${TONE_LETTER[s.tone]}` : "unmarked";
}

const TIP_MARK = { dental: "\u032A", apical: "\u033A", laminal: "\u033B" } as const;
const SECONDARY_MARK = { labialized: "ʷ", velarized: "ˠ", pharyngealized: "ˤ" } as const;
const RELEASE_MARK = { unreleased: "\u031A", nasal: "ⁿ", lateral: "ˡ" } as const;

/** a consonant's marks as IPA writes them after its letter: the combining ones (tip, ring, no
 *  audible release) first, then the spacing ones (ʷ ˠ ˤ, ʼ, ⁿ ˡ: kʷʼ) */
export function markText(s: Segment): string {
  const combining = (s.tip ? TIP_MARK[s.tip] : "") + (s.devoiced ? "\u0325" : "") + (s.release === "unreleased" ? RELEASE_MARK.unreleased : "");
  const spacing = (s.secondary ? SECONDARY_MARK[s.secondary] : "") + (s.ejective ? "ʼ" : "") + (s.release && s.release !== "unreleased" ? RELEASE_MARK[s.release] : "");
  return combining + spacing;
}

const TIP_NAME = { dental: "dental (against the teeth)", apical: "apical (the tip)", laminal: "laminal (the blade)" } as const;
const RELEASE_NAME = { unreleased: "unreleased (held, no burst)", nasal: "through the nose", lateral: "at the tongue's sides" } as const;

/** a sound as written in the summary: its symbol with what Speak's transcription adds */
export function shown(s: Segment): string {
  const marks = markText(s);
  const asp = s.aspirated === false ? "˭" : s.aspirated === true && (s.vot === undefined || s.vot >= 0.07) ? "ʰ" : "";
  return s.ipa + marks + asp + (toneText(s) && (s.contour?.length ?? 0) > 1 ? toneText(s) : "");
}

function vowelPlace(s: Segment, inv: Inventory): [number, number, number] | null {
  if (s.vowelAt) return s.vowelAt;
  const v = inv.vowels.find((r) => r.ipa === s.ipa);
  return v ? [v.height, v.back, v.round ? 1 : 0] : null;
}

/** What differs between two sounds lined up with each other; null when nothing does. */
function differ(a: Segment, b: Segment, inv: Inventory, same: string[]): Difference | null {
  const what: string[] = [];
  const regions = new Set<Region>();
  const ca = inv.consonants.find((c) => c.ipa === a.ipa);
  const cb = inv.consonants.find((c) => c.ipa === b.ipa);
  if (ca && cb) {
    if (ca.place !== cb.place) {
      what.push(`place: ${ca.place} → ${cb.place}`);
      for (const r of [...placeRegions(ca.place), ...placeRegions(cb.place)]) regions.add(r);
    }
    if (ca.manner !== cb.manner) {
      what.push(`manner: ${ca.manner} → ${cb.manner}`);
      if (ca.manner === "nasal" || cb.manner === "nasal") regions.add("velum");
      for (const r of placeRegions(cb.place)) regions.add(r);
    }
    if (ca.voiced !== cb.voiced) {
      what.push(`voicing: ${ca.voiced ? "voiced" : "voiceless"} → ${cb.voiced ? "voiced" : "voiceless"}`);
      regions.add("larynx");
    }
    const [pa, pb] = [aspiration(a), aspiration(b)];
    if (pa !== pb) {
      what.push(`release: ${pa ?? "as English says it"} → ${pb ?? "as English says it"}`);
      regions.add("larynx");
    }
    if (what.length) {
      const kept = [ca.place === cb.place && `same place (${ca.place})`, ca.manner === cb.manner && `same manner (${ca.manner})`, ca.voiced === cb.voiced && (ca.voiced ? "both voiced" : "both voiceless")].filter(Boolean);
      if (kept.length) same.push(`${shown(a)} / ${shown(b)}: ${kept.join(", ")}`);
    }
  } else if (isVowel(a) && isVowel(b)) {
    const [va, vb] = [vowelPlace(a, inv), vowelPlace(b, inv)];
    if (a.ipa !== b.ipa && va && vb) {
      const dh = vb[0] - va[0], db = vb[1] - va[1];
      if (Math.abs(dh) >= 0.1) what.push(`tongue ${dh > 0 ? "lower (more open)" : "higher (closer)"}`);
      if (Math.abs(db) >= 0.1) what.push(`tongue ${db > 0 ? "further back" : "further front"}`);
      if (Math.abs(dh) >= 0.1 || Math.abs(db) >= 0.1) regions.add("tongue");
      if ((va[2] >= 0.5) !== (vb[2] >= 0.5)) {
        what.push(`lips ${vb[2] >= 0.5 ? "rounded" : "spread"} (were ${va[2] >= 0.5 ? "rounded" : "spread"})`);
        regions.add("lips");
      }
      if (!what.length) what.push(`a different vowel (${a.ipa} → ${b.ipa})`), regions.add("tongue");
    } else if (a.ipa !== b.ipa) {
      what.push(`${a.ipa} → ${b.ipa}`);
      regions.add("tongue");
    }
    if (!!a.nasalized !== !!b.nasalized) {
      what.push(b.nasalized ? "nasalised (soft palate down)" : "oral (soft palate up)");
      regions.add("velum");
    }
    // a tone, or (in Korean) the pitch a word starts on after its first consonant
    if (toneText(a) !== toneText(b)) {
      what.push(`pitch: ${pitchText(a)} → ${pitchText(b)}`);
      regions.add("larynx");
    }
  } else if (a.ipa !== b.ipa) {
    what.push(`${a.ipa} → ${b.ipa}`);
    for (const s of [a, b]) {
      const c = inv.consonants.find((x) => x.ipa === s.ipa);
      for (const r of c ? placeRegions(c.place) : ["tongue" as Region]) regions.add(r);
    }
  }
  // the airstream: the lungs', an ejective's raised larynx, an implosive's lowered one, a click's pocket
  const air = (s: Segment) => (s.ejective ? "ejective" : inv.consonants.find((c) => c.ipa === s.ipa)?.airstream ?? "pulmonic");
  if (air(a) !== air(b)) {
    what.push(`airstream: ${air(a)} → ${air(b)}`);
    for (const x of [air(a), air(b)]) if (x === "ejective" || x === "implosive") regions.add("larynx");
    if (air(a) === "click" || air(b) === "click") regions.add("tongue");
  }
  // a secondary articulation (ʷ ˠ ˤ) and devoicing (n̥), on any sound
  if (a.secondary !== b.secondary) {
    what.push(`secondary articulation: ${a.secondary ?? "none"} → ${b.secondary ?? "none"}`);
    for (const sec of [a.secondary, b.secondary]) if (sec) regions.add(sec === "labialized" ? "lips" : "tongue");
  }
  // the tongue's tip or blade (t̪ t̺ t̻), and how a stop lets go (p̚ tⁿ tˡ)
  if (a.tip !== b.tip) {
    what.push(`tongue contact: ${a.tip ? TIP_NAME[a.tip] : "as the sound is"} → ${b.tip ? TIP_NAME[b.tip] : "as the sound is"}`);
    regions.add("tip");
  }
  if (a.release !== b.release) {
    what.push(`lets go: ${a.release ? RELEASE_NAME[a.release] : "released"} → ${b.release ? RELEASE_NAME[b.release] : "released"}`);
    for (const r of [a.release, b.release]) {
      if (r === "nasal") regions.add("velum");
      if (r === "lateral") regions.add("tip");
      if (r === "unreleased") {
        // held at its place, the glottis shut behind it
        regions.add("larynx");
        const c = inv.consonants.find((x) => x.ipa === b.ipa);
        for (const p of c ? placeRegions(c.place) : []) regions.add(p);
      }
    }
  }
  if (!!a.devoiced !== !!b.devoiced) {
    what.push(b.devoiced ? "devoiced (folds apart)" : "voiced again (folds together)");
    regions.add("larynx");
  }
  // length: an explicit one, or a length mark, that differs by more than a fifth
  if (a.dur !== undefined && b.dur !== undefined && Math.abs(a.dur - b.dur) > 0.2 * Math.max(a.dur, b.dur)) {
    what.push(`length: ${Math.round(a.dur * 1000)} → ${Math.round(b.dur * 1000)} ms`);
  }
  if (!what.length) return null;
  return { a: shown(a), b: shown(b), what, regions: ORDER.filter((r) => regions.has(r)) };
}

/** Line up two utterances' sounds (fewest substitutions, insertions and deletions) and say what differs. */
export function compare(aSegs: Segment[], bSegs: Segment[], inv: Inventory): Comparison {
  const A = aSegs.filter((s) => s.ipa !== "_"), B = bSegs.filter((s) => s.ipa !== "_");
  const n = A.length, m = B.length;
  // edit distance on symbols, then back through it for the pairs
  const d: number[][] = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (A[i - 1].ipa === B[j - 1].ipa ? 0 : 1));
  const pairs: [Segment | null, Segment | null][] = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + (A[i - 1].ipa === B[j - 1].ipa ? 0 : 1)) pairs.push([A[--i], B[--j]]);
    else if (i > 0 && d[i][j] === d[i - 1][j] + 1) pairs.push([A[--i], null]);
    else pairs.push([null, B[--j]]);
  }
  pairs.reverse();
  const diffs: Difference[] = [];
  const same: string[] = [];
  for (const [a, b] of pairs) {
    if (a && b) {
      const df = differ(a, b, inv, same);
      if (df) diffs.push(df);
    } else {
      const s = (a ?? b)!;
      const c = inv.consonants.find((x) => x.ipa === s.ipa);
      diffs.push({ a: a ? shown(a) : null, b: b ? shown(b) : null, what: [a ? `only A has ${shown(a)}` : `only B has ${shown(b!)}`], regions: c ? placeRegions(c.place) : isVowel(s) ? ["tongue"] : [] });
    }
  }
  const regions = ORDER.filter((r) => diffs.some((x) => x.regions.includes(r)));
  return { diffs, regions, same };
}

/** what the face lights up: the regions of the comparison on show (none: nothing) */
export const highlight: { regions: Region[] } = { regions: [] };
