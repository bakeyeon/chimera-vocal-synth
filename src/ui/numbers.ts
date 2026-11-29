/**
 * Numbers in Speak's text, said as words: the readers have no words for digits, so "123" said
 * nothing. Which language reads a number follows the script around it (Hangul, kana, Han, Cyrillic),
 * else the words' language (English or Turkish). Whole numbers to the trillions, a decimal point,
 * and thousands written with commas (1,234). Korean reads Sino-Korean numbers (3개 → 삼개, where
 * one would say 세 개: counters aren't read), Japanese Sino-Japanese with its sound changes, Mandarin
 * as characters its lexicon reads, Russian with stress marks for its reader.
 */
export type NumberLang = "en" | "tr" | "ko" | "ja" | "zh" | "ru";

const EN_ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const EN_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const EN_SCALES = ["", "thousand", "million", "billion", "trillion"];

function en(n: number): string {
  if (n < 20) return EN_ONES[n];
  if (n < 100) return EN_TENS[Math.floor(n / 10)] + (n % 10 ? "-" + EN_ONES[n % 10] : "");
  if (n < 1000) return EN_ONES[Math.floor(n / 100)] + " hundred" + (n % 100 ? " " + en(n % 100) : "");
  const parts: string[] = [];
  for (let i = 0; n > 0; i++, n = Math.floor(n / 1000)) {
    const g = n % 1000;
    if (g) parts.unshift(en(g) + (EN_SCALES[i] ? " " + EN_SCALES[i] : ""));
  }
  return parts.join(" ");
}

const TR_ONES = ["", "bir", "iki", "üç", "dört", "beş", "altı", "yedi", "sekiz", "dokuz"];
const TR_TENS = ["", "on", "yirmi", "otuz", "kırk", "elli", "altmış", "yetmiş", "seksen", "doksan"];
const TR_SCALES = ["", "bin", "milyon", "milyar", "trilyon"];

/** Turkish: 100 is yüz and 1000 bin, not "bir yüz" or "bir bin" */
function tr(n: number): string {
  if (n === 0) return "sıfır";
  const below = (g: number) => [g >= 100 ? (Math.floor(g / 100) === 1 ? "" : TR_ONES[Math.floor(g / 100)] + " ") + "yüz" : "", TR_TENS[Math.floor(g / 10) % 10], TR_ONES[g % 10]].filter(Boolean).join(" ");
  const parts: string[] = [];
  for (let i = 0; n > 0; i++, n = Math.floor(n / 1000)) {
    const g = n % 1000;
    if (!g) continue;
    parts.unshift(i === 1 && g === 1 ? "bin" : [below(g), TR_SCALES[i]].filter(Boolean).join(" "));
  }
  return parts.join(" ");
}

const KO_DIGITS = ["", "일", "이", "삼", "사", "오", "육", "칠", "팔", "구"];
const KO_UNITS = ["", "십", "백", "천"];
const KO_GROUPS = ["", "만", "억", "조"];

/** Sino-Korean: 일 is left out before 십 백 천 (and 만 alone: 10000 is 만) */
function ko(n: number): string {
  if (n === 0) return "영";
  const four = (g: number) =>
    [3, 2, 1, 0]
      .map((p) => {
        const d = Math.floor(g / 10 ** p) % 10;
        return d === 0 ? "" : (d === 1 && p > 0 ? "" : KO_DIGITS[d]) + KO_UNITS[p];
      })
      .join("");
  const parts: string[] = [];
  for (let i = 0; n > 0; i++, n = Math.floor(n / 10000)) {
    const g = n % 10000;
    if (g) parts.unshift((i === 1 && g === 1 ? "" : four(g)) + KO_GROUPS[i]);
  }
  return parts.join(" ");
}

const JA_DIGITS = ["", "いち", "に", "さん", "よん", "ご", "ろく", "なな", "はち", "きゅう"];
const JA_GROUPS = ["", "まん", "おく", "ちょう"];

/** Sino-Japanese in hiragana, with the sound changes: さんびゃく ろっぴゃく はっぴゃく, さんぜん はっせん */
function ja(n: number): string {
  if (n === 0) return "ぜろ";
  const hundreds: Record<number, string> = { 1: "ひゃく", 3: "さんびゃく", 6: "ろっぴゃく", 8: "はっぴゃく" };
  const thousands: Record<number, string> = { 1: "せん", 3: "さんぜん", 8: "はっせん" };
  const four = (g: number) => {
    const [th, hu, te, on] = [Math.floor(g / 1000), Math.floor(g / 100) % 10, Math.floor(g / 10) % 10, g % 10];
    return [th ? thousands[th] ?? JA_DIGITS[th] + "せん" : "", hu ? hundreds[hu] ?? JA_DIGITS[hu] + "ひゃく" : "", te ? (te === 1 ? "" : JA_DIGITS[te]) + "じゅう" : "", JA_DIGITS[on]].join("");
  };
  const parts: string[] = [];
  for (let i = 0; n > 0; i++, n = Math.floor(n / 10000)) {
    const g = n % 10000;
    if (g) parts.unshift((i > 0 && g === 1 ? "いち" : four(g)) + JA_GROUPS[i]);
  }
  return parts.join("");
}

const ZH_DIGITS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
const ZH_UNITS = ["", "十", "百", "千"];
const ZH_GROUPS = ["", "万", "亿", "万亿"];

/** Mandarin as characters: 十一 not 一十一 at the start, 零 for a gap (一百零一), 两 before 百 千 万 亿 */
function zh(n: number): string {
  if (n === 0) return "零";
  const four = (g: number, lead: boolean) => {
    let out = "";
    let zero = false;
    for (const p of [3, 2, 1, 0]) {
      const d = Math.floor(g / 10 ** p) % 10;
      if (d === 0) {
        if (out) zero = true;
        continue;
      }
      if (zero) out += "零";
      zero = false;
      const digit = d === 2 && p >= 2 ? "两" : d === 1 && p === 1 && !out && lead ? "" : ZH_DIGITS[d];
      out += digit + ZH_UNITS[p];
    }
    return out;
  };
  const groups: number[] = [];
  for (let m = n; m > 0; m = Math.floor(m / 10000)) groups.push(m % 10000);
  let out = "";
  // a gap (an empty group, or one under 1000 after a higher one) is one 零, said only before what
  // follows it: 一万零五百, 一亿零五, but 两万
  let gap = false;
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (!g) {
      if (out) gap = true;
      continue;
    }
    if (out && (gap || g < 1000)) out += "零";
    gap = false;
    let w = four(g, !out);
    if (i > 0 && w === "二") w = "两";
    out += w + ZH_GROUPS[i];
  }
  return out;
}

// Russian, with stress marked by an acute for its reader
const RU_ONES = ["", "оди́н", "два", "три", "четы́ре", "пять", "шесть", "семь", "во́семь", "де́вять"];
const RU_TEENS = ["де́сять", "оди́ннадцать", "двена́дцать", "трина́дцать", "четы́рнадцать", "пятна́дцать", "шестна́дцать", "семна́дцать", "восемна́дцать", "девятна́дцать"];
const RU_TENS = ["", "", "два́дцать", "три́дцать", "со́рок", "пятьдеся́т", "шестьдеся́т", "се́мьдесят", "во́семьдесят", "девяно́сто"];
const RU_HUNDREDS = ["", "сто", "две́сти", "три́ста", "четы́реста", "пятьсо́т", "шестьсо́т", "семьсо́т", "восемьсо́т", "девятьсо́т"];
/** a scale word's three forms: after 1, after 2-4, after 5-20 and 0 */
const RU_SCALES: [string, string, string][] = [
  ["", "", ""],
  ["ты́сяча", "ты́сячи", "ты́сяч"],
  ["миллио́н", "миллио́на", "миллио́нов"],
  ["миллиа́рд", "миллиа́рда", "миллиа́рдов"],
  ["триллио́н", "триллио́на", "триллио́нов"],
];

function ru(n: number): string {
  if (n === 0) return "ноль";
  const below = (g: number, feminine: boolean) => {
    const t = g % 100;
    const ones = feminine && g % 10 === 1 && t !== 11 ? "одна́" : feminine && g % 10 === 2 && t !== 12 ? "две" : RU_ONES[g % 10];
    return [RU_HUNDREDS[Math.floor(g / 100)], t >= 10 && t < 20 ? RU_TEENS[t - 10] : RU_TENS[Math.floor(t / 10)], t >= 10 && t < 20 ? "" : ones].filter(Boolean).join(" ");
  };
  const form = (g: number) => {
    const t = g % 100, o = g % 10;
    return t >= 11 && t <= 14 ? 2 : o === 1 ? 0 : o >= 2 && o <= 4 ? 1 : 2;
  };
  const parts: string[] = [];
  for (let i = 0; n > 0; i++, n = Math.floor(n / 1000)) {
    const g = n % 1000;
    if (!g) continue;
    const word = below(g, i === 1);
    // 1000 is ты́сяча alone
    parts.unshift(i === 1 && g === 1 ? RU_SCALES[1][0] : [word, RU_SCALES[i][form(g)]].filter(Boolean).join(" "));
  }
  return parts.join(" ");
}

const SAY: Record<NumberLang, (n: number) => string> = { en, tr, ko, ja, zh, ru };
const POINT: Record<NumberLang, string> = { en: "point", tr: "virgül", ko: "점", ja: "てん", zh: "点", ru: "запята́я" };
/** digits after the point, one by one */
const DIGIT: Record<NumberLang, (d: number) => string> = { en: (d) => EN_ONES[d], tr: (d) => (d ? TR_ONES[d] : "sıfır"), ko: (d) => (d ? KO_DIGITS[d] : "영"), ja: (d) => (d ? JA_DIGITS[d] : "ぜろ"), zh: (d) => ZH_DIGITS[d], ru: (d) => (d ? RU_ONES[d] : "ноль") };

/** the language that reads the numbers in `text`: its script's, else the words' language */
export function numberLang(text: string, lang: "en" | "tr" = "en"): NumberLang {
  if (/\p{Script=Hangul}/u.test(text)) return "ko";
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return "ja";
  if (/\p{Script=Han}/u.test(text)) return "zh";
  if (/\p{Script=Cyrillic}/u.test(text)) return "ru";
  return lang;
}

/** Every number in `text` written out in `lang`'s words (numbers past a trillion stay as digits). */
export function spellNumbers(text: string, lang: NumberLang): string {
  return text.replace(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g, (m) => {
    const [whole, frac] = m.replace(/,/g, "").split(".");
    const n = Number(whole);
    if (!Number.isSafeInteger(n) || n >= 1e15) return m;
    const said = SAY[lang](n);
    const dec = frac ? ` ${POINT[lang]} ${[...frac].map((d) => DIGIT[lang](Number(d))).join(lang === "ja" || lang === "zh" ? "" : " ")}` : "";
    // Japanese and Mandarin run their words together; a space keeps them apart from the text around
    return lang === "ja" || lang === "zh" ? ` ${said}${dec.replace(/ /g, "")} ` : ` ${said}${dec} `;
  }).replace(/ {2,}/g, " ").replace(/ ([.,!?;:])/g, "$1").trim();
}
