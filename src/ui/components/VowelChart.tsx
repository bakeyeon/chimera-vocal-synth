/**
 * A language's vowels on the vowel chart: pick a symbol from the row under the chart to put it in
 * the language at its usual place, drag it to where the language's description puts it, click it to
 * hear it there. Places are the voice's own chart coordinates (src/wasm/types.ts VowelRef: height 0
 * close … 1 open, backness 0 front … 1 back), which the engine blends from its calibrated vowels
 * (`Segment::vowel_at`). The vowels are `vowel` rows of the rules (src/ui/rules.ts).
 */
import { useRef, useState } from "react";
import { VOWELS } from "../../wasm/engine.ts";
import { setVowel } from "../rules.ts";

/** the plain chart vowels (not the rhotic or Mandarin's apical and back vowels) */
const CHART = VOWELS.filter((v) => [...v.ipa].length === 1 && !["ɝ", "ɿ", "ʅ"].includes(v.ipa));
const REF = new Map(CHART.map((v) => [v.ipa, v]));

// the trapezoid, in the SVG's units: the open edge starts further back than the close one
const TOP = 40, BOTTOM = 204, LEFT_TOP = 44, LEFT_BOTTOM = 124, RIGHT = 296;
const VIEW_W = 320, VIEW_H = 222;
const leftAt = (h: number) => LEFT_TOP + (LEFT_BOTTOM - LEFT_TOP) * h;
const xy = (h: number, b: number) => ({ x: leftAt(h) + (RIGHT - leftAt(h)) * b, y: TOP + (BOTTOM - TOP) * h });
const clamp = (x: number) => Math.min(1, Math.max(0, x));
function chartPlace(x: number, y: number): [number, number] {
  const h = clamp((y - TOP) / (BOTTOM - TOP));
  return [h, clamp((x - leftAt(h)) / (RIGHT - leftAt(h)))];
}

/** a vowel's place: the row's, or the symbol's own */
export function vowelPlace(sym: string, place: [number, number, number | null] | null): [number, number, number] {
  const ref = REF.get(sym);
  const own: [number, number, number] = [ref?.height ?? 0.5, ref?.back ?? 0.5, ref?.round ? 1 : 0];
  return place ? [place[0], place[1], place[2] ?? own[2]] : own;
}

/** where the IPA chart draws each vowel, [height, backness]: the voice's calibrated places are a
 *  speaker's and crowd some symbols together (ə ɜ ɞ, a ɶ), so the chart to learn from is the
 *  textbook's. Near-close and near-open on the lines between. The sound is still the voice's own. */
const IPA_PLACE: Record<string, [number, number]> = {
  i: [0, 0], y: [0, 0], ɨ: [0, 0.5], ʉ: [0, 0.5], ɯ: [0, 1], u: [0, 1],
  ɪ: [1 / 6, 0.22], ʏ: [1 / 6, 0.22], ʊ: [1 / 6, 0.8],
  e: [1 / 3, 0], ø: [1 / 3, 0], ɘ: [1 / 3, 0.5], ɵ: [1 / 3, 0.5], ɤ: [1 / 3, 1], o: [1 / 3, 1],
  ə: [1 / 2, 0.5],
  ɛ: [2 / 3, 0], œ: [2 / 3, 0], ɜ: [2 / 3, 0.5], ɞ: [2 / 3, 0.5], ʌ: [2 / 3, 1], ɔ: [2 / 3, 1],
  æ: [5 / 6, 0], ɐ: [5 / 6, 0.5],
  a: [1, 0], ɶ: [1, 0], ɑ: [1, 1], ɒ: [1, 1],
};

/** the vowels off the plain chart: rhotic ɝ ɚ, Mandarin's apical ɿ ʅ */
const OFF_CHART = VOWELS.filter((v) => [...v.ipa].length === 1 && !REF.has(v.ipa));

/**
 * Every vowel the voice says, on the IPA vowel chart: choose one to hear it on its own, or, while
 * marking a language's inventory, to put it in the language or take it out. A language's own
 * vowels stand out and the rest step back, as on the consonant chart.
 */
export function VowelPad(props: { onPad: (sym: string) => void; inventory: Map<string, unknown>; marking: boolean; onMark: (sym: string) => void; now: string | null }) {
  const { inventory, marking, now } = props;
  const cls = (sym: string) => (sym === now ? " now" : "") + (inventory.size ? (inventory.has(sym) ? " in" : " out") : "");
  const press = (sym: string) => (marking ? props.onMark(sym) : props.onPad(sym));
  const title = (sym: string, example: string) => (marking ? `${sym}: ${inventory.has(sym) ? "in the language" : "not in the language"} (choose to change)` : `${sym}: ${example}. Choose to hear it`);
  const lines: [number, number, number, number][] = [
    [0, 0, 0, 1], [1, 0, 1, 1], [0, 0, 1, 0], [0, 1, 1, 1], [1 / 3, 0, 1 / 3, 1], [2 / 3, 0, 2 / 3, 1], [0, 0.5, 1, 0.5],
  ];
  return (
    <div className="vowel-pad">
      <svg viewBox={`-40 0 ${VIEW_W + 40} ${VIEW_H}`} role="group" aria-label="Vowel chart: choose a vowel to hear it">
        {lines.map(([h0, b0, h1, b1], i) => {
          const a = xy(h0, b0), z = xy(h1, b1);
          return <line key={i} x1={a.x} y1={a.y} x2={z.x} y2={z.y} className={i < 4 ? "vc-edge" : "vc-grid"} />;
        })}
        <text x={xy(0, 0).x} y={14} className="vc-axis">Front</text>
        <text x={xy(0, 0.5).x} y={14} className="vc-axis" textAnchor="middle">Central</text>
        <text x={RIGHT} y={14} className="vc-axis" textAnchor="end">Back</text>
        {[["Close", 0], ["Close-mid", 1 / 3], ["Open-mid", 2 / 3], ["Open", 1]].map(([name, h]) => (
          <text key={name} x={xy(h as number, 0).x - 26} y={xy(h as number, 0).y + 4} className="vc-axis vc-height" textAnchor="end">
            {name}
          </text>
        ))}
        {CHART.map((v) => {
          const [h, b] = IPA_PLACE[v.ipa] ?? [v.height, v.back];
          const p = xy(h, b);
          // as on the IPA chart: unrounded left of the dot, rounded right (ə on it)
          const x = p.x + (v.ipa === "ə" ? 0 : v.round ? 11 : -11);
          return (
            <g key={v.ipa} className={`vp-vowel${cls(v.ipa)}`} role="button" tabIndex={0} aria-label={title(v.ipa, v.example)} onClick={() => press(v.ipa)} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), press(v.ipa))}>
              <title>{title(v.ipa, v.example)}</title>
              <circle cx={p.x} cy={p.y} r={2.6} className="vc-dot" />
              <rect x={x - 10} y={p.y - 11} width={20} height={22} rx={3} className="vp-hit" />
              <text x={x} y={p.y + 6} textAnchor="middle" className="vc-sym">
                {v.ipa}
              </text>
            </g>
          );
        })}
      </svg>
      {OFF_CHART.length > 0 && (
        <div className="ipa-other" role="group" aria-label="Vowels off the chart: rhotic and apical">
          <span className="ipa-other-label">Other</span>
          {OFF_CHART.map((v) => (
            <button key={v.ipa} type="button" className={`ipa${cls(v.ipa)}`} onClick={() => press(v.ipa)} title={title(v.ipa, v.example)}>
              {v.ipa}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function VowelChart(props: { rules: string; onRules: (csv: string) => void; vowels: Map<string, [number, number, number | null] | null>; onPlay: (sym: string, at: [number, number, number]) => void }) {
  const svg = useRef<SVGSVGElement>(null);
  // the vowel being dragged, where it is now, and whether it has moved (a click plays instead)
  const [drag, setDrag] = useState<{ sym: string; h: number; b: number; moved: boolean } | null>(null);
  const toChart = (e: React.PointerEvent) => {
    const r = svg.current!.getBoundingClientRect();
    return chartPlace(((e.clientX - r.left) / r.width) * VIEW_W, ((e.clientY - r.top) / r.height) * VIEW_H);
  };
  const placed = [...props.vowels.entries()];
  const lines: [number, number, number, number][] = [
    [0, 0, 0, 1], [1, 0, 1, 1], [0, 0, 1, 0], [0, 1, 1, 1], [1 / 3, 0, 1 / 3, 1], [2 / 3, 0, 2 / 3, 1], [0, 0.5, 1, 0.5],
  ];
  return (
    <div className="vowel-chart">
      <svg
        ref={svg}
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        role="group"
        aria-label="The language's vowels on the vowel chart: drag a vowel to move it, click it to hear it"
        onPointerMove={(e) => {
          if (!drag) return;
          const [h, b] = toChart(e);
          setDrag({ ...drag, h, b, moved: drag.moved || Math.abs(h - drag.h) + Math.abs(b - drag.b) > 0.01 });
        }}
        onPointerUp={() => {
          if (!drag) return;
          const own = props.vowels.get(drag.sym) ?? null;
          if (drag.moved) props.onRules(setVowel(props.rules, drag.sym, [drag.h, drag.b, own?.[2] ?? null]));
          else props.onPlay(drag.sym, vowelPlace(drag.sym, own));
          setDrag(null);
        }}
        onPointerLeave={() => setDrag(null)}
      >
        {lines.map(([h0, b0, h1, b1], i) => {
          const a = xy(h0, b0), z = xy(h1, b1);
          return <line key={i} x1={a.x} y1={a.y} x2={z.x} y2={z.y} className={i < 4 ? "vc-edge" : "vc-grid"} />;
        })}
        <text x={xy(0, 0).x} y={14} className="vc-axis">Front</text>
        <text x={xy(0, 0.5).x} y={14} className="vc-axis" textAnchor="middle">Central</text>
        <text x={RIGHT} y={14} className="vc-axis" textAnchor="end">Back</text>
        {placed.map(([sym, place]) => {
          const [h0, b0, round] = vowelPlace(sym, place);
          const [h, b] = drag?.sym === sym ? [drag.h, drag.b] : [h0, b0];
          const p = xy(h, b);
          return (
            <g
              key={sym}
              className={`vc-vowel${drag?.sym === sym ? " dragging" : ""}`}
              onPointerDown={(e) => {
                (e.currentTarget.ownerSVGElement as SVGSVGElement).setPointerCapture?.(e.pointerId);
                setDrag({ sym, h, b, moved: false });
              }}
            >
              <circle cx={p.x} cy={p.y} r={13} className="vc-hit" />
              <circle cx={p.x} cy={p.y} r={2.6} className="vc-dot" />
              {/* as on the IPA chart: unrounded left of the dot, rounded right */}
              <text x={p.x + (round >= 0.5 ? 7 : -7)} y={p.y + 6} textAnchor={round >= 0.5 ? "start" : "end"} className="vc-sym">
                {sym}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="vc-palette" role="group" aria-label="Vowels: choose one to put it in the language, again to take it out">
        {CHART.map((v) => {
          const on = props.vowels.has(v.ipa);
          return (
            <button
              key={v.ipa}
              type="button"
              className={`chip ipa-chip${on ? " on" : ""}`}
              aria-pressed={on}
              title={`${v.ipa}: ${v.example}${on ? " (in the language; choose again to take it out)" : ""}`}
              onClick={() => props.onRules(setVowel(props.rules, v.ipa, on ? undefined : null))}
            >
              {v.ipa}
            </button>
          );
        })}
      </div>
    </div>
  );
}
