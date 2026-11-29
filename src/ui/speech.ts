/**
 * Main-thread speech planning: text/IPA → phrases → gestural plan → worklet. In the plugin Rust plans
 * and plays, and this follows what it says (docs/plugin.md, "Speak").
 */
import { create } from "zustand";
import { inPlugin } from "../audio/pluginBridge.ts";
import type { BodyMix } from "../wasm/types.ts";
import { EnglishG2P, MandarinLexicon, hasHan, lyricsToSyllables, turkishPhrases, type Lang, type Phrase } from "../wasm/engine.ts";
import { readsAsSyllables, syllablesToPhrases } from "./scripts.ts";
import { numberLang, spellNumbers } from "./numbers.ts";
import { tokenizeIpa } from "../wasm/engine.ts";
import { planPhrases, type Plan, type Segment } from "../wasm/engine.ts";
import { engine } from "../audio/AudioEngine.ts";
import type { Gesture } from "../wasm/types.ts";
import { ipaPhraseTexts } from "./skipped.ts";
import { wordSpans, type WordSpan } from "./words.ts";

export const g2p = new EnglishG2P();
/** the Mandarin front end's lexicon, loaded when lyrics first have Han characters */
export const zh = new MandarinLexicon();

interface SpeechState {
  text: string;
  /** the text is IPA */
  ipa: boolean;
  rate: number;
  /** in the plugin: the lines a note says, and the next one */
  lines: string[];
  cursor: number;
  edit: (e: { text?: string; ipa?: boolean; rate?: number }) => void;
  setCursor: (i: number) => void;
}

export const useSpeech = create<SpeechState>((set) => ({
  text: "Hello. Can you hear me?",
  ipa: false,
  rate: 1,
  lines: [],
  cursor: 0,
  edit: (e) => {
    set(e);
    if (inPlugin) engine.pluginSpeech(e);
  },
  setCursor: (i) => {
    set({ cursor: i });
    engine.pluginSpeechCursor(i);
  },
}));

export interface SpokenPlan {
  plan: Plan;
  /** worklet-clock offset of the plan's time 0 (set when the worklet confirms) */
  offset: number | null;
  id: number;
  transcription: string;
  /** each word's span in the plan */
  words: WordSpan[];
}

let current: SpokenPlan | null = null;
/** the plan a stop cut short: its words are no longer being said */
let cutId = -1;
const listeners = new Set<(p: SpokenPlan | null) => void>();
engine.onPlanned((m) => {
  if (current && m.id === current.id) {
    current = { ...current, offset: m.t0 };
    for (const l of listeners) l(current);
  }
});

export function onPlan(l: (p: SpokenPlan | null) => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function currentPlan(): SpokenPlan | null {
  return current;
}

export function ipaToPhrases(text: string): Phrase[] {
  return ipaPhraseTexts(text).map((p) => ({ segments: tokenizeIpa(p), intonation: "statement" as const, pause: 0.3, words: [] }));
}

/** a level tone's IPA diacritic (Segment.tone, 5 … 1), written back after its vowel */
const TONE_MARK: Record<number, string> = { 5: "̋", 4: "́", 3: "̄", 2: "̀", 1: "̏" };

/** Chao's tone letters, level 1 … 5 */
const TONE_LETTER = ["", "˩", "˨", "˧", "˦", "˥"];

/** a vowel's tone as written back: a contour in tone letters after it, a level tone as its diacritic */
function toneText(s: Segment): string {
  if (s.contour && s.contour.length > 1) return s.contour.map((l) => TONE_LETTER[l] ?? "").join("");
  return s.tone ? TONE_MARK[s.tone] ?? "" : "";
}

/** a downstep or upstep, written before its vowel */
const registerText = (s: Segment) => (s.register ? (s.register < 0 ? "ꜜ" : "ꜛ").repeat(Math.abs(s.register)) : "");

/** a stop's aspiration as its front end set it: ʰ aspirated (Korean's long ㅍ, Mandarin's p), ˭ not
 *  (Korean's tense ㅃ); Korean's briefly aspirated lax ㅂ and English's rule are left plain */
function aspirationText(s: Segment): string {
  if (s.aspirated === false) return "˭";
  if (s.aspirated === true && (s.vot === undefined || s.vot >= 0.07)) return "ʰ";
  return "";
}

/** a secondary articulation and devoicing, written back as their IPA marks */
const SECONDARY_MARK = { labialized: "ʷ", velarized: "ˠ", pharyngealized: "ˤ" } as const;
const markText = (s: Segment) => (s.ejective ? "ʼ" : "") + (s.devoiced ? "\u0325" : "") + (s.secondary ? SECONDARY_MARK[s.secondary] : "");

export function transcribe(phrases: { segments: Segment[]; intonation?: string }[]): string {
  return phrases.map((p) => p.segments.map((s) => registerText(s) + (s.stress === 1 ? "ˈ" : s.stress === 2 ? "ˌ" : "") + s.ipa + markText(s) + aspirationText(s) + toneText(s) + (s.wordEnd ? " " : "")).join("").trim() + (p.intonation === "question" ? "?" : "")).join(" | ");
}

export function speakPhrases(phrases: { segments: Segment[]; intonation?: "statement" | "question" | "flat"; pause?: number; words?: string[] }[], o: { body: BodyMix; rate: number; f0: number; englishSpeech?: boolean }): SpokenPlan {
  const plan = planPhrases(phrases, { ...o, t0: 0 });
  const id = engine.schedule({ gestures: plan.gestures.map((g: Gesture) => ({ ...g, targets: { ...g.targets } })), segments: plan.segments, end: plan.end });
  current = { plan, offset: null, id, transcription: transcribe(phrases), words: wordSpans(phrases, plan) };
  for (const l of listeners) l(current);
  return current;
}

/** How Speak reads text: the options that decide it. */
export interface ReadOptions {
  ipa: boolean;
  lang?: Lang;
  vowelAt?: (ipa: string) => [number, number, number] | undefined;
}

/** Text → the phrases Speak would say: IPA, the song front ends' scripts, Turkish or English. */
export async function textToPhrases(raw: string, o: ReadOptions): Promise<Phrase[]> {
  if (!raw.trim()) return [];
  // numbers said as words, in the language of the script around them (not in IPA, where digits
  // are Chao's tone numbers or nothing)
  const text = o.ipa ? raw : spellNumbers(raw, numberLang(raw, o.lang ?? "en"));
  if (o.ipa) {
    const phrases = ipaToPhrases(text);
    const at = o.vowelAt;
    return at ? phrases.map((p) => ({ ...p, segments: p.segments.map((s) => (at(s.ipa) ? { ...s, vowelAt: at(s.ipa) } : s)) })) : phrases;
  }
  if (readsAsSyllables(text)) {
    // Hangul, kana, Cyrillic, Han: the song front ends read them (Han needs Mandarin's lexicon)
    if (hasHan(text)) await zh.load().catch(() => {});
    return syllablesToPhrases(lyricsToSyllables(text, o.lang ?? "en"));
  }
  if (o.lang === "tr") return turkishPhrases(text);
  try {
    await g2p.load();
  } catch {
    // dictionary unavailable: the letter-to-sound rules still work
  }
  return g2p.toPhrases(text);
}

/** whether English's duration and aspiration rules apply: English words and IPA (as before) */
export const readsAsEnglish = (text: string, o: ReadOptions): boolean => o.ipa || (!readsAsSyllables(text) && (o.lang ?? "en") === "en");

/** Say text: IPA, or words read as `lang` (English unless said). `vowelAt`: in IPA, where on the vowel
 *  chart to say a vowel (a language's own vowels, from its inventory); undefined: the symbol's own. */
export async function speakText(text: string, o: ReadOptions & { body: BodyMix; rate: number; f0: number }): Promise<SpokenPlan | null> {
  const phrases = await textToPhrases(text, o);
  if (!phrases.length) return null;
  return speakPhrases(phrases, { ...o, englishSpeech: readsAsEnglish(text, o) });
}

export function stopSpeaking(): void {
  engine.stopSpeech();
  if (current) cutId = current.id;
}

/** Whether an utterance is sounding: scheduled (or waiting for the worklet) and not over or stopped. */
export function speakingNow(): boolean {
  const p = current;
  if (!p || p.id === cutId) return false;
  const t = engine.voiceClock();
  if (p.offset === null || t === null) return true;
  return t - p.offset < p.plan.end;
}

/** The word being spoken now (null between words and once the speech is over or stopped). */
export function spokenWordNow(): { key: string; text: string } | null {
  const p = current;
  const t = engine.voiceClock();
  if (!p || p.offset === null || t === null || p.id === cutId) return null;
  const pt = t - p.offset;
  const i = p.words.findIndex((w) => pt >= w.t0 && pt < w.t1 + 0.05);
  return i < 0 ? null : { key: `${p.id}:${i}`, text: p.words[i].text };
}

// ---- in the plugin: what Rust is saying

/** `spokenLine` values: bridge's NOT_SPEAKING and SAYING_PAD. */
const NOT_SPEAKING = -1, SAYING_PAD = -2;
let spokenSerial = -1;

/** Rust's spoken serial changed: fetch that plan, unless it has been replaced since it started. */
export async function followSpoken(serial: number, line: number, generation: number, t0: number): Promise<void> {
  if (serial === spokenSerial) return;
  spokenSerial = serial;
  // what was sounding has stopped, whether or not the reply below is usable
  if (current) cutId = current.id;
  if (line === NOT_SPEAKING) return;
  const r = await fetch(line === SAYING_PAD ? "/speech/pad" : `/speech/${line}`, { cache: "no-store" });
  if (!r.ok) return;
  const got = (await r.json()) as { generation: number; phrases: Phrase[]; plan: Plan };
  // a plan from another generation isn't what's sounding, and another line may have started by now
  if (got.generation !== generation || serial !== spokenSerial) return;
  current = { plan: got.plan, offset: t0, id: serial, transcription: transcribe(got.phrases), words: wordSpans(got.phrases, got.plan) };
  for (const l of listeners) l(current);
}
