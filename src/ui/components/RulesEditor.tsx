/**
 * Speak's reading rules, as a table: one rule per row, typed into fields (the type picks what the
 * fields are), kept as CSV (src/ui/rules.ts). Load CSV and Save CSV move them in and out of a file;
 * "As CSV" shows the same rules as text, for pasting many rows at once.
 */
import { useEffect, useRef, useState } from "react";
import { BASE } from "../../base.ts";
import { csvToRows, rowError, rowsToCsv, SETTINGS, TONE_LEVELS, type RowType, type RuleRow } from "../rules.ts";
import { Chip } from "./Screen.tsx";

const TYPES: { value: RowType; label: string }[] = [
  { value: "letter", label: "Letter" },
  { value: "tone", label: "Tone" },
  { value: "setting", label: "Setting" },
  { value: "language", label: "Language" },
  { value: "consonant", label: "Consonant" },
  { value: "vowel", label: "Vowel" },
  { value: "comment", label: "Note" },
];

/** marks people type for tones, offered in the tone row's `from` (any other mark can be typed) */
const TONE_MARKS = ["ˊ", "ˋ", "ˈ", "ˉ", "˝", "unmarked"];

const CSV_PLACEHOLDER = ["type,from,to,note", "letter,α,a,Greek alpha for /a/", "tone,ˈ,mid,vertical line above", "tone,unmarked,low", "setting,aspiration,off"].join("\n");

const blank = (type: RowType = "letter"): RuleRow => ({ type, from: "", to: type === "tone" ? "high" : type === "setting" ? "off" : type === "consonant" ? "phoneme" : "", note: "" });

/** a row turned into another type keeps what still makes sense and fills the rest with defaults */
function retype(row: RuleRow, type: RowType): RuleRow {
  if (type === row.type) return row;
  const b = blank(type);
  if (type === "setting") return { ...b, from: "aspiration", note: row.note };
  if (type === "comment") return { ...b, note: row.note };
  return { ...b, from: row.type === "setting" ? "" : row.from, note: row.note };
}

function RowFields(props: { row: RuleRow; i: number; onChange: (r: RuleRow) => void }) {
  const { row, i } = props;
  const set = (patch: Partial<RuleRow>) => props.onChange({ ...row, ...patch });
  const n = i + 1;
  if (row.type === "comment") {
    return <input className="rule-note rule-wide" value={row.note} onChange={(e) => set({ note: e.target.value })} placeholder="A note: the source, a page" aria-label={`Row ${n}: note`} />;
  }
  if (row.type === "language") {
    return <input className="rule-wide" value={row.from} onChange={(e) => set({ from: e.target.value })} placeholder="The language's name" aria-label={`Row ${n}: language name`} />;
  }
  const from =
    row.type === "setting" ? (
      <select value={row.from} onChange={(e) => set({ from: e.target.value })} aria-label={`Row ${n}: setting`}>
        {SETTINGS.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
    ) : (
      <input
        value={row.from}
        onChange={(e) => set({ from: e.target.value })}
        list={row.type === "tone" ? "rule-tone-marks" : undefined}
        placeholder={row.type === "tone" ? "mark, e.g. ˈ" : row.type === "consonant" || row.type === "vowel" ? "IPA" : "as written, e.g. α"}
        aria-label={`Row ${n}: from`}
      />
    );
  const to =
    row.type === "tone" ? (
      <select value={row.to} onChange={(e) => set({ to: e.target.value })} aria-label={`Row ${n}: tone level`}>
        {!(TONE_LEVELS as readonly string[]).includes(row.to) && <option value={row.to}>{row.to || "level"}</option>}
        {TONE_LEVELS.map((l) => (
          <option key={l} value={l}>
            {l}
          </option>
        ))}
      </select>
    ) : row.type === "setting" ? (
      <select value={row.to} onChange={(e) => set({ to: e.target.value })} aria-label={`Row ${n}: on or off`}>
        <option value="on">on</option>
        <option value="off">off</option>
      </select>
    ) : row.type === "consonant" ? (
      <select value={row.to || "phoneme"} onChange={(e) => set({ to: e.target.value })} aria-label={`Row ${n}: phoneme or allophone`}>
        <option value="phoneme">phoneme</option>
        <option value="allophone">(allophone)</option>
      </select>
    ) : row.type === "vowel" ? (
      <input value={row.to} onChange={(e) => set({ to: e.target.value })} placeholder="height backness" aria-label={`Row ${n}: place on the vowel chart`} />
    ) : (
      <input value={row.to} onChange={(e) => set({ to: e.target.value })} placeholder="IPA, e.g. a" aria-label={`Row ${n}: to`} />
    );
  return (
    <>
      {from}
      {to}
      <input className="rule-note" value={row.note} onChange={(e) => set({ note: e.target.value })} placeholder="note" aria-label={`Row ${n}: note`} />
    </>
  );
}

export function RulesEditor(props: { rules: string; onRules: (csv: string) => void; summary: string; errors: string[]; ipa: string }) {
  const file = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<RuleRow[]>(() => csvToRows(props.rules));
  const [asCsv, setAsCsv] = useState(false);
  // the charts change the same CSV: when it changes from outside the table, the table follows
  useEffect(() => {
    if (props.rules !== rowsToCsv(rows)) setRows(csvToRows(props.rules));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.rules]);
  /** new rules from outside the table (a file, the example, Clear) */
  const replace = (csv: string) => {
    setRows(csvToRows(csv));
    props.onRules(csv);
  };
  const edit = (next: RuleRow[]) => {
    setRows(next);
    props.onRules(rowsToCsv(next));
  };
  const load = async (f: File | undefined) => {
    if (f) replace(await f.text());
  };
  const example = async () => {
    const r = await fetch(`${BASE}data/rules/fefe-ngangoum2015.csv`);
    if (r.ok) replace(await r.text());
  };
  // the person's own rules, saved as a file on their device (nothing leaves the browser)
  const save = () => {
    const url = URL.createObjectURL(new Blob([rowsToCsv(rows)], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "rules.csv" });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const toggleCsv = () => {
    if (asCsv) setRows(csvToRows(props.rules));
    setAsCsv(!asCsv);
  };
  return (
    <div className="say-rules">
      <div className="say-rules-tools">
        <Chip toggle={false} onClick={() => file.current?.click()}>
          Load CSV
        </Chip>
        <input ref={file} type="file" accept=".csv,text/csv,text/plain" hidden onChange={(e) => void load(e.target.files?.[0]).then(() => (e.target.value = ""))} />
        <Chip toggle={false} onClick={save} disabled={!rows.length}>
          Save CSV
        </Chip>
        <Chip toggle={false} onClick={() => void example()} title="Ngangoum (2015)'s Fe'fe' transcription">
          Fe'fe' example
        </Chip>
        <Chip toggle={false} onClick={() => replace("")} disabled={!rows.length && !props.rules}>
          Clear
        </Chip>
        <Chip on={asCsv} onClick={toggleCsv} title="The same rules as CSV text, for pasting many rows at once">
          As CSV
        </Chip>
        <span className="say-rules-summary">{props.summary}</span>
      </div>
      <p className="say-rules-note">Read in this browser only, never uploaded. Load only rules you may use: no copyrighted material.</p>
      {asCsv ? (
        <>
          <textarea
            className="say-rules-text"
            value={props.rules}
            onChange={(e) => props.onRules(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
            rows={5}
            spellCheck={false}
            aria-label="Reading rules, as CSV rows: type, from, to, note"
            placeholder={CSV_PLACEHOLDER}
          />
          <div className="say-skipped" aria-live="polite">
            {props.errors.map((e) => (
              <p key={e}>{e}</p>
            ))}
          </div>
        </>
      ) : (
        <div className="rule-table" role="group" aria-label="Reading rules" onKeyDown={(e) => e.stopPropagation()}>
          <datalist id="rule-tone-marks">
            {TONE_MARKS.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
          {rows.length > 0 && (
            <div className="rule-row rule-head" aria-hidden="true">
              <span>Type</span>
              <span>From</span>
              <span>To</span>
              <span className="rule-note">Note</span>
              <span />
            </div>
          )}
          {rows.map((row, i) => {
            const err = rowError(row);
            return (
              <div key={i} className={`rule-row${err ? " bad" : ""}`}>
                <select value={row.type} onChange={(e) => edit(rows.map((r, j) => (j === i ? retype(r, e.target.value as RowType) : r)))} aria-label={`Row ${i + 1}: type`}>
                  {TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <RowFields row={row} i={i} onChange={(r) => edit(rows.map((x, j) => (j === i ? r : x)))} />
                <button type="button" className="rule-del" onClick={() => edit(rows.filter((_, j) => j !== i))} aria-label={`Delete row ${i + 1}`} title="Delete this row">
                  ×
                </button>
                {err && <p className="rule-err">{err}</p>}
              </div>
            );
          })}
          <div className="rule-add">
            <Chip toggle={false} onClick={() => edit([...rows, blank()])}>
              + Letter
            </Chip>
            <Chip toggle={false} onClick={() => edit([...rows, blank("tone")])}>
              + Tone
            </Chip>
            <Chip toggle={false} onClick={() => edit([...rows, { ...blank("setting"), from: "aspiration" }])}>
              + Setting
            </Chip>
            <Chip toggle={false} onClick={() => edit([...rows, blank("comment")])}>
              + Note
            </Chip>
          </div>
        </div>
      )}
      <p className="say-rules-ipa" aria-label="The words as IPA">
        {props.ipa ? `IPA: ${props.ipa}` : ""}
      </p>
    </div>
  );
}
