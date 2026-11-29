/**
 * Numbers in Speak's text, said as words: the readers have no words for digits, so "123" said
 * nothing. Which language reads a number follows the script around it (Hangul, kana, Han, Cyrillic),
 * else the words' language (English or Turkish). Whole numbers to the trillions, a decimal point,
 * and thousands written with commas (1,234). Korean counts with native numbers before native
 * counters (3개 세 개, 1번째 첫 번째) and Sino ones otherwise (1500원 천오백 원); English reads ordinals
 * (21st); Mandarin says 两 before a measure word; Japanese counters are kana with their sound changes
 * (3つ みっつ, 1人 ひとり), other numbers Sino-Japanese; Mandarin numbers are characters its lexicon
 * reads, Russian ones carry stress marks for its reader.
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

// ---- counted things and ordinals: before the plain numbers, a number with what follows it

/** Korean native numbers to 99, as said before a counter (한 두 세 네, 스무) */
const KO_NATIVE_ONES = ["", "한", "두", "세", "네", "다섯", "여섯", "일곱", "여덟", "아홉"];
const KO_NATIVE_TENS = ["", "열", "스물", "서른", "마흔", "쉰", "예순", "일흔", "여든", "아흔"];
function koNative(n: number): string {
  if (n === 20) return "스무";
  return KO_NATIVE_TENS[Math.floor(n / 10)] + KO_NATIVE_ONES[n % 10];
}
/** counters counted with native numbers (세 개, 두 명, 스무 살, 열한 시), and with Sino ones (삼 개월,
 *  천오백 원, 삼 층): the longest match decides, so 개월 is Sino though 개 is native */
const KO_NATIVE_COUNTERS = ["개", "명", "살", "시간", "시", "마리", "권", "잔", "병", "그릇", "대", "장", "켤레", "벌", "송이", "군데", "가지", "사람", "달", "번"];
const KO_SINO_COUNTERS = ["개월", "년", "월", "일", "분", "초", "원", "층", "도", "주", "호", "번지", "퍼센트", "킬로", "미터", "인분"];

/** nouns a 번 number names (1번 출구, 3번 버스, 5번 문제): the number is then a Sino label */
const KO_LABELLED = ["출구", "버스", "방", "문제", "선수", "타자", "트랙", "게이트", "좌석", "자리", "홈", "승강장", "국도", "채널", "테이블", "창구", "칸", "사물함", "레인", "라인", "곡", "항목", "질문", "답", "마을버스", "번호"];

function koreanCounted(text: string): string {
  const counters = [...KO_NATIVE_COUNTERS.map((c) => [c, true] as const), ...KO_SINO_COUNTERS.map((c) => [c, false] as const)].sort((a, b) => b[0].length - a[0].length);
  const alt = counters.map(([c]) => c).join("|");
  return text
    // ordinals: 1번째 첫 번째, 2번째 두 번째; 제3 제삼 (Sino, below)
    .replace(/(\d+)\s*번째/g, (m, d) => {
      const n = Number(d);
      return n >= 1 && n <= 99 ? `${n === 1 ? "첫" : koNative(n)} 번째` : m;
    })
    // 번 naming something is Sino (1번 출구 일 번 출구, 제3번 제삼 번); counting times it is native
    // (세 번), below: a label is told by the noun after it, or 제 before
    .replace(new RegExp(`(제\\s*)?(\\d+)\\s*번(?=\\s*(${KO_LABELLED.join("|")}))`, "g"), (_m, je: string | undefined, d: string) => `${je ? "제" : ""}${ko(Number(d))} 번`)
    .replace(/제\s*(\d+)\s*번/g, (_m, d: string) => `제${ko(Number(d))} 번`)
    .replace(new RegExp(`(\\d+)\\s*(${alt})`, "g"), (m, d: string, c: string) => {
      const n = Number(d);
      const native = counters.find(([x]) => x === c)![1];
      // native numbers stop at 99: 100 개 is 백 개
      if (native && n >= 1 && n <= 99) return `${koNative(n)} ${c}`;
      return `${ko(n)} ${c}`;
    });
}

/** English ordinals: 1st first, 22nd twenty-second, 3rd third, 12th twelfth */
function englishOrdinals(text: string): string {
  const IRREGULAR: Record<string, string> = { one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth" };
  return text.replace(/\b(\d+)(st|nd|rd|th)\b/gi, (m, d) => {
    const n = Number(d);
    if (!Number.isSafeInteger(n) || n >= 1e15) return m;
    return en(n).replace(/([a-z]+)$/, (w) => IRREGULAR[w] ?? (w.endsWith("y") ? w.slice(0, -1) + "ieth" : w + "th"));
  });
}

/** Mandarin: 2 before a measure word is 两 (两个, 两本, 两点); 第 numbers are ordinals and keep 二 */
const ZH_MEASURES = "个本张位只杯条件次天岁点斤块辆双种瓶碗口家台部首句篇节课分";
function mandarinCounted(text: string): string {
  return text.replace(new RegExp(`(^|[^\\d第])2([${ZH_MEASURES}])`, "g"), "$1两$2");
}

/** Japanese counters in kana, with their sound changes (the reader takes no kanji) */
const JA_TSU = ["", "ひとつ", "ふたつ", "みっつ", "よっつ", "いつつ", "むっつ", "ななつ", "やっつ", "ここのつ", "とお"];
const JA_SMALL: Record<string, (n: number) => string | null> = {
  // 人: ひとり ふたり, then -にん (よにん)
  人: (n) => (n === 1 ? "ひとり" : n === 2 ? "ふたり" : n === 4 ? "よにん" : ja(n) + "にん"),
  // つ: native to ten
  つ: (n) => (n >= 1 && n <= 10 ? JA_TSU[n] : null),
  // 個: いっこ ろっこ はっこ じゅっこ
  個: (n) => ({ 1: "いっこ", 6: "ろっこ", 8: "はっこ", 10: "じゅっこ" } as Record<number, string>)[n] ?? ja(n) + "こ",
  // 本: いっぽん さんぼん ろっぽん はっぽん じゅっぽん
  本: (n) => ({ 1: "いっぽん", 3: "さんぼん", 6: "ろっぽん", 8: "はっぽん", 10: "じゅっぽん" } as Record<number, string>)[n] ?? ja(n) + "ほん",
  // 匹: いっぴき さんびき ろっぴき はっぴき じゅっぴき
  匹: (n) => ({ 1: "いっぴき", 3: "さんびき", 6: "ろっぴき", 8: "はっぴき", 10: "じゅっぴき" } as Record<number, string>)[n] ?? ja(n) + "ひき",
  // 歳: いっさい はっさい じゅっさい, 20 はたち
  歳: (n) => ({ 1: "いっさい", 8: "はっさい", 10: "じゅっさい", 20: "はたち" } as Record<number, string>)[n] ?? ja(n) + "さい",
  // 回 (times): いっかい ろっかい はっかい じゅっかい
  回: (n) => ({ 1: "いっかい", 6: "ろっかい", 8: "はっかい", 10: "じゅっかい" } as Record<number, string>)[n] ?? ja(n) + "かい",
  // 円 (yen) and 時 (o'clock): よじ, くじ
  円: (n) => ja(n) + "えん",
  時: (n) => ({ 4: "よじ", 7: "しちじ", 9: "くじ" } as Record<number, string>)[n] ?? ja(n) + "じ",
};
function japaneseCounted(text: string): string {
  return text.replace(new RegExp(`(\\d+)(${Object.keys(JA_SMALL).join("|")})`, "g"), (m, d: string, c: string) => {
    const said = JA_SMALL[c](Number(d));
    return said ? ` ${said} ` : m;
  });
}

/** Russian ordinal stems to 20, the tens and 100, and whether the ending takes the stress (второ́й) */
const RU_ORD: Record<number, [string, boolean]> = {
  1: ["пе́рв", false], 2: ["втор", true], 4: ["четвёрт", false], 5: ["пя́т", false], 6: ["шест", true], 7: ["седьм", true], 8: ["восьм", true], 9: ["девя́т", false], 10: ["деся́т", false],
  20: ["двадца́т", false], 30: ["тридца́т", false], 40: ["сороков", true], 50: ["пятидеся́т", false], 60: ["шестидеся́т", false], 70: ["семидеся́т", false], 80: ["восьмидеся́т", false], 90: ["девяно́ст", false], 100: ["со́т", false], 1000: ["ты́сячн", false],
};
for (let t = 11; t <= 19; t++) RU_ORD[t] = [RU_TEENS[t - 10].replace(/ь$/, ""), false];

/** a Russian ordinal's endings by the written one: [after a plain stem, stressed, for тре́тий] */
type RuCase = "m" | "f" | "n" | "go" | "mu" | "m_" | "kh" | "yu";
const RU_ENDINGS: Record<RuCase, [string, string, string]> = {
  m: ["ый", "о́й", "тре́тий"],
  f: ["ая", "а́я", "тре́тья"],
  n: ["ое", "о́е", "тре́тье"],
  go: ["ого", "о́го", "тре́тьего"],
  mu: ["ому", "о́му", "тре́тьему"],
  m_: ["ом", "о́м", "тре́тьем"],
  kh: ["ых", "ы́х", "тре́тьих"],
  yu: ["ую", "у́ю", "тре́тью"],
};

/** a Russian ordinal (1-й пе́рвый, 2-я втора́я, 3-е тре́тье, 5-го пя́того, 21-й два́дцать пе́рвый) to 199 and 1000 */
function ruOrdinal(n: number, c: RuCase): string | null {
  const last = (k: number): string | null => {
    if (k === 3) return RU_ENDINGS[c][2];
    const s = RU_ORD[k];
    if (!s) return null;
    return s[0] + RU_ENDINGS[c][s[1] ? 1 : 0];
  };
  if (n === 1000 || n <= 20 || (n < 100 && n % 10 === 0) || n === 100) return last(n);
  if (n < 100) {
    const l = last(n % 10);
    return l && `${RU_TENS[Math.floor(n / 10)]} ${l}`;
  }
  if (n < 200) {
    const rest = ruOrdinal(n - 100, c);
    return rest && `сто ${rest}`;
  }
  return null;
}

/** Russian ordinals written with their ending (1-й, 2-я, 3-е, 5-го, 2-му, 4-м, 10-х, 3-ю, or the full
 *  ending); the written ending picks the case (a feminine -й or an instrumental -м reads as the
 *  masculine and the prepositional) */
function russianOrdinals(text: string): string {
  return text.replace(/(\d+)-(ого|го|ому|му|ом|ым|м|ых|х|ую|ю|ый|ой|ий|й|ая|я|ое|е)(?![а-яё])/gi, (m, d: string, end: string) => {
    const e = end.toLowerCase();
    const c: RuCase = e.endsWith("го") ? "go" : e.endsWith("му") ? "mu" : e.endsWith("м") ? "m_" : e.endsWith("х") ? "kh" : e.endsWith("ю") ? "yu" : e.endsWith("я") ? "f" : e.endsWith("е") ? "n" : "m";
    return ruOrdinal(Number(d), c) ?? m;
  });
}

const COUNTED: Partial<Record<NumberLang, (t: string) => string>> = { ko: koreanCounted, en: englishOrdinals, zh: mandarinCounted, ja: japaneseCounted, ru: russianOrdinals };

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
  // counted things and ordinals first (세 개, first, 两个, みっつ), then the plain numbers left
  const counted = COUNTED[lang]?.(text) ?? text;
  return counted.replace(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g, (m) => {
    const [whole, frac] = m.replace(/,/g, "").split(".");
    const n = Number(whole);
    if (!Number.isSafeInteger(n) || n >= 1e15) return m;
    const said = SAY[lang](n);
    const dec = frac ? ` ${POINT[lang]} ${[...frac].map((d) => DIGIT[lang](Number(d))).join(lang === "ja" || lang === "zh" ? "" : " ")}` : "";
    // Japanese and Mandarin run their words together; a space keeps them apart from the text around
    return lang === "ja" || lang === "zh" ? ` ${said}${dec.replace(/ /g, "")} ` : ` ${said}${dec} `;
  }).replace(/ {2,}/g, " ").replace(/ ([.,!?;:])/g, "$1").trim();
}
