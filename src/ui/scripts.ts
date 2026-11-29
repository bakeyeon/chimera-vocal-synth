/**
 * Text in scripts Sing's front ends read (Hangul, kana, Cyrillic, Han), turned into speech. Kept
 * apart from speech.ts, which needs the audio engine, so it can be tested on its own.
 */
import type { Phrase, Segment, Syllable } from "../wasm/types.ts";

/** Scripts Sing's front ends read and Speak's English and Turkish paths don't: Hangul, kana,
 *  Cyrillic and Han (Korean, Japanese, Russian, Mandarin). */
const SYLLABLE_SCRIPTS = /[\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Cyrillic}\p{Script=Han}]/u;

/** Whether Speak reads `text` through the song front ends (it has a script only they read). */
export function readsAsSyllables(text: string): boolean {
  return SYLLABLE_SCRIPTS.test(text);
}

/**
 * Sung syllables (the front ends' reading: Korean's sound rules and three stop series, Mandarin's
 * tones after sandhi, Japanese morae, Russian stress) → spoken phrases: each syllable's onset,
 * vowel and coda in order, words where the front end ends them, a phrase at each breath. Mandarin's
 * third tone dips in full (˨˩˦) only at a phrase's end, and is the low ˨˩ before another syllable.
 */
export function syllablesToPhrases(syls: Syllable[]): Phrase[] {
  const phrases: Phrase[] = [];
  let segments: Segment[] = [];
  let words: string[] = [];
  let word = "";
  const close = () => {
    if (word) words.push(word);
    if (segments.length) phrases.push({ segments, intonation: "statement", pause: 0.3, words });
    segments = [];
    words = [];
    word = "";
  };
  syls.forEach((syl, i) => {
    // a melisma carries a song's vowel to another note: nothing to say again
    if (syl.melisma) return;
    const last = syl.phraseEnd || i === syls.length - 1;
    const nucleus: Segment = { ...syl.nucleus };
    if (nucleus.contour?.join("") === "214" && !last) nucleus.contour = [2, 1];
    const segs: Segment[] = [...syl.onset, nucleus, ...syl.coda].map((g) => ({ ...g }));
    if (syl.wordEnd) segs[segs.length - 1].wordEnd = true;
    segments.push(...segs);
    word += syl.text;
    if (syl.wordEnd) {
      words.push(word);
      word = "";
    }
    if (syl.phraseEnd) close();
  });
  close();
  return phrases;
}
