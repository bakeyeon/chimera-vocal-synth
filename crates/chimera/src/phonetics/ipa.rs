//! IPA string → segments (stress ˈ ˌ, length ː, tie bars, affricates, diphthongs, word gaps).

use super::{Release, Secondary, Segment, Tip};
use super::inventory::{Manner, PhonemeDef, Voicing};
use crate::anatomy::human::ArticKey;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

const VOWEL_CHARS: &str = "iyɨʉɯuɪʏʊeøɘɵɤoəɛœɜɞʌɔæɐaɶɑɒɝɚɿʅ";
const MULTI: [&str; 14] = ["tʃ", "dʒ", "ts", "dz", "pf", "tɕ", "dʑ", "tʂ", "dʐ", "aɪ", "aʊ", "ɔɪ", "eɪ", "oʊ"];
const ALIASES: [(&str, &str); 9] = [("t͡ʃ", "tʃ"), ("d͡ʒ", "dʒ"), ("t͡s", "ts"), ("d͡z", "dz"), ("ɡ", "g"), ("ʧ", "tʃ"), ("ʤ", "dʒ"), ("r̥", "r"), ("ɐ̯", "ɐ")];

/// combining tilde and combining diaeresis below: the vowel before them is nasalized, breathy
const NASALIZED: char = '\u{303}';
const BREATHY: char = '\u{324}';
/// combining inverted breve below (non-syllabic, `aɪ̯`) and combining vertical line below (syllabic,
/// `bʌtn̩`): in most dictionary IPA, and the voice says the sound they mark, so they are never reported
const NONSYLLABIC: char = '\u{32F}';
const SYLLABIC: char = '\u{329}';
/// the level-tone diacritics on a vowel and their level on Chao's scale (see `Segment::tone`):
/// double acute, acute, macron, grave, double grave
const TONE_MARKS: [(char, u8); 5] = [('\u{30B}', 5), ('\u{301}', 4), ('\u{304}', 3), ('\u{300}', 2), ('\u{30F}', 1)];

fn tone_of(c: char) -> Option<u8> {
    TONE_MARKS.iter().find(|(m, _)| *m == c).map(|(_, l)| *l)
}

/// the contour diacritics on a vowel and the levels they mean, as the IPA chart gives them: caron
/// rising ˩˥, circumflex falling ˥˩, high rising ˦˥, low rising ˩˨, rising-falling ˧˦˧
const CONTOUR_MARKS: [(char, &[u8]); 5] = [('\u{30C}', &[1, 5]), ('\u{302}', &[5, 1]), ('\u{1DC4}', &[4, 5]), ('\u{1DC5}', &[1, 2]), ('\u{1DC8}', &[3, 4, 3])];

fn contour_of(c: char) -> Option<&'static [u8]> {
    CONTOUR_MARKS.iter().find(|(m, _)| *m == c).map(|(_, l)| *l)
}

/// Chao's tone letters ˥ … ˩, and the superscript digits written for them (ma⁵⁵, ma²¹⁴): levels 5 … 1
fn tone_letter(c: char) -> Option<u8> {
    match c {
        '˥' | '⁵' => Some(5),
        '˦' | '⁴' => Some(4),
        '˧' | '³' => Some(3),
        '˨' | '²' => Some(2),
        '˩' | '¹' => Some(1),
        _ => None,
    }
}

/// the vowel diacritics that move a vowel on the chart (`Segment::vowel_at`): advanced, retracted,
/// centralized, mid-centralized, raised, lowered, advanced and retracted tongue root
const ADVANCED: char = '\u{31F}';
const RETRACTED: char = '\u{320}';
const CENTRALIZED: char = '\u{308}';
const MID_CENTRALIZED: char = '\u{33D}';
const RAISED: char = '\u{31D}';
const LOWERED: char = '\u{31E}';
const ATR: char = '\u{318}';
const RTR: char = '\u{319}';
/// the tongue-tip marks on a coronal consonant (`Segment::tip`): dental (bridge below), apical
/// (inverted bridge below), laminal (square below)
const DENTAL: char = '\u{32A}';
const APICAL: char = '\u{33A}';
const LAMINAL: char = '\u{33B}';
fn tip_of(c: char) -> Option<Tip> {
    match c {
        DENTAL => Some(Tip::Dental),
        APICAL => Some(Tip::Apical),
        LAMINAL => Some(Tip::Laminal),
        _ => None,
    }
}
/// no audible release (left angle above), on a stop
const UNRELEASED: char = '\u{31A}';

/// a consonant made with the front of the tongue (its tip's place is in its targets)
fn coronal(ipa: &str) -> bool {
    consonant(ipa).is_some_and(|c| c.targets.get(ArticKey::TtX).is_some() && c.manner != Manner::Glottal)
}

/// a stop the lungs' air releases through the mouth (not a nasal, an implosive or a click)
fn oral_stop(ipa: &str) -> bool {
    consonant(ipa).is_some_and(|c| c.manner == Manner::Stop && c.airstream.is_none() && c.nasal != Some(true))
}

/// the nasals written small before a stop for prenasalization (ᵐb ⁿd ᵑg), as their full nasals
fn prenasal(c: char) -> Option<&'static str> {
    match c {
        'ᵐ' => Some("m"),
        'ⁿ' => Some("n"),
        'ᵑ' => Some("ŋ"),
        _ => None,
    }
}
/// how long a prenasalized stop's nasal part lasts (s)
const PRENASAL_DUR: f64 = 0.045;

fn is_vowel_shift(c: char) -> bool {
    matches!(c, ADVANCED | RETRACTED | CENTRALIZED | MID_CENTRALIZED | RAISED | LOWERED | ATR | RTR)
}

/// A vowel moved by its diacritics from its reference place (`vowel_data`), as [height, backness,
/// rounding]: a step of 0.15 for advanced, retracted, raised and lowered, most of the way to the
/// centre for centralized (backness) and mid-centralized (both), a smaller step down-and-forward or
/// up-and-back for the tongue root. None: not a reference vowel.
fn shifted_vowel(ipa: &str, marks: &[char]) -> Option<[f64; 3]> {
    let r = super::vowel_data::VOWELS.iter().find(|v| v.ipa == ipa)?;
    let (mut h, mut b) = (r.height, r.back);
    for m in marks {
        match *m {
            ADVANCED => b -= 0.15,
            RETRACTED => b += 0.15,
            CENTRALIZED => b += (0.5 - b) * 0.6,
            MID_CENTRALIZED => {
                b += (0.5 - b) * 0.6;
                h += (0.5 - h) * 0.6;
            }
            RAISED => h -= 0.15,
            LOWERED => h += 0.15,
            ATR => {
                h -= 0.08;
                b -= 0.05;
            }
            RTR => {
                h += 0.08;
                b += 0.05;
            }
            _ => {}
        }
    }
    Some([h.clamp(0.0, 1.0), b.clamp(0.0, 1.0), if r.round { 1.0 } else { 0.0 }])
}

/// the ring below (above, on a letter with a descender: ŋ̊) makes a sound voiceless; the caret
/// below makes a voiceless one voiced
const DEVOICED: [char; 2] = ['\u{325}', '\u{30A}'];
const VOICED_MARK: char = '\u{32C}';

/// a voiceless consonant's voiced counterpart: the same place and manner (s̬ z, t̬ d)
fn voiced_counterpart(ipa: &str) -> Option<&'static str> {
    let c = consonant(ipa)?;
    super::inventory::consonants().iter().find(|v| v.place == c.place && v.manner == c.manner && v.voicing == Voicing::Voiced && v.ipa != ipa).map(|v| v.ipa)
}

/// downstep and upstep: the tone register steps down or up from the next vowel on
const DOWNSTEP: char = 'ꜜ';
const UPSTEP: char = 'ꜛ';

/// a combining mark the tokenizer looks at after a letter (the two combining blocks)
fn is_combining(c: char) -> bool {
    ('\u{300}'..='\u{36F}').contains(&c) || ('\u{1DC0}'..='\u{1DFF}').contains(&c)
}

/// set a vowel's tone from levels: one level (or all alike) a level tone, more a contour
fn set_levels(seg: &mut Segment, levels: &[u8]) {
    seg.tone = levels.first().copied();
    seg.contour = (levels.len() > 1 && levels.iter().any(|l| *l != levels[0])).then(|| levels.to_vec());
}
/// NFC composes these vowels with their mark into one code point; the tokenizer reads them as the
/// vowel and the mark (those that don't compose, like ɛ̃, arrive as two)
const PRECOMPOSED: [(&str, &str); 7] = [("ã", "a\u{303}"), ("õ", "o\u{303}"), ("ẽ", "e\u{303}"), ("ĩ", "i\u{303}"), ("ũ", "u\u{303}"), ("ỹ", "y\u{303}"), ("ṳ", "u\u{324}")];

fn known() -> &'static HashSet<&'static str> {
    static K: OnceLock<HashSet<&'static str>> = OnceLock::new();
    K.get_or_init(|| {
        let mut k: HashSet<&'static str> = super::inventory::consonant_symbols().iter().copied().collect();
        for (i, c) in VOWEL_CHARS.char_indices() {
            k.insert(&VOWEL_CHARS[i..i + c.len_utf8()]);
        }
        k.extend(MULTI);
        k
    })
}

/// Force the tables (the known-symbol set and the NFC data), so nothing initialises lazily later.
pub fn init() {
    known();
    nfc_tables();
}

pub fn tokenize_ipa(input: &str) -> Vec<Segment> {
    tokenize(input, &mut Gaps::default())
}

/// What `tokenize` leaves out of its input without a word.
#[derive(Default)]
struct Gaps {
    /// symbols it does not know
    unknown: Vec<String>,
    /// letters that carried a combining mark it does not model, and marks it reads written after a
    /// sound they do not apply to (shown with that sound)
    marked: Vec<String>,
}

fn add(list: &mut Vec<String>, item: String) {
    if !list.contains(&item) {
        list.push(item);
    }
}

/// A lone combining mark is shown on a dotted circle, so it is visible.
fn shown(s: &str) -> String {
    if s.chars().next().is_some_and(|c| ('\u{300}'..='\u{36F}').contains(&c)) { format!("\u{25CC}{s}") } else { s.to_string() }
}

impl Gaps {
    /// A mark the tokenizer reads, written after a sound it does not apply to (ʲ after a vowel, ʱ
    /// after a voiceless stop): reported with that sound, or alone when no sound precedes it.
    fn ignore(&mut self, after: Option<&Segment>, mark: char) {
        add(
            &mut self.marked,
            match after {
                Some(s) if s.ipa != "_" => format!("{}{mark}", s.ipa),
                _ => shown(&mark.to_string()),
            },
        );
    }
}

/// What the engine will not say as written in a piece of IPA text (see [`skipped_ipa`]).
#[derive(Clone, Debug, Default, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkippedIpa {
    /// symbols the tokenizer does not know (a tone letter, a click, a capital, a typo): dropped
    pub unknown: Vec<String>,
    /// symbols the tokenizer knows and the planner has no sound for (a vowel letter without a
    /// calibrated vowel): dropped
    pub no_sound: Vec<String>,
    /// letters written with a mark the engine does not model (a devoicing ring; not the syllabic and
    /// non-syllabic marks `n̩` `ɪ̯`, which are in most dictionary IPA and the voice says the sound),
    /// or a mark it reads written where it cannot apply (`ʲ` after a vowel, `ʱ` after a voiceless
    /// stop), shown with the letter: the letter is said, the mark is not
    pub ignored_marks: Vec<String>,
}

impl SkippedIpa {
    pub fn is_empty(&self) -> bool {
        self.unknown.is_empty() && self.no_sound.is_empty() && self.ignored_marks.is_empty()
    }

    /// One line per kind that is not empty, ready to print after `warning: `. The labels are the
    /// ones the Speak notice shows (`Not said`, `No sound yet`, `Mark ignored`).
    pub fn warnings(&self) -> Vec<String> {
        let mut out = Vec::new();
        let mut line = |what: &str, items: &[String]| {
            if !items.is_empty() {
                out.push(format!("{what}: {}", items.join(" ")));
            }
        };
        line("not said", &self.unknown);
        line("no sound yet", &self.no_sound);
        line("mark ignored", &self.ignored_marks);
        out
    }
}

/// Whether the planner has a sound for a symbol `tokenize_ipa` can emit: a calibrated vowel for
/// some body, a diphthong made of them, or a consonant in the inventory.
fn has_sound(sym: &str) -> bool {
    use crate::anatomy::human::BodyMix;
    [BodyMix::MALE, BodyMix::FEMALE, BodyMix::CHILD].into_iter().any(|b| super::planner::is_vowel(sym, b)) || consonant(sym).is_some()
}

/// What the engine will not say as written in `input`, in input order, each item once: symbols it
/// does not know at all, symbols it knows but has no sound for (derived: `tokenize_ipa` emits
/// them and the planner has no vowel or consonant for them, so the list shrinks as sounds are
/// added), and marks it does not model or cannot apply (the letter is said, the mark is not).
/// The syllabic and non-syllabic marks (U+0329 `n̩`, U+032F `ɪ̯`) are the exception: they are in most
/// dictionary IPA and the voice says the sound they mark, so they are never reported, on any letter
/// or where no letter precedes them.
///
/// The marks `tokenize_ipa` reads (`ʰ ˭`, a tilde or diaeresis below on a vowel, `ʲ`, `ʱ` where
/// they apply), stress, length, tie bars, spaces and `. , |` are not reported, and neither are
/// whitespace of other kinds and the transcription delimiters `/ [ ]` (`/ɕiɛ/`, `[ɕiɛ]`). `tokenize_ipa` itself is unchanged and still drops these silently,
/// so a caller that takes IPA from a person should show this.
pub fn skipped_ipa(input: &str) -> SkippedIpa {
    let mut g = Gaps::default();
    let mut no_sound = Vec::new();
    for seg in tokenize(input, &mut g) {
        if seg.ipa != "_" && !has_sound(&seg.ipa) {
            add(&mut no_sound, seg.ipa);
        }
    }
    SkippedIpa { unknown: g.unknown, no_sound, ignored_marks: g.marked }
}

/// Every symbol `tokenize_ipa` can emit: the inventory's consonants, the vowel letters and the
/// multi-letter affricates and diphthongs. Not every one has a sound (see [`skipped_ipa`]).
pub fn known_ipa_symbols() -> Vec<&'static str> {
    let mut v: Vec<&'static str> = known().iter().copied().collect();
    v.sort_unstable();
    v
}

fn tokenize(input: &str, gaps: &mut Gaps) -> Vec<Segment> {
    let mut s = nfc(input);
    for (a, b) in ALIASES {
        s = s.replace(a, b);
    }
    for (a, b) in PRECOMPOSED {
        s = s.replace(a, b);
    }
    s = split_toned(&s);
    s = s.replace(['\u{35C}', '\u{361}'], ""); // tie bars
    let s: Vec<char> = s.chars().collect();
    let mut out: Vec<Segment> = Vec::new();
    let mut stress = 0u8;
    // a downstep or upstep waiting for the next vowel
    let mut register = 0i8;
    let mut i = 0;
    let known = known();
    while i < s.len() {
        let ch = s[i];
        if ch == 'ˈ' || ch == '\'' {
            stress = 1;
            i += 1;
            continue;
        }
        if ch == 'ˌ' {
            stress = 2;
            i += 1;
            continue;
        }
        if ch == DOWNSTEP || ch == UPSTEP {
            register += if ch == DOWNSTEP { -1 } else { 1 };
            i += 1;
            continue;
        }
        // tone letters (or Chao digits): the levels of the syllable's vowel, written after it, often
        // after its coda as well (Wiktionary's ɕiɛ˥˩): they go to the last vowel before them
        if tone_letter(ch).is_some() {
            let mut levels = Vec::new();
            while i < s.len()
                && let Some(l) = tone_letter(s[i])
            {
                levels.push(l);
                i += 1;
            }
            match out.iter_mut().rev().take_while(|g| g.ipa != "_").find(|g| is_vowel_token(&g.ipa)) {
                Some(v) => set_levels(v, &levels),
                None => add(&mut gaps.unknown, levels.iter().map(|l| ['˩', '˨', '˧', '˦', '˥'][*l as usize - 1]).collect()),
            }
            continue;
        }
        if ch == ' ' || ch == '.' || ch == '|' || ch == ',' {
            if let Some(last) = out.last_mut() {
                last.word_end = Some(true);
            }
            if ch == ',' || ch == '|' {
                out.push(Segment { ipa: "_".into(), dur: Some(0.16), ..Default::default() });
            }
            i += 1;
            continue;
        }
        // an explicit length in milliseconds after a sound, `s{120}`: the sound lasts that long at
        // rate 1 (Segment::dur). Anything else in braces, or braces after no sound, is reported.
        if ch == '{'
            && let Some(close) = s[i..].iter().position(|&c| c == '}').map(|p| i + p)
        {
            let inside: String = s[i + 1..close].iter().collect();
            let ms = inside.trim().parse::<f64>().ok().filter(|v| v.is_finite() && *v >= 5.0 && *v <= 5000.0);
            match (ms, out.last_mut().filter(|l| l.ipa != "_")) {
                (Some(ms), Some(last)) => last.dur = Some(ms / 1000.0),
                _ => add(&mut gaps.unknown, s[i..=close].iter().collect()),
            }
            i = close + 1;
            continue;
        }
        // aspiration marks: ʰ aspirated, ˭ unaspirated (the front end's call; see Segment::aspirated)
        if ch == 'ʰ' || ch == '˭' {
            if let Some(last) = out.last_mut() {
                last.aspirated = Some(ch == 'ʰ');
            }
            i += 1;
            continue;
        }
        // palatalization, on a consonant made with a mouth gesture (not a glottal one)
        if ch == 'ʲ' {
            match out.last_mut().filter(|l| consonant(&l.ipa).is_some_and(|c| c.manner != Manner::Glottal)) {
                Some(last) => last.palatalized = Some(true),
                None => gaps.ignore(out.last(), ch),
            }
            i += 1;
            continue;
        }
        // the ejective mark, on a voiceless stop, affricate or fricative (pʼ tsʼ sʼ)
        if ch == 'ʼ' {
            match out.last_mut().filter(|l| consonant(&l.ipa).is_some_and(|c| c.voicing == Voicing::Voiceless && matches!(c.manner, Manner::Stop | Manner::Affricate | Manner::Fricative) && c.airstream.is_none())) {
                Some(last) => last.ejective = Some(true),
                None => gaps.ignore(out.last(), ch),
            }
            i += 1;
            continue;
        }
        // secondary articulations, on a consonant made in the mouth: labialized, velarized, pharyngealized
        if ch == 'ʷ' || ch == 'ˠ' || ch == 'ˤ' {
            let sec = match ch {
                'ʷ' => Secondary::Labialized,
                'ˠ' => Secondary::Velarized,
                _ => Secondary::Pharyngealized,
            };
            match out.last_mut().filter(|l| consonant(&l.ipa).is_some_and(|c| c.manner != Manner::Glottal)) {
                Some(last) => last.secondary = Some(sec),
                None => gaps.ignore(out.last(), ch),
            }
            i += 1;
            continue;
        }
        // a nasal release (tⁿ) or a lateral one (tˡ), on an oral stop; ᵐ ⁿ ᵑ before a consonant
        // and not after a stop: a prenasalized stop's nasal (ⁿd, as Bantu and Bamileke write it)
        if ch == 'ⁿ' || ch == 'ˡ' || ch == 'ᵐ' || ch == 'ᵑ' {
            let after_stop = out.last().is_some_and(|l| oral_stop(&l.ipa) && (ch != 'ˡ' || coronal(&l.ipa)));
            let before_consonant = s.get(i + 1).is_some_and(|n| consonant(&n.to_string()).is_some() || MULTI.iter().any(|m| starts_with_at(&s, i + 1, m) && consonant(m).is_some()));
            if (ch == 'ⁿ' || ch == 'ˡ') && after_stop {
                out.last_mut().unwrap().release = Some(if ch == 'ⁿ' { Release::Nasal } else { Release::Lateral });
            } else if let (Some(n), true) = (prenasal(ch), before_consonant) {
                out.push(Segment { ipa: n.into(), dur: Some(PRENASAL_DUR), stress: Some(0), ..Default::default() });
            } else {
                gaps.ignore(out.last(), ch);
            }
            i += 1;
            continue;
        }
        // a breathy-voiced release, on a voiced stop or affricate (Hindi bʱ dʱ gʱ)
        if ch == 'ʱ' {
            match out.last_mut().filter(|l| consonant(&l.ipa).is_some_and(|c| c.voicing == Voicing::Voiced && matches!(c.manner, Manner::Stop | Manner::Affricate))) {
                Some(last) => last.breathy = Some(true),
                None => gaps.ignore(out.last(), ch),
            }
            i += 1;
            continue;
        }
        // a vowel mark after the length mark instead of the vowel (ɛː̃)
        if (ch == NASALIZED || ch == BREATHY || tone_of(ch).is_some() || contour_of(ch).is_some()) && i > 0 && (s[i - 1] == 'ː' || s[i - 1] == ':') {
            match out.last_mut().filter(|l| is_vowel_token(&l.ipa)) {
                Some(last) if ch == NASALIZED => last.nasalized = Some(true),
                Some(last) if ch == BREATHY => last.breathy = Some(true),
                Some(last) if contour_of(ch).is_some() => set_levels(last, contour_of(ch).unwrap()),
                Some(last) => last.tone = tone_of(ch),
                None => gaps.ignore(out.last(), ch),
            }
            i += 1;
            continue;
        }
        if ch == 'ː' || ch == ':' {
            if let Some(last) = out.last_mut() {
                let first = last.ipa.chars().next();
                last.dur = Some(last.dur.unwrap_or(if first.is_some_and(|c| VOWEL_CHARS.contains(c)) { 0.15 } else { 0.09 }) * 1.7);
            }
            i += 1;
            continue;
        }
        // a syllabic or non-syllabic mark with no sound before it to sit on (the start, after a space
        // or a length mark): dropped, as it always was, but not reported either
        if ch == NONSYLLABIC || ch == SYLLABIC {
            i += 1;
            continue;
        }
        let mut tok = String::new();
        for m in MULTI {
            if starts_with_at(&s, i, m) {
                tok = m.to_string();
            }
        }
        if tok.is_empty() {
            tok = ch.to_string();
        }
        i += tok.chars().count();
        // combining diacritics: the tilde and the diaeresis below on a vowel are read, the rest we
        // do not model
        let marks_from = i;
        let (mut nasalized, mut breathy, mut tone, mut contour, mut devoiced, mut voiced) = (false, false, None, None, false, false);
        let (mut tip, mut unreleased) = (None, false);
        let mut shifts: Vec<char> = Vec::new();
        while i < s.len() && is_combining(s[i]) {
            tip = tip_of(s[i]).or(tip);
            unreleased |= s[i] == UNRELEASED;
            nasalized |= s[i] == NASALIZED;
            breathy |= s[i] == BREATHY;
            tone = tone_of(s[i]).or(tone);
            contour = contour_of(s[i]).or(contour);
            devoiced |= DEVOICED.contains(&s[i]);
            voiced |= s[i] == VOICED_MARK;
            if is_vowel_shift(s[i]) {
                shifts.push(s[i]);
            }
            i += 1;
        }
        // a voiceless consonant marked voiced is its voiced counterpart (s̬ z)
        let mut voiced_read = false;
        if voiced && let Some(v) = voiced_counterpart(&tok) {
            tok = v.to_string();
            voiced_read = true;
        }
        if !known.contains(tok.as_str()) {
            // whitespace and the delimiters IPA is written between (/phonemic/, [phonetic]) are structure
            if !tok.chars().all(|c| c.is_whitespace() || matches!(c, '/' | '[' | ']')) {
                add(&mut gaps.unknown, shown(&tok));
            }
            continue;
        }
        let is_v = is_vowel_token(&tok);
        let tip_read = tip.is_some() && coronal(&tok);
        let unreleased_read = unreleased && oral_stop(&tok);
        // what is left unread: any mark but a tilde or diaeresis below on a vowel, and the
        // syllabic and non-syllabic marks on any letter (never reported)
        // a ring on a voiceless consonant says what it is already: read, nothing to do
        let unread: String = s[marks_from..i]
            .iter()
            .copied()
            .filter(|c| !(is_v && (*c == NASALIZED || *c == BREATHY || tone_of(*c).is_some() || contour_of(*c).is_some() || is_vowel_shift(*c))) && !DEVOICED.contains(c) && !(voiced_read && *c == VOICED_MARK) && !(tip_read && tip_of(*c).is_some()) && !(unreleased_read && *c == UNRELEASED) && *c != NONSYLLABIC && *c != SYLLABIC)
            .collect();
        if !unread.is_empty() {
            add(&mut gaps.marked, format!("{tok}{unread}"));
        }
        let mut seg = Segment { ipa: tok, stress: Some(if is_v { stress } else { 0 }), nasalized: (is_v && nasalized).then_some(true), breathy: (is_v && breathy).then_some(true), tone: tone.filter(|_| is_v), ..Default::default() };
        if tip_read {
            seg.tip = tip;
        }
        if unreleased_read {
            seg.release = Some(Release::Unreleased);
        }
        // devoiced: a vowel, or a consonant with a voice to lose (a voiceless one is already)
        if devoiced && (is_v || consonant(&seg.ipa).is_some_and(|c| c.voicing == Voicing::Voiced)) {
            seg.devoiced = Some(true);
        }
        if is_v {
            if !shifts.is_empty() {
                seg.vowel_at = shifted_vowel(&seg.ipa, &shifts);
            }
            if let Some(c) = contour {
                set_levels(&mut seg, c);
            }
            if register != 0 {
                seg.register = Some(register);
                register = 0;
            }
            stress = 0;
        }
        out.push(seg);
    }
    out
}

fn consonant(ipa: &str) -> Option<&'static PhonemeDef> {
    super::inventory::consonants().iter().find(|c| c.ipa == ipa)
}

fn is_vowel_token(tok: &str) -> bool {
    tok.chars().next().is_some_and(|c| VOWEL_CHARS.contains(c)) && !super::inventory::consonant_symbols().contains(&tok)
}

/// NFC composes a vowel letter and a tone mark into one code point (`è` U+00E8, `ú` U+00FA), which
/// the tokenizer does not know: split those back into the letter and the mark, so the vowel is read
/// with its tone. Only tone marks are split, and only what NFC itself composes (its table, reversed);
/// letters that do not compose (`ø̀`, `ɛ́`) arrive as two code points already.
fn split_toned(s: &str) -> String {
    static SPLIT: OnceLock<HashMap<char, (char, char)>> = OnceLock::new();
    let split = SPLIT.get_or_init(|| nfc_tables().comp.iter().filter(|((_, mark), _)| tone_of(*mark).is_some() || contour_of(*mark).is_some() || *mark == CENTRALIZED).map(|(&pair, &c)| (c, pair)).collect());
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match split.get(&c) {
            Some(&(base, mark)) => {
                out.push(base);
                out.push(mark);
            }
            None => out.push(c),
        }
    }
    out
}

fn starts_with_at(s: &[char], i: usize, m: &str) -> bool {
    m.chars().enumerate().all(|(k, c)| s.get(i + k) == Some(&c))
}

// ---------------------------------------------------------------- NFC
// `String.prototype.normalize("NFC")` without a Unicode crate: canonical decomposition of the code
// points NFC rewrites on their own, canonical ordering, canonical composition. The tables
// (`tools/gen-ipa-nfc.ts`, from the JS engine's ICU) hold every combining class but only the
// compositions whose first character the tokenizer can emit; any other starter is dropped by the
// tokenizer whether it composes or not, so the tokens come out as the TypeScript engine's did.

#[derive(Deserialize)]
struct NfcData {
    ccc: Vec<(u32, u32, u8)>,
    decomp: Vec<(u32, Vec<u32>)>,
    comp: Vec<(u32, u32, u32)>,
}

struct NfcTables {
    /// (first, last, rank) ranges, sorted
    ccc: Vec<(u32, u32, u8)>,
    decomp: HashMap<char, Vec<char>>,
    comp: HashMap<(char, char), char>,
}

fn nfc_tables() -> &'static NfcTables {
    static T: OnceLock<NfcTables> = OnceLock::new();
    T.get_or_init(|| {
        let d: NfcData = serde_json::from_str(include_str!("ipaNfc.generated.json")).expect("ipaNfc.generated.json");
        let ch = |u: u32| char::from_u32(u).expect("code point");
        NfcTables {
            ccc: d.ccc,
            decomp: d.decomp.into_iter().map(|(c, v)| (ch(c), v.into_iter().map(ch).collect())).collect(),
            comp: d.comp.into_iter().map(|(a, b, c)| ((ch(a), ch(b)), ch(c))).collect(),
        }
    })
}

impl NfcTables {
    /// canonical-ordering rank (0 for a starter)
    fn rank(&self, c: char) -> u8 {
        let u = c as u32;
        match self.ccc.binary_search_by(|&(a, b, _)| if b < u { std::cmp::Ordering::Less } else if a > u { std::cmp::Ordering::Greater } else { std::cmp::Ordering::Equal }) {
            Ok(k) => self.ccc[k].2,
            Err(_) => 0,
        }
    }
}

fn nfc(input: &str) -> String {
    let t = nfc_tables();
    let mut cps: Vec<char> = Vec::with_capacity(input.len());
    for c in input.chars() {
        match t.decomp.get(&c) {
            Some(d) => cps.extend(d),
            None => cps.push(c),
        }
    }
    // canonical ordering: each run of non-starters, stably by class
    let mut i = 0;
    while i < cps.len() {
        if t.rank(cps[i]) == 0 {
            i += 1;
            continue;
        }
        let start = i;
        while i < cps.len() && t.rank(cps[i]) != 0 {
            i += 1;
        }
        cps[start..i].sort_by_key(|&c| t.rank(c));
    }
    // canonical composition
    let mut out: Vec<char> = Vec::with_capacity(cps.len());
    let mut starter: Option<usize> = None;
    let mut last: Option<u8> = None;
    for c in cps {
        let r = t.rank(c);
        if let Some(si) = starter
            && last.is_none_or(|l| l < r)
            && let Some(&composed) = t.comp.get(&(out[si], c))
        {
            out[si] = composed;
            continue;
        }
        if r == 0 {
            starter = Some(out.len());
            last = None;
        } else {
            last = Some(r);
        }
        out.push(c);
    }
    out.into_iter().collect()
}
