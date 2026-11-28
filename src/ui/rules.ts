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
 *   low, extra-low (or 5 … 1, H M L). `unmarked` gives a vowel with no tone mark a level.
 * - `setting`: `lowercase` on|off (default on: IPA has no capitals), `aspiration` on|off (default:
 *   the engine's English rule).
 * Lines starting with # and empty lines are skipped; a header row (`type,…`) is optional.
 * Types and levels also read in Korean (글자 성조 설정; 최고 고 중 저 최저).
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

/** spacing tone letters and accents as people type them in a table, and the combining mark they stand for */
const SPACING: Record<string, string> = {
  "ˊ": "́", "´": "́", "ˋ": "̀", "`": "̀", "ˈ": "̍", "ˉ": "̄", "¯": "̄",
  "ˇ": "̌", "ˆ": "̂", "^": "̂", "¨": "̈", "˝": "̋", "˜": "̃", "~": "̃",
};

const TYPES: Record<string, "letter" | "tone" | "setting"> = {
  letter: "letter", letters: "letter", 글자: "letter",
  tone: "tone", tones: "tone", 성조: "tone",
  setting: "setting", settings: "setting", 설정: "setting",
};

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
  const r: Rules = { letters: [], tones: new Map(), unmarked: null, lowercase: true, aspiration: null, count: 0, errors: [] };
  csvRows(csv).forEach((cells, i) => {
    const line = i + 1;
    const [type = "", from = "", to = ""] = cells.map((c) => c.trim());
    if (!type || type.startsWith("#")) return;
    const kind = TYPES[type.toLowerCase()];
    if (!kind) {
      if (i === 0 && type.toLowerCase() === "type") return; // a header row
      r.errors.push(`Line ${line}: "${type}" is not a type (letter, tone or setting)`);
      return;
    }
    // a row not filled in yet (the editor's new row): nothing to read, nothing wrong
    if (!from && !to) return;
    if (kind === "letter") {
      if (!from) return void r.errors.push(`Line ${line}: a letter rule needs "from"`);
      r.letters.push([from.normalize("NFD"), to.normalize("NFD")]);
    } else if (kind === "tone") {
      const level = LEVELS[to.toLowerCase()];
      if (!level) return void r.errors.push(`Line ${line}: "${to}" is not a level (extra-high, high, mid, low, extra-low)`);
      if (UNMARKED.has(from.toLowerCase())) r.unmarked = LEVEL_MARK[level];
      else {
        const mark = markOf(from);
        if (!mark) return void r.errors.push(`Line ${line}: "${from}" is not one tone mark`);
        r.tones.set(mark, LEVEL_MARK[level]);
      }
    } else {
      const v = to.toLowerCase();
      const flag = ON.has(v) ? true : OFF.has(v) ? false : null;
      if (flag === null) return void r.errors.push(`Line ${line}: "${to}" is not on or off`);
      if (from.toLowerCase() === "lowercase") r.lowercase = flag;
      else if (from.toLowerCase() === "aspiration") r.aspiration = flag;
      else return void r.errors.push(`Line ${line}: "${from}" is not a setting (lowercase, aspiration)`);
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

export type RowType = "letter" | "tone" | "setting" | "comment";

/** One row of the rules table. A comment row is a `#` line: only `note` is used. */
export interface RuleRow {
  type: RowType;
  from: string;
  to: string;
  note: string;
}

export const TONE_LEVELS = ["extra-high", "high", "mid", "low", "extra-low"] as const;
export const SETTINGS = ["lowercase", "aspiration"] as const;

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
