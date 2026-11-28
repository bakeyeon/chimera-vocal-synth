/**
 * Reading rules for Speak: how a source writes a language, as rows of a CSV, so text copied from a
 * grammar can be said as written there. The rules turn it into IPA; the IPA path does the rest.
 *
 *   type,from,to,note
 *   letter,α,a,the source writes /a/ with Greek alpha
 *   tone,ˈ,mid,mid or raised-low
 *   tone,unmarked,low,a vowel with no tone mark
 *   setting,aspiration,off,no English aspiration of p t k
 *
 * - `letter`: replace `from` with `to` (longest first, one pass: what a rule writes is not read again).
 * - `tone`: a tone mark (spacing ˊ ˋ ˈ ˉ ˇ ˆ ¨ or combining) means this level: extra-high, high, mid,
 *   low, extra-low (or 5 … 1, H M L), or this contour: rising, falling, high-rising, low-rising,
 *   rising-falling, or its tone letters or digits (˨˩˦, 214). `unmarked` gives a vowel with no tone
 *   mark a level.
 * - `setting`: `lowercase` on|off (default on: IPA has no capitals), `aspiration` on|off (default:
 *   the engine's English rule), `accent-stress` on|off (default off: an acute or grave on a vowel left
 *   after the letter rules marks stress, as in Spanish qué, instead of a tone).
 * A language's inventory, for the charts (it changes no letters):
 * - `language`: its name (`from`).
 * - `consonant`: a consonant it has: `phoneme`, or `allophone` (shown in parentheses).
 * - `vowel`: a vowel it has and where on the vowel chart: `to` = "height backness [rounding]", each
 *   0 … 1 (height 0 close … 1 open, backness 0 front … 1 back, rounding 0 spread … 1 round; unsaid:
 *   the symbol's own; an empty `to`: the symbol's own place). The voice says the vowel there
 *   (`Segment::vowel_at`).
 * Lines starting with # and empty lines are skipped; a header row (`type,…`) is optional.
 * Types and levels also read in Korean (글자 성조 설정 언어 자음 모음; 최고 고 중 저 최저).
 */

/** the IPA diacritic of each level tone (`Segment::tone`'s scale) */
const LEVEL_MARK: Record<number, string> = { 5: "̋", 4: "́", 3: "̄", 2: "̀", 1: "̏" };

const LEVELS: Record<string, number> = {
  "extra-high": 5, "extra high": 5, xh: 5, "5": 5, 최고: 5,
  high: 4, h: 4, "4": 4, 고: 4,
  mid: 3, m: 3, "3": 3, 중: 3,
  low: 2, l: 2, "2": 2, 저: 2,
  "extra-low": 1, "extra low": 1, xl: 1, "1": 1, 최저: 1,
};

/** the IPA chart's contour diacritics, by name */
const CONTOURS: Record<string, string> = {
  rising: "\u030C", falling: "\u0302", "high-rising": "\u1DC4", "high rising": "\u1DC4",
  "low-rising": "\u1DC5", "low rising": "\u1DC5", "rising-falling": "\u1DC8", "rising falling": "\u1DC8",
  상승: "\u030C", 하강: "\u0302",
};
const CHAO = ["", "˩", "˨", "˧", "˦", "˥"];

/** a tone row's value as what replaces the mark: a level's or contour's diacritic, or tone letters
 *  (from letters or Chao digits, 2 to 3 of them), written after the vowel like the mark was */
function toneValue(to: string): string | null {
  const t = to.trim().toLowerCase();
  if (LEVELS[t] && t.length > 1 || ["h", "m", "l", "xh", "xl"].includes(t)) return LEVEL_MARK[LEVELS[t]];
  if (CONTOURS[t]) return CONTOURS[t];
  if (/^[˥˦˧˨˩]{1,3}$/u.test(t)) return t;
  if (/^[1-5]{1,3}$/.test(t)) return t.length === 1 ? LEVEL_MARK[Number(t)] : [...t].map((d) => CHAO[Number(d)]).join("");
  return LEVELS[t] ? LEVEL_MARK[LEVELS[t]] : null;
}

/** spacing tone letters and accents as people type them in a table, and the combining mark they stand for */
const SPACING: Record<string, string> = {
  "ˊ": "́", "´": "́", "ˋ": "̀", "`": "̀", "ˈ": "̍", "ˉ": "̄", "¯": "̄",
  "ˇ": "̌", "ˆ": "̂", "^": "̂", "¨": "̈", "˝": "̋", "˜": "̃", "~": "̃",
};

type Kind = "letter" | "tone" | "setting" | "language" | "consonant" | "vowel";
const TYPES: Record<string, Kind> = {
  letter: "letter", letters: "letter", 글자: "letter",
  tone: "tone", tones: "tone", 성조: "tone",
  setting: "setting", settings: "setting", 설정: "setting",
  language: "language", 언어: "language",
  consonant: "consonant", consonants: "consonant", 자음: "consonant",
  vowel: "vowel", vowels: "vowel", 모음: "vowel",
};

/** a consonant's place in the language: in its inventory, or a variant of something that is */
export type Status = "phoneme" | "allophone";
const STATUS: Record<string, Status> = { phoneme: "phoneme", "": "phoneme", 음소: "phoneme", allophone: "allophone", "(allophone)": "allophone", 변이음: "allophone" };

/** "0.8 0.5" or "0.8 0.5 1" → [height, backness, rounding or null], each 0 … 1; null if not that */
export function parsePlace(s: string): [number, number, number | null] | null {
  const n = s.trim().split(/[\s;/]+/).filter(Boolean).map(Number);
  if ((n.length !== 2 && n.length !== 3) || n.some((x) => !Number.isFinite(x) || x < 0 || x > 1)) return null;
  return [n[0], n[1], n.length === 3 ? n[2] : null];
}

/** [height, backness, rounding] → the `to` of a vowel row, two decimals */
export function placeText(p: [number, number, number | null]): string {
  return p.filter((x): x is number => x !== null).map((x) => x.toFixed(2)).join(" ");
}

/** the vowel letters the engine knows (ipa.rs `VOWEL_CHARS`), for `unmarked` */
const VOWELS = new Set("iyɨʉɯuɪʏʊeøɘɵɤoəɛœɜɞʌɔæɐaɶɑɒɝɚɿʅ");
const UNMARKED = new Set(["unmarked", "none", "(none)", "표시 없음", "없음"]);
const ON = new Set(["on", "yes", "true", "1", "켬"]);
const OFF = new Set(["off", "no", "false", "0", "끔"]);

export interface Rules {
  /** [from, to], NFD, longest `from` first */
  letters: [string, string][];
  /** combining mark → the IPA level-tone mark it means */
  tones: Map<string, string>;
  /** the IPA mark a vowel with no tone mark gets, or none */
  unmarked: string | null;
  lowercase: boolean;
  /** false: voiceless stops are said unaspirated; null: the engine's English rule */
  aspiration: boolean | null;
  /** an acute or grave on a vowel marks stress, not tone */
  accentStress: boolean;
  /** the language's name, if a row gives one */
  language: string | null;
  /** consonants the language has */
  consonants: Map<string, Status>;
  /** vowels the language has, at their place on the chart (null: the symbol's own place; rounding
   *  null: the symbol's own rounding) */
  vowels: Map<string, [number, number, number | null] | null>;
  /** how many rules were read */
  count: number;
  /** one line per row that could not be read */
  errors: string[];
}

/** CSV rows (RFC 4180: quoted fields may hold commas, quotes doubled, newlines). */
export function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
    } else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** the combining mark a `from` cell names: a spacing accent, a combining mark (on a dotted circle or not) */
function markOf(s: string): string | null {
  const t = s.normalize("NFD").replace(/◌/g, "").trim();
  if (SPACING[t]) return SPACING[t];
  const marks = [...t].filter((c) => /\p{M}/u.test(c));
  return marks.length === 1 && [...t].length === 1 ? marks[0] : null;
}

export function parseRules(csv: string): Rules {
  const r: Rules = { letters: [], tones: new Map(), unmarked: null, lowercase: true, aspiration: null, accentStress: false, language: null, consonants: new Map(), vowels: new Map(), count: 0, errors: [] };
  csvRows(csv).forEach((cells, i) => {
    const line = i + 1;
    const [type = "", from = "", to = ""] = cells.map((c) => c.trim());
    if (!type || type.startsWith("#")) return;
    const kind = TYPES[type.toLowerCase()];
    if (!kind) {
      if (i === 0 && type.toLowerCase() === "type") return; // a header row
      r.errors.push(`Line ${line}: "${type}" is not a type (letter, tone, setting, language, consonant, vowel)`);
      return;
    }
    // a row not filled in yet (the editor's new row): nothing to read, nothing wrong
    if (!from && !to) return;
    if (kind === "letter") {
      if (!from) return void r.errors.push(`Line ${line}: a letter rule needs "from"`);
      r.letters.push([from.normalize("NFD"), to.normalize("NFD")]);
    } else if (kind === "tone") {
      const value = toneValue(to);
      if (!value) return void r.errors.push(`Line ${line}: "${to}" is not a tone (extra-high, high, mid, low, extra-low; rising, falling; or tone letters such as ˧˥ or 35)`);
      if (UNMARKED.has(from.toLowerCase())) {
        const level = LEVELS[to.trim().toLowerCase()];
        if (!level) return void r.errors.push(`Line ${line}: a vowel with no mark takes a level, not "${to}"`);
        r.unmarked = LEVEL_MARK[level];
      } else {
        const mark = markOf(from);
        if (!mark) return void r.errors.push(`Line ${line}: "${from}" is not one tone mark`);
        r.tones.set(mark, value);
      }
    } else if (kind === "language") {
      if (!from) return void r.errors.push(`Line ${line}: a language row needs its name in "from"`);
      r.language = from;
    } else if (kind === "consonant") {
      const status = STATUS[to.toLowerCase()];
      if (!from) return void r.errors.push(`Line ${line}: a consonant row needs the consonant in "from"`);
      if (!status) return void r.errors.push(`Line ${line}: "${to}" is not phoneme or allophone`);
      r.consonants.set(from.normalize("NFC"), status);
    } else if (kind === "vowel") {
      const place = to ? parsePlace(to) : null;
      if (!from) return void r.errors.push(`Line ${line}: a vowel row needs the vowel in "from"`);
      if (to && !place) return void r.errors.push(`Line ${line}: "${to}" is not a place: height and backness (and rounding), 0 to 1`);
      r.vowels.set(from.normalize("NFC"), place);
    } else {
      const v = to.toLowerCase();
      const flag = ON.has(v) ? true : OFF.has(v) ? false : null;
      if (flag === null) return void r.errors.push(`Line ${line}: "${to}" is not on or off`);
      if (from.toLowerCase() === "lowercase") r.lowercase = flag;
      else if (from.toLowerCase() === "aspiration") r.aspiration = flag;
      else if (from.toLowerCase() === "accent-stress") r.accentStress = flag;
      else return void r.errors.push(`Line ${line}: "${from}" is not a setting (lowercase, aspiration, accent-stress)`);
    }
    r.count++;
  });
  r.letters.sort((a, b) => b[0].length - a[0].length);
  return r;
}

const TONE_MARKS = new Set(Object.values(LEVEL_MARK));
/** voiceless stops that `aspiration,off` says unaspirated, and what may follow one inside an affricate */
const STOPS = new Set("ptkcqʈ");
const AFFRICATE_TAIL = new Set("sʃɕʂfθxχ");

/** Text as the source writes it → IPA for the Speak box. */
export function applyRules(text: string, r: Rules): string {
  let s = text.normalize("NFD");
  // lowercase the text and the rules' `from` alike, so a rule written with a capital still applies
  const letters = r.lowercase ? r.letters.map(([from, to]): [string, string] => [from.toLowerCase(), to]) : r.letters;
  if (r.lowercase) s = s.toLowerCase();
  // letters and tone marks, in one pass
  let out = "";
  for (let i = 0; i < s.length; ) {
    const hit = letters.find(([from]) => from && s.startsWith(from, i));
    if (hit) {
      out += hit[1];
      i += hit[0].length;
      continue;
    }
    const c = s[i];
    out += r.tones.get(c) ?? c;
    i++;
  }
  // a written accent left on a vowel marks its stress (Spanish qué: the que rule took the letters)
  if (r.accentStress) out = out.replace(new RegExp(`([${[...VOWELS].join("")}])[\\u0301\\u0300]`, "gu"), "ˈ$1");
  // a vowel whose run of marks has no tone gets the unmarked level
  if (r.unmarked) {
    const cs = [...out];
    let marked = "";
    for (let i = 0; i < cs.length; i++) {
      marked += cs[i];
      if (!VOWELS.has(cs[i])) continue;
      let j = i + 1;
      while (j < cs.length && (/\p{M}/u.test(cs[j]) || cs[j] === "ː")) j++;
      const run = cs.slice(i + 1, j);
      marked += run.join("") + (run.some((m) => TONE_MARKS.has(m)) ? "" : r.unmarked);
      i = j - 1;
    }
    out = marked;
  }
  if (r.aspiration === false) {
    const cs = [...out];
    out = cs.map((c, i) => (STOPS.has(c) && !["ʰ", "˭"].includes(cs[i + 1]) && !AFFRICATE_TAIL.has(cs[i + 1]) ? c + "˭" : c)).join("");
  }
  return out.normalize("NFC");
}

// ---- the editor's rows: one rule per row, typed into fields, kept as CSV

export type RowType = Kind | "comment";

/** One row of the rules table. A comment row is a `#` line: only `note` is used. */
export interface RuleRow {
  type: RowType;
  from: string;
  to: string;
  note: string;
}

export const TONE_LEVELS = ["extra-high", "high", "mid", "low", "extra-low", "rising", "falling", "high-rising", "low-rising", "rising-falling"] as const;
export const SETTINGS = ["lowercase", "aspiration", "accent-stress"] as const;

/** CSV → rows. A line the table can't show as a rule (an unknown type) becomes a comment holding it, so nothing is lost. */
export function csvToRows(csv: string): RuleRow[] {
  const out: RuleRow[] = [];
  csvRows(csv).forEach((cells, i) => {
    if (cells.every((c) => c.trim() === "")) return;
    const first = cells[0].trim();
    if (first.startsWith("#")) return void out.push({ type: "comment", from: "", to: "", note: cells.join(",").trim().replace(/^#\s?/, "") });
    if (i === 0 && first.toLowerCase() === "type") return;
    const kind = TYPES[first.toLowerCase()];
    const [, from = "", to = "", ...rest] = cells.map((c) => c.trim());
    if (kind) out.push({ type: kind, from, to, note: rest.join(", ") });
    else out.push({ type: "comment", from: "", to: "", note: cells.join(",") });
  });
  return out;
}

const quote = (s: string) => (/[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** rows → CSV, with the header */
export function rowsToCsv(rows: RuleRow[]): string {
  const lines = rows.map((r) => (r.type === "comment" ? `# ${r.note}`.trimEnd() : [r.type, r.from, r.to, r.note].map(quote).join(",").replace(/,+$/, "")));
  return ["type,from,to,note", ...lines].join("\n") + "\n";
}

/** what is wrong with one row, or null (an empty row is not wrong yet) */
export function rowError(row: RuleRow): string | null {
  if (row.type === "comment") return null;
  const e = parseRules(rowsToCsv([row])).errors[0];
  return e ? e.replace(/^Line \d+: /, "") : null;
}

// ---- the inventory charts edit the same CSV

/** whether `ipa` is a vowel letter the engine knows (a diphthong: each of its letters) */
export function isVowelLetter(ipa: string): boolean {
  return [...ipa].every((c) => VOWELS.has(c));
}

/** The rules with consonant `sym` marked `status` (null: unmarked): its row changed, added or removed. */
export function setConsonant(csv: string, sym: string, status: Status | null): string {
  const rows = csvToRows(csv);
  const i = rows.findIndex((r) => r.type === "consonant" && r.from.normalize("NFC") === sym);
  if (status === null) return i < 0 ? csv : rowsToCsv(rows.filter((_, j) => j !== i));
  if (i >= 0) rows[i] = { ...rows[i], to: status };
  else rows.push({ type: "consonant", from: sym, to: status, note: "" });
  return rowsToCsv(rows);
}

/** The next mark when a consonant is clicked in marking: unmarked → phoneme → allophone → unmarked. */
export function nextStatus(s: Status | undefined): Status | null {
  return s === undefined ? "phoneme" : s === "phoneme" ? "allophone" : null;
}

/** The rules with vowel `sym` at `place` (null: its own place; undefined: not in the language). */
export function setVowel(csv: string, sym: string, place: [number, number, number | null] | null | undefined): string {
  const rows = csvToRows(csv);
  const i = rows.findIndex((r) => r.type === "vowel" && r.from.normalize("NFC") === sym);
  if (place === undefined) return i < 0 ? csv : rowsToCsv(rows.filter((_, j) => j !== i));
  const to = place ? placeText(place) : "";
  if (i >= 0) rows[i] = { ...rows[i], to };
  else rows.push({ type: "vowel", from: sym, to, note: "" });
  return rowsToCsv(rows);
}

/** The rules with the language named `name` (empty: no language row). */
export function setLanguage(csv: string, name: string): string {
  const rows = csvToRows(csv);
  const i = rows.findIndex((r) => r.type === "language");
  if (!name.trim()) return i < 0 ? csv : rowsToCsv(rows.filter((_, j) => j !== i));
  if (i >= 0) rows[i] = { ...rows[i], from: name };
  else rows.unshift({ type: "language", from: name, to: "", note: "" });
  return rowsToCsv(rows);
}
