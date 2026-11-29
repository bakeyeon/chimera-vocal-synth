import { useEffect, useMemo, useRef, useState } from "react";
import { skippedLines } from "../skipped.ts";
import { applyRules, isVowelLetter, nextStatus, parseRules, setConsonant, setLanguage, type Status } from "../rules.ts";
import { useStore } from "../store.ts";
import { useSing } from "../singing.ts";
import { speakText, speakPhrases, stopSpeaking, onPlan, currentPlan, spokenWordNow, speakingNow, useSpeech, textToPhrases } from "../speech.ts";
import { mouthWords } from "../mouthWords.ts";
import { CONSONANTS, VOWELS, tokenizeIpa, type Lang } from "../../wasm/engine.ts";
import { compare, highlight, REGION_NAMES, type Comparison } from "../compare.ts";
import { Menu, Slider } from "./Controls.tsx";
import { Chip, Screen } from "./Screen.tsx";
import { LangPick } from "./LangPick.tsx";
import { RulesEditor } from "./RulesEditor.tsx";
import { VowelChart, vowelPlace } from "./VowelChart.tsx";
import { PRESETS, presetFor } from "../presets.ts";
import { BASE } from "../../base.ts";
import { ActionBar, PrimaryButton } from "./ActionBar.tsx";
import { ScoreView, planNow } from "./ScoreView.tsx";
import { TubeView } from "./TubeView.tsx";
import { Stroboscope } from "./Stroboscope.tsx";
import type { InfoFn, OverlayFn, SlotsFn } from "./AnatomyView.tsx";
import { V } from "../colors.ts";
import { engine } from "../../audio/AudioEngine.ts";
import { inPlugin } from "../../audio/pluginBridge.ts";
import { canRecord, Clip } from "../../song/record.ts";

const EXAMPLES: Record<Lang, string[]> = {
  en: ["Hello. Can you hear me?", "She sells sea shells by the sea shore.", "Every sound here is air moving through a throat.", "The quick brown fox jumps over the lazy dog."],
  tr: ["Merhaba, nasılsın?", "Bugün hava çok güzel.", "Türkçe konuşabiliyor musun?", "Şu köşe yaz köşesi, şu köşe kış köşesi."],
};

// IPA pulmonic consonant chart (rows = manner, columns = place); empty cells are null
const PLACES = ["Bilabial", "Labiodental", "Dental", "Alveolar", "Postalveolar", "Retroflex", "Palatal", "Velar", "Uvular", "Pharyngeal", "Glottal"];
/** short headings for the chart's narrow columns (the full names are the cells' titles) */
const PLACE_SHORT = ["Bilab", "Labdent", "Dental", "Alveol", "Postalv", "Retrofl", "Palatal", "Velar", "Uvular", "Pharyn", "Glottal"];
const MANNER_SHORT: Record<string, string> = { "Lateral fricative": "Lat fric", Approximant: "Approx" };
const CHART: [string, (string | null)[][]][] = [
  ["Plosive", [["p", "b"], [null, null], [null, null], ["t", "d"], [null, null], ["ʈ", "ɖ"], ["c", "ɟ"], ["k", "g"], ["q", "ɢ"], [null, null], ["ʔ", null]]],
  ["Nasal", [[null, "m"], [null, "ɱ"], [null, null], [null, "n"], [null, null], [null, "ɳ"], [null, "ɲ"], [null, "ŋ"], [null, "ɴ"], [null, null], [null, null]]],
  ["Trill", [[null, "ʙ"], [null, null], [null, null], [null, "r"], [null, null], [null, null], [null, null], [null, null], [null, "ʀ"], [null, null], [null, null]]],
  ["Tap", [[null, null], [null, "ⱱ"], [null, null], [null, "ɾ"], [null, null], [null, "ɽ"], [null, null], [null, null], [null, null], [null, null], [null, null]]],
  ["Fricative", [["ɸ", "β"], ["f", "v"], ["θ", "ð"], ["s", "z"], ["ʃ", "ʒ"], ["ʂ", "ʐ"], ["ç", "ʝ"], ["x", "ɣ"], ["χ", "ʁ"], ["ħ", "ʕ"], ["h", "ɦ"]]],
  ["Lateral fricative", [[null, null], [null, null], [null, null], ["ɬ", "ɮ"], [null, null], [null, null], [null, null], [null, null], [null, null], [null, null], [null, null]]],
  ["Approximant", [[null, null], [null, "ʋ"], [null, null], [null, "ɹ"], [null, null], [null, "ɻ"], [null, "j"], [null, "ɰ"], [null, null], [null, null], [null, null]]],
  ["Lateral", [[null, null], [null, null], [null, null], [null, "l"], [null, null], [null, "ɭ"], [null, "ʎ"], [null, "ʟ"], [null, null], [null, null], [null, null]]],
];

/** the segment sounding now in the current utterance */
function soundingSegment(): string | null {
  const sp = currentPlan();
  const now = planNow(sp);
  if (!sp || now < 0) return null;
  return sp.plan.segments.find((s) => now >= s.t0 && now < s.t1)?.ipa ?? null;
}

/** Speak mode's readouts under the chin: the sound being made, jaw, lip shape, soft palate */
/** the word being spoken, at the mouth */
const words = mouthWords(spokenWordNow, V.white);

/** the articulators Compare found different, ringed in yellow where they are now (they move) */
const HIGHLIGHT = "#ffd400";
export const speechWords: OverlayFn = (ctx, r, m, f, a, size) => {
  if (highlight.regions.length) {
    const hs = r.handles(m, f, a);
    const rad = Math.max(14, r.pxPerCm * 1.1);
    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    for (const region of highlight.regions) {
      const h = hs.find((x) => x.id === region);
      if (!h) continue;
      const x = r.X(h.pos), y = r.Y(h.pos);
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255, 212, 0, 0.16)";
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = HIGHLIGHT;
      ctx.stroke();
    }
    ctx.restore();
  }
  words(ctx, r, m, f, a, size);
};

export const speechSlots: SlotsFn = (_m, a, f) => {
  const sound = soundingSegment();
  const lips = a.lipAp < 0.05 ? "Closed" : a.lipWidth < 0.55 ? "Round" : a.lipAp > 1.3 ? "Open" : "Spread";
  return [
    sound ? { label: "Sound", value: sound, color: V.green, ipa: true } : { label: "Sound", value: "-", color: V.green },
    { label: "Jaw", value: a.jaw.toFixed(1), unit: "cm", color: V.red },
    { label: "Lips", value: lips, color: V.pink },
    { label: "Soft palate", value: f.velumPort > 0.02 ? "Open" : "Shut", color: V.white },
  ];
};

/** what the voice is doing: voiced or not, where the noise is, the lungs */
export const speechInfo: InfoFn = (m, _f, tele) => {
  if (!tele) return [];
  const t = tele.t;
  const out = [t.voicing > 0.3 ? `Voiced ${t.f0.toFixed(0)} Hz` : "Voiceless"];
  if (t.noiseLevel > 1 && t.noiseNode >= 0) {
    const s = m.branchS(t.noiseNode, t.phLen, t.orLen);
    if (s >= 0) out.push(`Noise at ${s.toFixed(1)} cm`);
  }
  out.push(`Lungs ${t.pLung.toFixed(1)} cmH₂O`);
  return out;
};

/** consonants off the pulmonic chart that the voice says, for marking a language's inventory */
/** consonants not made with the lungs' air: clicks, implosives, ejectives */
const NON_PULMONIC = ["ʘ", "ǀ", "ǃ", "ǂ", "ǁ", "ɓ", "ɗ", "ʄ", "ɠ", "ʛ", "pʼ", "tʼ", "kʼ", "sʼ"];
const OTHER = ["w", "ʍ", "ɥ", "ɕ", "ʑ", "ɧ", "ɺ", "ʜ", "ʢ", "ʡ", "ts", "dz", "tʃ", "dʒ", "tɕ", "dʑ", "pf"];

/** The consonant chart: a symbol says itself between two vowels, or, while marking a language's
 *  inventory, cycles it through phoneme, (allophone) and not in the language. */
function ConsonantChart(props: { onPad: (c: string) => void; marks: Map<string, Status>; marking: boolean; onMark: (c: string) => void }) {
  const { marks, marking } = props;
  // with an inventory, the language's own consonants stand out and the rest step back
  const cls = (sym: string) => (marks.size ? (marks.has(sym) ? " in" : " out") : "");
  const label = (sym: string) => (marks.get(sym) === "allophone" ? `(${sym})` : sym);
  const press = (sym: string) => (marking ? props.onMark(sym) : props.onPad(sym));
  const title = (sym: string) => (marking ? `${sym}: ${marks.get(sym) ?? "not in the language"} (choose to change)` : "Say it between two vowels");
  const [now, setNow] = useState<string | null>(null);
  useEffect(() => {
    const id = setInterval(() => setNow(engine.latest ? soundingSegment() : null), 60);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="chart-scroll">
      <table className="ipa-chart">
        <thead>
          <tr>
            <th />
            {PLACES.map((p, i) => (
              <th key={p} scope="col" title={p} aria-label={p}>
                {PLACE_SHORT[i]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {CHART.map(([manner, cells]) => (
            <tr key={manner}>
              <th scope="row" title={manner} aria-label={manner}>
                {MANNER_SHORT[manner] ?? manner}
              </th>
              {cells.map((pair, i) => (
                <td key={i}>
                  {pair.map((sym, j) =>
                    sym ? (
                      <button key={j} className={`ipa${sym === now ? " now" : ""}${cls(sym)}`} onClick={() => press(sym)} title={title(sym)}>
                        {label(sym)}
                      </button>
                    ) : (
                      <span key={j} className="ipa-empty" />
                    ),
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {(
        <div className="ipa-other" role="group" aria-label="Other consonants">
          <span className="ipa-other-label">Other</span>
          {OTHER.map((sym) => (
            <button key={sym} className={`ipa${sym === now ? " now" : ""}${cls(sym)}`} onClick={() => press(sym)} title={title(sym)}>
              {label(sym)}
            </button>
          ))}
        </div>
      )}
      <div className="ipa-other" role="group" aria-label="Non-pulmonic consonants: clicks, implosives, ejectives">
        <span className="ipa-other-label">Non-pulm.</span>
        {NON_PULMONIC.map((sym) => (
          <button key={sym} className={`ipa${sym === now ? " now" : ""}${cls(sym)}`} onClick={() => press(sym)} title={title(sym)}>
            {label(sym)}
          </button>
        ))}
      </div>
    </div>
  );
}

/** the reading rules a person last typed or loaded, kept in this browser (none in a private window) */
const RULES_KEY = "chimera.speakRules";
function savedRules(): string {
  try {
    return localStorage.getItem(RULES_KEY) ?? "";
  } catch {
    return "";
  }
}
function saveRules(text: string): void {
  try {
    localStorage.setItem(RULES_KEY, text);
  } catch {
    // storage unavailable: the rules still apply until the page closes
  }
}
/** Whether speech is sounding, polled each frame (re-renders only when it changes). */
function useSpeaking(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      setOn(speakingNow());
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return on;
}

/** Speak mode's right column: the speak button, what to say, the gestural score, the consonant chart, the tube and folds. */
/** In the plugin: the lines a note says, with the next one marked. */
function Lines() {
  const lines = useSpeech((s) => s.lines);
  const cursor = useSpeech((s) => s.cursor);
  const setCursor = useSpeech((s) => s.setCursor);
  return (
    <div className="syllables say-lines" role="group" aria-label="Lines. Each note says the marked one; choose another to start there.">
      {lines.map((l, i) => (
        <button key={i} className={`syl say-line${i === cursor ? " next" : ""}`} onClick={() => setCursor(i)} aria-current={i === cursor ? "step" : undefined} title={`Say from “${l}”`}>
          {l}
        </button>
      ))}
      {!lines.length && <span className="dim">No words: the notes say nothing.</span>}
      <Chip toggle={false} className="from-start" onClick={() => setCursor(0)} disabled={cursor === 0}>
        From the start
      </Chip>
    </div>
  );
}

export function SpeakRight() {
  const body = useStore((s) => s.body);
  const f0 = useStore((s) => s.source.f0);
  const start = useStore((s) => s.start);
  // one language for Speak and Sing, kept with Sing's words
  const lang = useSing((s) => s.lang);
  const setLang = useSing((s) => s.setLang);
  // kept in a store, so the plugin saves them with the project and reads them on the audio thread
  const { text, ipa, rate, edit } = useSpeech();
  const setText = (v: string) => edit({ text: v });
  const setIpa = (v: boolean) => edit({ ipa: v });
  const setRate = (v: number) => edit({ rate: v });
  const [busy, setBusy] = useState(false);
  const [trans, setTrans] = useState(currentPlan()?.transcription ?? "");
  const [vowel, setVowel] = useState("ɑ");
  // reading rules (browser only): the words are read through them into IPA, then said as IPA
  const [rulesOn, setRulesOn] = useState(false);
  const [rules, setRulesText] = useState(savedRules);
  const setRules = (t: string) => {
    setRulesText(t);
    saveRules(t);
  };
  const parsed = useMemo(() => parseRules(rules), [rules]);
  const converted = useMemo(() => (rulesOn ? applyRules(text, parsed) : ""), [rulesOn, text, parsed]);
  const asIpa = ipa || rulesOn;
  // marking the language's consonants in the chart (in Rules), instead of saying them
  const [marking, setMarking] = useState(false);
  // a vowel the language places somewhere of its own is said there
  const vowelAt = (sym: string) => {
    const place = parsed.vowels.get(sym);
    return place ? vowelPlace(sym, place) : undefined;
  };
  // sounds in the words that the language's inventory doesn't have (only once it lists some)
  const outside = useMemo(() => {
    if (!rulesOn || (!parsed.consonants.size && !parsed.vowels.size)) return [];
    const out = new Set<string>();
    for (const seg of tokenizeIpa(converted)) {
      if (seg.ipa === "_") continue;
      if (isVowelLetter(seg.ipa)) {
        if (parsed.vowels.size && ![...seg.ipa].every((c) => parsed.vowels.has(c))) out.add(seg.ipa);
      } else if (parsed.consonants.size && !parsed.consonants.has(seg.ipa)) out.add(seg.ipa);
    }
    return [...out];
  }, [rulesOn, converted, parsed]);
  const speaking = useSpeaking();
  // how long each sound was planned to last (ms), as said: at this rate
  const [lengths, setLengths] = useState<{ ipa: string; ms: number }[]>([]);
  useEffect(
    () =>
      onPlan((p) => {
        setTrans(p?.transcription ?? "");
        setLengths((p?.plan.segments ?? []).filter((s) => s.ipa !== "_").map((s) => ({ ipa: s.ipa, ms: Math.round((s.t1 - s.t0) * 1000) })));
      }),
    [],
  );
  // in the browser each visit starts afresh, on the first example of the words' language (the
  // plugin's box is the project's, so it stays)
  useEffect(() => {
    if (!inPlugin) edit({ text: EXAMPLES[lang][0], ipa: false, rate: 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // in IPA mode: the symbols in the box that the voice will not say, updated as the text changes
  const skipped = useMemo(() => (rulesOn ? skippedLines(converted) : ipa ? skippedLines(text) : []), [rulesOn, converted, ipa, text]);

  const speak = async () => {
    // the plugin says the next line, as a note would
    if (inPlugin) return engine.pluginSpeak();
    setBusy(true);
    try {
      await start();
      // the audio didn't start (the error shows on the bar): speaking would only light Stop
      if (!useStore.getState().started) return;
      await speakText(rulesOn ? converted : text, { ipa: asIpa, lang, body, rate, f0, vowelAt: rulesOn ? vowelAt : undefined });
    } finally {
      setBusy(false);
    }
  };
  const pad = async (c: string) => {
    if (inPlugin) return engine.pluginSayIpa(`ˈ${vowel}${c}${vowel}`);
    await start();
    if (!useStore.getState().started) return;
    speakPhrases([{ segments: tokenizeIpa(`ˈ${vowel}${c}${vowel}`), intonation: "flat" }], { body, rate, f0 });
  };

  // the ready-made profile the typed language name means, loaded over the rules on request
  const preset = presetFor(parsed.language ?? "");
  const loadPreset = async () => {
    if (!preset) return;
    const others = parseRules(rules);
    const has = others.count - (others.language ? 1 : 0);
    if (has > 0 && !window.confirm(`Replace the ${has} rules here with the ${preset.name} preset? Save CSV first to keep them.`)) return;
    const r = await fetch(`${BASE}data/rules/${preset.file}`);
    if (r.ok) setRules(await r.text());
  };

  // Record video: say the words again into a 9:16 clip of the face, captioned with the words and
  // their IPA (Save and Share once it's done), as Sing records a song
  const [recording, setRecording] = useState(false);
  const [clip, setClip] = useState<{ file: File; url: string } | null>(null);
  const recorder = useRef<Clip | null>(null);
  const caption = useRef<string[]>([]);
  caption.current = [text.trim(), trans ? `/${trans}/` : ""];
  const dropClip = () => {
    recorder.current?.cancel();
    recorder.current = null;
    setRecording(false);
  };
  const record = async () => {
    if (recorder.current) {
      dropClip();
      stopSpeaking();
      return;
    }
    setBusy(true);
    try {
      await start();
      if (!useStore.getState().started) return;
      // the last sound dies away first, or the clip opens on its tail
      await engine.quiet();
      const face = () => document.querySelector<HTMLCanvasElement>(".screen.left canvas");
      const audio = engine.recordStream();
      if (!face() || !audio) return;
      const mine = (recorder.current = new Clip(face, audio, () => caption.current));
      setRecording(true);
      setClip(null);
      await speakText(rulesOn ? converted : text, { ipa: asIpa, lang, body, rate, f0, vowelAt: rulesOn ? vowelAt : undefined });
      // until the words are said (or stopped), and a moment for the voice to die away
      await new Promise<void>((done) => {
        const tick = () => (speakingNow() ? requestAnimationFrame(tick) : done());
        requestAnimationFrame(tick);
      });
      await new Promise((r) => setTimeout(r, 400));
      if (recorder.current !== mine) return;
      recorder.current = null;
      setRecording(false);
      const file = await mine.stop("chimera-speech");
      setClip({ file, url: URL.createObjectURL(file) });
    } catch (e) {
      console.warn("Record video:", e);
      dropClip();
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => () => void (clip && URL.revokeObjectURL(clip.url)), [clip]);
  // leaving Speak: a clip recording goes
  useEffect(() => () => recorder.current?.cancel(), []);
  const share = clip && typeof navigator.canShare === "function" && navigator.canShare({ files: [clip.file] });

  // Compare: a second utterance (B) lined up with the first (A), what differs said in words, and
  // the articulators that make the difference ringed on the face
  const [compareOn, setCompareOn] = useState(false);
  const [textB, setTextB] = useState("");
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const readOpts = { ipa: asIpa, lang, vowelAt: rulesOn ? vowelAt : undefined };
  const asSaid = (t: string) => (rulesOn ? applyRules(t, parsed) : t);
  useEffect(() => {
    if (!compareOn) {
      highlight.regions = [];
      setComparison(null);
      return;
    }
    let live = true;
    void Promise.all([textToPhrases(asSaid(text), readOpts), textToPhrases(asSaid(textB), readOpts)]).then(([pa, pb]) => {
      if (!live) return;
      const c = textB.trim() ? compare(pa.flatMap((x) => x.segments), pb.flatMap((x) => x.segments), { consonants: CONSONANTS, vowels: VOWELS }) : null;
      setComparison(c);
      highlight.regions = c?.regions ?? [];
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compareOn, text, textB, asIpa, lang, rulesOn, parsed]);
  // leaving Speak: the face lights nothing
  useEffect(() => () => void (highlight.regions = []), []);
  const sayOne = async (t: string) => {
    await start();
    if (!useStore.getState().started) return;
    await speakText(asSaid(t), { ...readOpts, body, rate, f0 });
  };
  const untilQuiet = () =>
    new Promise<void>((done) => {
      const tick = () => (speakingNow() ? requestAnimationFrame(tick) : done());
      requestAnimationFrame(tick);
    });
  const sayBoth = async () => {
    await sayOne(text);
    await untilQuiet();
    await new Promise((r) => setTimeout(r, 350));
    await sayOne(textB);
  };

  // a vowel on the language's chart, said on its own where it is placed
  const sayVowel = async (sym: string, at: [number, number, number]) => {
    await start();
    if (!useStore.getState().started) return;
    speakPhrases([{ segments: tokenizeIpa(`ˈ${sym}`).map((s) => (isVowelLetter(s.ipa) ? { ...s, vowelAt: at } : s)), intonation: "flat" }], { body, rate, f0 });
  };

  const press = () => (speaking ? stopSpeaking() : void speak());
  // another language reads the words: an example of the old one gives way to the new one's first
  const pickLang = (l: Lang) => {
    if (l === lang && !ipa) return;
    if (l !== lang && EXAMPLES[lang].includes(text)) setText(EXAMPLES[l][0]);
    setLang(l);
    setIpa(false);
    setRulesOn(false);
  };

  return (
    <div className="right right-speak">
      <ActionBar label="Speak" onSpace={press}>
        <PrimaryButton label="Speak" playing={speaking && !recording} busy={recording ? "Recording…" : busy ? "Preparing…" : null} onClick={press} />
        {/* puts an example in the box: the menu always reads Examples, since the box shows the words */}
        {!inPlugin && (
        <Menu
          label="Examples"
          value=""
          options={[{ value: "", label: "Examples", disabled: true }, ...EXAMPLES[lang].map((ex) => ({ value: ex, label: ex }))]}
          onChange={(ex) => edit({ text: ex, ipa: false })}
        />
        )}
        <div className="act-slider">
          <Slider label="Rate" value={rate} min={0.5} max={1.8} onChange={setRate} format={(v) => `${v.toFixed(2)}×`} />
        </div>
        {/* the plugin reads Latin script as English (other scripts by their own front ends) */}
        {!inPlugin && <LangPick value={lang} onChange={pickLang} off={asIpa} />}
        <Chip
          on={ipa && !rulesOn}
          onClick={() => {
            setIpa(!ipa || rulesOn);
            setRulesOn(false);
          }}
        >
          Text is IPA
        </Chip>
        {!inPlugin && (
          <Chip
            on={rulesOn}
            onClick={() => {
              setRulesOn(!rulesOn);
              setIpa(false);
            }}
            title="Read the words through your own rules (a CSV of letters and tone marks) into IPA"
          >
            Rules
          </Chip>
        )}
        {!inPlugin && (
          <Chip on={compareOn} onClick={() => setCompareOn(!compareOn)} title="Type a second utterance (B) and see what differs from the first (A): in words, and ringed on the face">
            Compare
          </Chip>
        )}
        {!inPlugin && canRecord() && (
          <Chip toggle={false} onClick={() => void record()} disabled={busy && !recording} title="Say the words again and record the face into a video, captioned with the words and their IPA">
            {recording ? "Cancel" : "Record video"}
          </Chip>
        )}
        {clip && share && (
          <Chip toggle={false} tone="amber" onClick={() => void navigator.share({ files: [clip.file] }).catch(() => {})}>
            Share
          </Chip>
        )}
        {clip && (
          <a className="chip" href={clip.url} download={clip.file.name}>
            Save
          </a>
        )}
      </ActionBar>
      <Screen className="s-say" label="What to say">
        <div className={`say${inPlugin ? " say-lined" : ""}`}>
          <div className="say-row">
            {compareOn && <span className="say-ab">A</span>}
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void speak();
                e.stopPropagation();
              }}
              rows={2}
              spellCheck={!asIpa}
              lang={asIpa ? undefined : lang}
              aria-label={rulesOn ? "Text to read through the rules" : ipa ? "IPA to speak" : "Text to speak"}
              placeholder={rulesOn ? "Paste text as your source writes it" : ipa ? "Type IPA, for example ˈhɛloʊ" : inPlugin ? "One line per note" : "Type something for the voice to say"}
            />
          </div>
          {compareOn && (
            <div className="say-compare">
              <div className="say-row">
                <span className="say-ab">B</span>
                <textarea
                  value={textB}
                  onChange={(e) => setTextB(e.target.value)}
                  onKeyDown={(e) => e.stopPropagation()}
                  rows={1}
                  spellCheck={!asIpa}
                  aria-label="B: the utterance to compare with the first"
                  placeholder={asIpa ? "B, in IPA: e.g. pʰul" : "B: e.g. 풀 against 불, or ship against sheep"}
                />
              </div>
              <div className="say-compare-tools">
                <Chip toggle={false} onClick={() => void sayOne(text)} disabled={!text.trim()}>
                  Say A
                </Chip>
                <Chip toggle={false} onClick={() => void sayOne(textB)} disabled={!textB.trim()}>
                  Say B
                </Chip>
                <Chip toggle={false} onClick={() => void sayBoth()} disabled={!text.trim() || !textB.trim()}>
                  A then B
                </Chip>
              </div>
              {comparison && (
                <div className="say-diff" aria-live="polite">
                  {comparison.diffs.length === 0 ? (
                    <p>No difference: A and B are said the same way.</p>
                  ) : (
                    comparison.diffs.map((d, i) => (
                      <p key={i}>
                        <span className="say-diff-pair">
                          {d.a ?? "–"} → {d.b ?? "–"}
                        </span>{" "}
                        {d.what.join("; ")}
                      </p>
                    ))
                  )}
                  {comparison.same.map((l) => (
                    <p key={l} className="say-diff-same">
                      Same: {l}
                    </p>
                  ))}
                  {comparison.regions.length > 0 && (
                    <p className="say-diff-regions">
                      On the face: {comparison.regions.map((r) => REGION_NAMES[r]).join(", ")}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
          <div className="say-row">
            <div className="say-read">
              <p className="transcription" aria-live="polite">
                {trans ? `/${trans}/` : ""}
              </p>
              {trans && lengths.length > 0 && (
                <p className="say-lengths" aria-label="How long each sound lasts, in milliseconds">
                  <span className="say-lengths-label">ms</span>
                  {lengths.map((l, i) => (
                    <span key={i} className="say-length">
                      <span className="say-length-ipa">{l.ipa}</span> {l.ms}
                    </span>
                  ))}
                </p>
              )}
              <div className="say-skipped" aria-live="polite">
                {skipped.map((l) => (
                  <p key={l.what}>
                    {l.what}: <span className="say-skipped-sym">{l.symbols.join(" ")}</span>
                  </p>
                ))}
                {outside.length > 0 && (
                  <p>
                    Not in {parsed.language || "the language"}: <span className="say-skipped-sym">{outside.join(" ")}</span>
                  </p>
                )}
              </div>
            </div>
          </div>
          {rulesOn && (
            <RulesEditor
              rules={rules}
              onRules={setRules}
              summary={parsed.count ? `${parsed.count} rule${parsed.count === 1 ? "" : "s"}` : "No rules: the words are read as IPA"}
              errors={parsed.errors}
              ipa={converted}
            />
          )}
          {rulesOn && (
            <div className="say-lang">
              <label className="say-lang-name">
                <span>Language</span>
                <input
                  value={parsed.language ?? ""}
                  onChange={(e) => setRules(setLanguage(rules, e.target.value))}
                  onKeyDown={(e) => e.stopPropagation()}
                  list="language-presets"
                  placeholder="Its name, e.g. Korean, Deutsch, Fe'fe'"
                />
                <datalist id="language-presets">
                  {PRESETS.map((p) => (
                    <option key={p.name} value={p.name} />
                  ))}
                </datalist>
              </label>
              <div className="say-lang-tools">
                {preset && (
                  <Chip toggle={false} onClick={() => void loadPreset()} title={`Fill in ${preset.name}'s inventory${preset.name === "Spanish" ? " and spelling rules" : ""}, from its Illustration of the IPA`}>
                    Load {preset.name} rules
                  </Chip>
                )}
                {parsed.language && (
                  <a className="say-lang-link" href={`https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(`${preset?.name ?? parsed.language} phonology`)}`} target="_blank" rel="noreferrer" title="Opens Wikipedia in a new tab (the name is sent to Wikipedia only if you open it)">
                    {preset?.name ?? parsed.language} phonology on Wikipedia ↗
                  </a>
                )}
              </div>
              <p className="say-rules-note">Vowels: choose them under the chart, drag each to where the language has it, click one to hear it. Consonants: Mark, in the chart below.</p>
              <VowelChart rules={rules} onRules={setRules} vowels={parsed.vowels} onPlay={(sym, at) => void sayVowel(sym, at)} />
            </div>
          )}
          {inPlugin && <Lines />}
        </div>
      </Screen>
      <Screen watch className="s-score" title="Gestural score">
        <ScoreView />
      </Screen>
      <Screen
        className="s-chart"
        title="Consonants"
        sub={marking && rulesOn ? `Marking ${parsed.language || "the language"}: phoneme, (allophone), none` : "Between two vowels"}
        tools={
          <div className="vowel-pick" role="group" aria-label="Vowel around it">
            {rulesOn && (
              <Chip on={marking} onClick={() => setMarking(!marking)} title="Choose consonants to mark the language's inventory: phoneme, (allophone), not in it">
                Mark
              </Chip>
            )}
            {["ɑ", "i", "u", "ə"].map((v) => (
              <Chip key={v} on={vowel === v} onClick={() => setVowel(v)} className="ipa-chip">
                {v}
              </Chip>
            ))}
          </div>
        }
      >
        <ConsonantChart
          onPad={(c) => void pad(c)}
          marks={rulesOn ? parsed.consonants : new Map()}
          marking={marking && rulesOn}
          onMark={(c) => setRules(setConsonant(rules, c, nextStatus(parsed.consonants.get(c))))}
        />
      </Screen>
      <Screen watch className="s-tube" title="Tube" sub="Glottis to lips">
        <TubeView />
      </Screen>
      <Screen watch className="s-folds" title="Vocal folds" sub="Slowed 100×">
        <Stroboscope />
      </Screen>
    </div>
  );
}
