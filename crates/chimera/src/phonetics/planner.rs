//! Segment sequence → gestural score. Timing and phonation are articulatory: aspiration is a
//! glottal opening gesture peaking at the release (VOT emerges), nasality is velum lowering with
//! anticipation, coarticulation comes from overlapping vowel gestures beneath consonant gestures.
//!
//! Most planners allocate and run off the audio thread. [`plan_timed`] (live notes) and
//! [`oral_gestures_into`] (the beat sequencer) build into a caller's `Vec` and allocate nothing
//! once it has capacity, for up to [`INLINE_SEGMENTS`] segments.

use super::durations::{SegInfo, speech_durations};
use super::inventory::{Airstream, Glottal, Manner, PhonemeDef, Voicing, dental_closure, phoneme};
use super::syllables::is_english_onset;
use super::{Intonation, Plan, PlannedSegment, Release, Secondary, Segment, Tip};
use crate::anatomy::human::{ArticKey, ArticPatch, BodyMix, BodyName};
use crate::control::score::{ControlKey, Gesture, Targets};
use crate::math::{js_max, js_min, js_round};
use serde::{Deserialize, Serialize};
use smallvec::SmallVec;
use std::collections::BTreeMap;
use std::sync::OnceLock;

/// label of the end-of-breath-group abduction (a live note can drop it when the next one starts)
pub const EXHALE_LABEL: &str = "exhale";
/// The end of a sung phrase on a vowel or sonorant (s): the folds are fully apart this long after
/// the last segment's end, having parted over `LET_GO_OPENING` before that; the breath stays on
/// for `LET_GO_BREATH` after the end. Trained singers' notes fall from -3 to -20 dB in about 50 ms
/// and stop about 90 ms after -3 dB (8,095 releases in VocalSet and GTSinger).
const LET_GO_OPEN_AT: f64 = 0.06;
const LET_GO_OPENING: f64 = 0.15;
const LET_GO_BREATH: f64 = 0.015;
/// the opening's gesture strength: low enough that the folds follow its ramp (the voice takes a
/// gesture's glottal opening in full from a weight of 2, which a strength of 6 reaches at a third
/// of its activation, about 39 % of the way along the cosine ramp's time)
const LET_GO_STRENGTH: f64 = 2.0;
/// The shortest final note (its vowel and the sonorants that close it, s) the folds let go of
/// this way. The opening starts `LET_GO_OPENING - LET_GO_OPEN_AT` (90 ms) before
/// the phrase's end; on a shorter note it would start before the note has sounded and the whole
/// note comes out quiet and breathy. Under twice that lead the phrase ends as it did before.
const LET_GO_ROOM: f64 = 2.0 * (LET_GO_OPENING - LET_GO_OPEN_AT);

/// when a sung phrase's breath reaches full drive, after the plan start (its first segment starts at 0.06)
const BREATH_SUNG_AT: f64 = 0.06;

/// How far a voiced fricative's folds part (cm², scaled with the body in the voice). Frication and
/// voicing share the lung pressure, which takes a glottis about as wide as the constriction
/// (Stevens 1971; Elie & Laprie's "regime B"). Here that is a mean glottal area of about 0.13 cm²,
/// through constrictions of 0.10-0.18. The pressure behind the constriction then rises and the
/// voicing weakens by itself, most in /z/, whose constriction is the narrowest. 0.12-0.14 match the
/// TSP speakers' voicing better; `an_f_does_not_click` stops them (hill-climb log, experiments 23 and 32).
const VOICED_FRICATIVE_OPENING: f64 = 0.09;
/// /ð/ after a nasal keeps a small opening: the speakers' has no dip there, nasal level throughout, and
/// this reads about their level (hill-climb log, experiment 24).
const DH_OPENING: f64 = 0.035;

const VOWEL_KEYS: [ArticKey; 9] = [ArticKey::TbX, ArticKey::TbY, ArticKey::Jaw, ArticKey::LipAp, ArticKey::LipProt, ArticKey::LipWidth, ArticKey::Root, ArticKey::Larynx, ArticKey::TtCurl];

/// One calibrated vowel of `vowelTargets.generated.json`.
#[derive(Clone, Debug, Deserialize)]
pub struct VowelTarget {
    pub artic: ArticPatch,
    #[serde(default)]
    pub formants: Vec<f64>,
}

/// body name → IPA → calibrated vowel
pub type VowelTable = BTreeMap<String, BTreeMap<String, VowelTarget>>;

/// The calibrated vowel table (parsed once).
pub fn vowel_table() -> &'static VowelTable {
    static T: OnceLock<VowelTable> = OnceLock::new();
    T.get_or_init(|| serde_json::from_str(include_str!("vowelTargets.generated.json")).expect("vowelTargets.generated.json"))
}

/// Diphthongs and r-coloured vowels expand to vowel sequences. American /eɪ oʊ/ glide toward
/// [i u] (Hillenbrand et al. 1995: /e/ F2 rises ~150 Hz, /o/ F1 falls with F2 steady); with
/// [ɪ ʊ] as targets they barely moved (/e/ and /ɪ/ share F2) and sounded like the steady
/// [eː oː] of Indian English. The other offglides undershoot toward [ɪ ʊ].
pub fn expand(ipa: &str) -> Option<&'static [&'static str]> {
    Some(match ipa {
        "aɪ" => &["a", "ɪ"],
        "aʊ" => &["a", "ʊ"],
        "ɔɪ" => &["ɔ", "ɪ"],
        "eɪ" => &["e", "i"],
        "oʊ" => &["o", "u"],
        "ɚ" => &["ɝ"],
        // rising diphthongs: a short close glide into the main vowel (Mandarin's medials: 话 ua,
        // 天 iɛ, 学 yɛ), written as one nucleus so the glide sings on the beat, inside the note
        "ia" => &["i", "a"],
        "iɛ" => &["i", "ɛ"],
        "iɑ" => &["i", "ɑ"],
        "iʊ" => &["i", "ʊ"],
        "ua" => &["u", "a"],
        "uo" => &["u", "o"],
        "uɑ" => &["u", "ɑ"],
        "uə" => &["u", "ə"],
        "yɛ" => &["y", "ɛ"],
        // Mandarin's er: a central (er4: open) start, the r-colouring arriving in the held vowel
        "əɝ" => &["ə", "ɝ"],
        "aɝ" => &["a", "ɝ"],
        "uɔ" => &["u", "ɔ"],
        // Mandarin's own back u (Zee & Lee 2001: F2 ~660, English /u/'s is ~1000) as the medial glide:
        // the same compounds with `u̠` (vowel_data.rs), beside the ones above, which stay as they were
        "u̠a" => &["u̠", "a"],
        "u̠ɔ" => &["u̠", "ɔ"],
        "u̠ɑ" => &["u̠", "ɑ"],
        "u̠ə" => &["u̠", "ə"],
        "u̠aɪ" => &["u̠", "a", "ɪ"],
        "u̠eɪ" => &["u̠", "e", "i"],
        // and Mandarin's ʊ (ong, and the off-glide of ao ou iao iou, Zee & Lee: F2 ~730 where English /ʊ/ has ~1120)
        "iʊ̠" => &["i", "ʊ̠"],
        "aʊ̠" => &["a", "ʊ̠"],
        "əʊ̠" => &["ə", "ʊ̠"],
        "iaʊ̠" => &["i", "a", "ʊ̠"],
        "iəʊ̠" => &["i", "ə", "ʊ̠"],
        // a central start, Mandarin's ou ([əʊ], where English [oʊ] starts nearly at [u])
        "əʊ" => &["ə", "ʊ"],
        // triphthongs: a glide into a falling diphthong (Mandarin iao, iou, uai, uei)
        "iaʊ" => &["i", "a", "ʊ"],
        "iəʊ" => &["i", "ə", "ʊ"],
        "uaɪ" => &["u", "a", "ɪ"],
        "ueɪ" => &["u", "e", "i"],
        _ => return None,
    })
}

/// A rising nucleus (a rising diphthong or a triphthong): its first part is a short glide.
pub fn is_rising(ipa: &str) -> bool {
    matches!(ipa, "ia" | "iɛ" | "iɑ" | "iʊ" | "ua" | "uo" | "uɑ" | "uə" | "yɛ" | "uɔ" | "əɝ" | "aɝ" | "iaʊ" | "iəʊ" | "uaɪ" | "ueɪ" | "u̠a" | "u̠ɔ" | "u̠ɑ" | "u̠ə" | "u̠aɪ" | "u̠eɪ" | "iʊ̠" | "iaʊ̠" | "iəʊ̠")
}

/// A rising nucleus's on-glide (its first part), sung short at the note's start.
pub fn onglide(ipa: &str) -> Option<&'static str> {
    if is_rising(ipa) { expand(ipa).map(|p| p[0]) } else { None }
}

/// The vowel a sung note holds: a falling diphthong's first part, a rising nucleus's second, else
/// the vowel itself.
pub fn held_vowel(ipa: &str) -> &str {
    match expand(ipa) {
        Some(p) if p.len() >= 2 => p[usize::from(is_rising(ipa))],
        _ => ipa,
    }
}

/// What a held note glides off to at its end: a falling diphthong's (or a triphthong's) last part.
pub fn offglide(ipa: &str) -> Option<&'static str> {
    match expand(ipa) {
        Some(p) if p.len() == 3 || (p.len() == 2 && !is_rising(ipa)) => Some(p[p.len() - 1]),
        _ => None,
    }
}

/// The two vowel targets of a falling diphthong ("aɪ" → ("a", "ɪ"): held, then glided to), or None.
/// Rising diphthongs (Mandarin's "ua") and triphthongs aren't pairs of this kind: see [`onglide`],
/// [`held_vowel`] and [`offglide`].
pub fn diphthong_parts(ipa: &str) -> Option<(&'static str, &'static str)> {
    match expand(ipa) {
        Some(p) if p.len() == 2 && !is_rising(ipa) => Some((p[0], p[1])),
        _ => None,
    }
}

pub fn is_vowel(ipa: &str, body: BodyMix) -> bool {
    let t = vowel_table();
    body.weights().iter().any(|(b, w)| *w > 0.0 && t.get(b.as_str()).is_some_and(|t| t.contains_key(ipa))) || expand(ipa).is_some()
}

/// The calibrated articulation of a vowel for a body: between presets, the presets' calibrated
/// articulations blended by the body's weights.
pub fn vowel_artic(ipa: &str, body: BodyMix) -> Option<ArticPatch> {
    if let Some(b) = body.preset() {
        return preset_vowel_artic(ipa, b);
    }
    let w = body.weights();
    let mut parts = [(0.0, ArticPatch::default()); 3];
    for (i, (b, wi)) in w.iter().enumerate() {
        if *wi > 0.0 {
            parts[i] = (*wi, preset_vowel_artic(ipa, *b)?);
        }
    }
    Some(ArticPatch::blend(&parts))
}

/// How many calibrated vowels a chart place blends, nearest first.
const CHART_NEIGHBOURS: usize = 4;

/// The articulation of a vowel at a place on the vowel chart ([height, backness, rounding], as
/// `vowel_data` places its reference vowels): the calibrated vowels nearest it, weighted by inverse
/// squared distance, so a place on a reference vowel gives that vowel. Only the plain chart vowels
/// take part (not the rhotic ɝ, Mandarin's apical ɿ ʅ or its back u̠ ʊ̠, made with other parts of the
/// tongue). Rounding counts as a third axis, so a rounded place leans on rounded vowels.
pub fn vowel_at_artic(at: [f64; 3], body: BodyMix) -> Option<ArticPatch> {
    let [h, b, r] = at.map(|x| x.clamp(0.0, 1.0));
    let mut near: Vec<(f64, ArticPatch)> = super::vowel_data::VOWELS
        .iter()
        .filter(|v| v.ipa.chars().count() == 1 && !matches!(v.ipa, "ɝ" | "ɿ" | "ʅ"))
        .filter_map(|v| {
            let d2 = (h - v.height).powi(2) + (b - v.back).powi(2) + (r - if v.round { 1.0 } else { 0.0 }).powi(2);
            vowel_artic(v.ipa, body).map(|a| (d2, a))
        })
        .collect();
    near.sort_by(|x, y| x.0.total_cmp(&y.0));
    near.truncate(CHART_NEIGHBOURS);
    if let Some((d2, a)) = near.first()
        && *d2 < 1e-9
    {
        return Some(*a);
    }
    let parts: Vec<(f64, ArticPatch)> = near.into_iter().map(|(d2, a)| (1.0 / d2, a)).collect();
    (!parts.is_empty()).then(|| ArticPatch::blend(&parts))
}

fn preset_vowel_artic(ipa: &str, body: BodyName) -> Option<ArticPatch> {
    let t = vowel_table();
    let v = t.get(body.as_str()).and_then(|b| b.get(ipa)).or_else(|| t.get("male").and_then(|m| m.get(ipa)))?;
    let mut out = ArticPatch::default();
    for k in VOWEL_KEYS {
        if let Some(x) = v.artic.get(k) {
            out.set(k, x);
        }
    }
    // a rhotic's tip is raised and curled back, not resting behind the teeth: without its
    // calibrated position the tip stayed down and /ɝ/'s F3 sat ~15–20 % high (weakly rhotic). The
    // apical vowels are made with the tongue tip, at the place of the sibilant before them (ʅ
    // curled, ɿ not): their tip is part of the vowel too
    if v.artic.get(ArticKey::TtCurl).unwrap_or(0.0) > 0.05 || ipa == "ɿ" {
        if let Some(x) = v.artic.get(ArticKey::TtX) {
            out.set(ArticKey::TtX, x);
        }
        if let Some(x) = v.artic.get(ArticKey::TtY) {
            out.set(ArticKey::TtY, x);
        }
    }
    Some(out)
}

/// Parse the vowel and consonant tables now (so nothing initialises lazily on the audio thread).
pub fn init() {
    vowel_table();
    super::inventory::init();
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanOptions {
    pub body: BodyMix,
    /// voice-clock start time (s)
    pub t0: f64,
    /// speaking-rate multiplier (>1 = faster)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rate: Option<f64>,
    /// baseline pitch (Hz)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub f0: Option<f64>,
    /// "statement" (final fall) or "question" (final rise)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub intonation: Option<Intonation>,
    /// pitch excursion for stressed syllables (fraction)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub accent: Option<f64>,
    /// the last segment is held open-ended (a sung note): no end-of-breath release
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub open_end: Option<bool>,
    /// a sung phrase (`plan_song`): consonants given a pitch hold it, and pitch ramps shrink to
    /// fit short notes. Speech and live notes leave it unset.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sung: Option<bool>,
    /// English speech or plain IPA Speak input: contextual aspiration and weak-vowel timing.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub english_speech: bool,
}

/// JS truthiness of an optional number (`if (s.f0)`: 0 and NaN are false).
#[inline]
pub(crate) fn truthy(x: Option<f64>) -> bool {
    matches!(x, Some(v) if v != 0.0 && !v.is_nan())
}

/// `Partial<HumanArtic>` as gesture targets
#[inline]
pub(crate) fn artic_targets(p: &ArticPatch) -> Targets {
    let mut t = Targets::default();
    for (k, x) in p.iter() {
        t.set(k, x);
    }
    t
}

#[inline]
fn one(k: impl Into<ControlKey>, x: f64) -> Targets {
    Targets::default().with(k, x)
}

/// A planner segment: the input segment plus what the planner attaches to it.
/// Segments [`plan_timed`] handles without allocating (a live note has at most 19: a legato
/// triphthong's off-glide and 8 coda consonants, 8 onset consonants, an on-glide and the vowel).
pub const INLINE_SEGMENTS: usize = 24;

/// A segment whose duration is settled: what [`plan_timed`] plans from. The marks are
/// [`Segment`]'s.
#[derive(Clone, Copy, Debug, Default)]
pub struct TimedSegment<'a> {
    pub ipa: &'a str,
    /// duration (s), before the speaking rate
    pub dur: f64,
    pub stress: Option<u8>,
    pub f0: Option<f64>,
    pub aspirated: Option<bool>,
    pub vot: Option<f64>,
    pub nasalized: Option<bool>,
    pub palatalized: Option<bool>,
    pub breathy: Option<bool>,
    pub glide: Option<f64>,
    pub tone: Option<u8>,
    pub contour: Option<&'a [u8]>,
    pub register: Option<i8>,
    pub vowel_at: Option<[f64; 3]>,
    pub secondary: Option<Secondary>,
    pub devoiced: Option<bool>,
    pub ejective: Option<bool>,
    pub tip: Option<Tip>,
    pub release: Option<Release>,
}

/// What [`plan_timed`] returns besides the gestures.
#[derive(Clone, Copy, Debug)]
pub struct Timing {
    /// end of the last segment (s)
    pub end: f64,
    /// start and end of the last segment (s)
    pub last: (f64, f64),
}

struct Seg<'a> {
    ipa: &'a str,
    dur: f64,
    stress: Option<u8>,
    f0: Option<f64>,
    def: Option<PhonemeDef>,
    vowel: Option<ArticPatch>,
    glide_from: bool,
    aspirated: Option<bool>,
    vot: Option<f64>,
    nasalized: Option<bool>,
    palatalized: Option<bool>,
    breathy: Option<bool>,
    /// a glide off the vowel before it, reached over this long (s): see `Segment::glide`
    glide: Option<f64>,
    /// a level tone: see `Segment::tone`
    tone: Option<u8>,
    /// a contour tone's levels: see `Segment::contour`
    contour: Option<&'a [u8]>,
    /// a register step: see `Segment::register`
    register: Option<i8>,
    /// a place on the vowel chart: see `Segment::vowel_at`
    vowel_at: Option<[f64; 3]>,
    /// a secondary articulation: see `Segment::secondary`
    secondary: Option<Secondary>,
    /// voiceless: see `Segment::devoiced`
    devoiced: Option<bool>,
    /// an ejective: see `Segment::ejective`
    ejective: Option<bool>,
    /// the tongue's tip or blade: see `Segment::tip`
    tip: Option<Tip>,
    /// how a stop lets go: see `Segment::release`
    release: Option<Release>,
}

/// glottal abduction of breathy voice: /ɦ/'s, a gap the folds still vibrate across
const BREATHY_ABDUCTION: f64 = 0.1;
/// how long past its release a breathy-voiced stop's folds stay apart (s), at most to the end of
/// the next segment
const BREATHY_RELEASE: f64 = 0.08;

/// A trill's strikes, `TRILL_HZ` a second: the share of each cycle spent at the place, the
/// ramps (s), the articulator speed, and how far (cm) the tongue is pulled back between strikes.
/// The tongue is too slow (13 Hz) to strike 26 times a second and reopen: at 26 Hz it hovered
/// near the ridge with the voicing all but gone; and above speed 6 it overshot and bounced.
const TRILL_HZ: f64 = 20.0;
const TRILL_STRIKE: f64 = 0.6;
const TRILL_RAMP: f64 = 0.004;
const TRILL_SPEED: f64 = 3.5;
const TRILL_OPEN: f64 = 1.6;
const TRILL_OPEN_BODY: f64 = 0.8;
/// how firmly and how early (s) an alveolar trill raises the tongue body under its strikes
const TRILL_BODY_STRENGTH: f64 = 6.0;
const TRILL_BODY_LEAD: f64 = 0.04;

/// where a trill's articulator is pulled back to between strikes: away from the place by
/// `TRILL_OPEN` (cm) for the tongue, by an open lip gap for the lips
fn trill_open(closed: &ArticPatch) -> ArticPatch {
    let mut open = ArticPatch::default();
    for (k, v) in closed.iter() {
        match k {
            ArticKey::TtY => {
                open.set(k, v - TRILL_OPEN);
            }
            // the tongue body is heavy: pulled back as far as the tip, it could not come back at
            // TRILL_HZ and the uvular trill ʀ never touched
            ArticKey::TbY => {
                open.set(k, v - TRILL_OPEN_BODY);
            }
            ArticKey::LipAp => {
                open.set(k, v + 0.4);
            }
            _ => {}
        }
    }
    open
}

/// velum port area (cm²) of a nasalized vowel, and the ramps of its lowering and raising (s)
const NASAL_VOWEL_PORT: f64 = 0.3;
const NASAL_VOWEL_RAMP: f64 = 0.04;

#[derive(Clone, Copy)]
struct Span {
    t0: f64,
    t1: f64,
}

/// Whether this stop starts a word/component onset or a stressed syllable's onset.
fn english_stop_aspirates(input: &[Segment], i: usize, body: BodyMix) -> bool {
    let word_initial = i == 0 || input[i].component_start
        || input[i - 1].word_end == Some(true) || input[i - 1].ipa == "_";
    for j in i + 1..input.len() {
        let next = &input[j];
        if input[j - 1].word_end == Some(true) || next.component_start || next.ipa == "_" {
            break;
        }
        if is_vowel(&next.ipa, body) {
            let after_onset_s = !word_initial && input[i - 1].ipa == "s"
                && is_english_onset(&input[i - 1..j]);
            return (word_initial || next.stress.unwrap_or(0) > 0) && !after_onset_s;
        }
        // Longer English onsets extend legal shorter clusters.
        if !is_english_onset(&input[i..=j]) {
            break;
        }
    }
    false
}

pub fn plan_utterance(input: &[Segment], o: &PlanOptions) -> Plan {
    let body = o.body;
    let english_speech = o.english_speech && o.sung != Some(true) && o.open_end != Some(true);
    // durations by the Klatt rules, on whole segments (diphthongs before they are split)
    let durs = speech_durations(input, |s| {
        if is_vowel(&s.ipa, body) {
            return SegInfo { vowel: true, ..Default::default() };
        }
        let d = phoneme(&s.ipa, body);
        SegInfo { vowel: false, manner: d.map(|d| d.manner), voiced: Some(d.is_some_and(|d| d.voicing == Voicing::Voiced)), dur: d.map(|d| d.dur) }
    }, english_speech);
    let timed = input.iter().zip(&durs).enumerate().map(|(i, (s, d))| {
        // Resolve English's contextual default before expanding diphthongs. Timed singing
        // and live notes keep their existing release rule, as do front ends with their own timing.
        let aspirated = s.aspirated.or_else(|| {
            if !english_speech || s.vot.is_some() {
                return None;
            }
            let stop = phoneme(&s.ipa, body).is_some_and(|p| p.manner == Manner::Stop && p.voicing == Voicing::Voiceless);
            stop.then(|| english_stop_aspirates(input, i, body))
        });
        TimedSegment {
            ipa: &s.ipa,
            dur: *d,
            stress: s.stress,
            f0: s.f0,
            aspirated,
            vot: s.vot,
            nasalized: s.nasalized,
            palatalized: s.palatalized,
            breathy: s.breathy,
            glide: s.glide,
            tone: s.tone,
            contour: s.contour.as_deref(),
            register: s.register,
            vowel_at: s.vowel_at,
            secondary: s.secondary,
            devoiced: s.devoiced,
            ejective: s.ejective,
            tip: s.tip,
            release: s.release,
        }
    });
    let mut gestures = Vec::new();
    let mut segments = Vec::with_capacity(input.len());
    let timing = plan_timed(timed, o, &mut gestures, Some(&mut segments));
    Plan { gestures, segments, end: timing.end }
}

/// [`plan_utterance`] after the durations are known: appends the gestures to `gestures` and, if
/// given, the timeline to `planned` (which allocates, for its strings).
pub fn plan_timed<'a>(input: impl Iterator<Item = TimedSegment<'a>>, o: &PlanOptions, gestures: &mut Vec<Gesture>, mut planned: Option<&mut Vec<PlannedSegment>>) -> Timing {
    let rate = o.rate.unwrap_or(1.0);
    let body = o.body;
    // what this call adds, for the speaking rate's shortening below
    let first_gesture = gestures.len();
    // expand diphthongs into two vowel targets sharing the duration
    let mut segs: SmallVec<[Seg; INLINE_SEGMENTS]> = SmallVec::new();
    for s in input {
        if let Some(parts) = expand(s.ipa) {
            let base = s.dur;
            // shares of the duration: a falling diphthong 55/45, a rising one 30/70, a triphthong 25/45/30
            let shares: &[f64] = match (parts.len(), is_rising(s.ipa)) {
                (2, false) => &[0.55, 0.45],
                (2, true) => &[0.3, 0.7],
                (3, _) => &[0.25, 0.45, 0.3],
                _ => &[1.0],
            };
            for (i, p) in parts.iter().enumerate() {
                let dur = base * shares.get(i).copied().unwrap_or(1.0);
                // a contour spreads over the parts: the first takes all but the last level, the rest the last
                let (tone, contour) = match s.contour {
                    Some(c) if c.len() > 1 && i == 0 => (c.first().copied(), (c.len() > 2).then(|| &c[..c.len() - 1])),
                    Some(c) if c.len() > 1 => (c.last().copied(), None),
                    _ => (s.tone, None),
                };
                let register = if i == 0 { s.register } else { None };
                segs.push(Seg { ipa: p, dur, stress: s.stress, f0: s.f0, def: None, vowel: None, glide_from: i > 0, aspirated: None, vot: None, nasalized: s.nasalized, palatalized: None, breathy: s.breathy, glide: None, tone, contour, register, vowel_at: None, secondary: None, devoiced: s.devoiced, ejective: None, tip: None, release: None });
            }
        } else {
            segs.push(Seg { ipa: s.ipa, dur: s.dur, stress: s.stress, f0: s.f0, def: None, vowel: None, glide_from: false, aspirated: s.aspirated, vot: s.vot, nasalized: s.nasalized, palatalized: s.palatalized, breathy: s.breathy, glide: s.glide, tone: s.tone, contour: s.contour, register: s.register, vowel_at: s.vowel_at, secondary: s.secondary, devoiced: s.devoiced, ejective: s.ejective, tip: s.tip, release: s.release.or(own_release(s.ipa)) });
        }
    }
    for s in segs.iter_mut() {
        let v = vowel_artic(s.ipa, body).map(|own| s.vowel_at.and_then(|at| vowel_at_artic(at, body)).unwrap_or(own));
        if v.is_some() {
            s.vowel = v;
        } else {
            s.def = phoneme(s.ipa, body).map(|d| match s.tip {
                Some(tip) => with_tip(d, tip),
                None => d,
            });
        }
    }
    for i in 0..segs.len() {
        // (a pause: the utterance's start, or an explicit one, the `_` of IPA's `|` or a comma)
        let after_pause_or_obstruent = i == 0 || segs[i - 1].ipa == "_" || segs[i - 1].def.is_some_and(|d| matches!(d.manner, Manner::Stop | Manner::Affricate | Manner::Fricative));
        if segs[i].ipa == "ð" && after_pause_or_obstruent {
            // /ð/ after a pause, a stop, an affricate or a fricative is a silent dental closure and a
            // weak burst (Zhao 2010; the TSP speakers, hill-climb log, experiment 24). Its span stays Klatt's.
            let d = segs[i].def.as_mut().unwrap();
            d.manner = Manner::Stop;
            d.targets = dental_closure();
        }
    }
    let mut t = o.t0 + 0.06; // breath onset lead
    let mut times: SmallVec<[Span; INLINE_SEGMENTS]> = SmallVec::new();
    for s in &segs {
        let d = s.dur / rate;
        times.push(Span { t0: t, t1: t + d });
        t += d;
    }
    let end = t;
    // ---- vowel gestures: overlap neighbours so the tongue travels vowel-to-vowel
    let v_idx: SmallVec<[usize; INLINE_SEGMENTS]> = segs.iter().enumerate().filter(|(_, s)| s.vowel.is_some()).map(|(i, _)| i).collect();
    for (n, &i) in v_idx.iter().enumerate() {
        let prev = if n > 0 { times[v_idx[n - 1]].t1 } else { times[i].t0 - 0.08 };
        let next = if n < v_idx.len() - 1 { times[v_idx[n + 1]].t0 } else { times[i].t1 + 0.08 };
        // vowel-to-vowel through the consonant (Öhman): the previous vowel lets go early in the gap
        // and the next one's target ramps in over most of it, so the tongue body is already near
        // the next vowel at the release and the transitions carry the consonant's place
        let mut r_in = js_max(0.03, 0.75 * (times[i].t0 - prev)) + 0.01;
        let mut r_out = js_max(0.03, 0.4 * (next - times[i].t1)) + 0.01;
        // a glide off the vowel right before it (`Segment::glide`): it comes in over its given time
        // and that vowel lets go over the glide's own length, so the tongue is on its way from the
        // start of the one ramp to the end of the other and holds neither target in between
        if let Some(g) = segs[i].glide.filter(|_| i > 0 && segs[i - 1].vowel.is_some()) {
            r_in = js_max(0.01, g);
        }
        if i + 1 < segs.len() && segs[i + 1].vowel.is_some() && segs[i + 1].glide.is_some() {
            r_out = js_max(0.01, times[i + 1].t1 - times[i + 1].t0);
        }
        gestures.push(Gesture::new(times[i].t0, times[i].t1, r_in, r_out, 1.0, artic_targets(segs[i].vowel.as_ref().unwrap())).label(segs[i].ipa));
    }
    // utterance-initial/final consonants: lend them the nearest vowel's body posture
    // ---- consonant gestures
    for (i, s) in segs.iter().enumerate() {
        let Span { t0, t1 } = times[i];
        let dur = t1 - t0;
        if let Some(planned) = planned.as_deref_mut() {
            planned.push(PlannedSegment {
                ipa: s.ipa.to_string(),
                t0,
                t1,
                stress: if s.vowel.is_some() { Some(s.stress.unwrap_or(0)) } else { None },
                kind: if s.vowel.is_some() { "vowel".to_string() } else { s.def.map_or("?", |d| d.manner.as_str()).to_string() },
            });
        }
        if s.vowel.is_some() && !s.glide_from {
            // what a vowel's marks hold for the whole vowel, through a diphthong's glide
            let end = times[(i + 1..segs.len()).take_while(|&j| segs[j].glide_from).last().unwrap_or(i)].t1;
            if s.nasalized == Some(true) {
                // nasalized: the velum is down
                gestures.push(Gesture::new(t0, end, NASAL_VOWEL_RAMP, NASAL_VOWEL_RAMP, 4.0, one(ArticKey::Velum, NASAL_VOWEL_PORT)).label("velum"));
            }
            if s.breathy == Some(true) {
                // breathy: the folds part-open, as for /ɦ/
                gestures.push(Gesture::new(t0, end, 0.03, 0.03, 5.0, one(ControlKey::ABDUCTION, BREATHY_ABDUCTION)).label("breathy"));
            }
        }
        let Some(def) = s.def.as_ref() else { continue };
        let next_vowel = i < segs.len() - 1 && segs[i + 1].vowel.is_some();
        let prev_seg = if i > 0 { Some(&segs[i - 1]) } else { None };
        // this segment's own gestures start here (an ejective snaps its closure open, below)
        let own_from = gestures.len();
        let mut add_oral = |tg: &ArticPatch, a: f64, b: f64, speed: f64, label: &str| oral_gestures_into(def, tg, a, b, speed, label, gestures);
        match def.manner {
            // a stop that closes behind another stop's closure, its articulator already placed by
            // the segment before that (the tip raised for /ɹ/ in "sharp tree"), reaches contact
            // sooner than from a vowel: with the usual lead it sealed ~20 ms before the front
            // closure opened, and the tongue then pumped the air shut between the two closures
            // The delay leaves the closure 30 ms before its release (its 10 ms minimum hold and
            // its ~20 ms early release), so a short sung stop isn't pushed past its own end.
            Manner::Stop if pre_placed_behind_closure(&segs, i) => add_oral(&def.targets, t0 + js_min(PLACED_CLOSURE_DELAY, js_max(0.0, dur - 0.03)), t1, 1.55, def.ipa),
            Manner::Stop if s.release.is_some() => {
                // an unreleased stop before a pause stays shut until the breath has died away and
                // the folds have let the mouth's air go (UNRELEASED_FINAL_SEAL)
                let final_unreleased = s.release == Some(Release::Unreleased) && segs.get(i + 1).is_none_or(|n| n.ipa == "_");
                let hold = if final_unreleased { UNRELEASED_FINAL_HOLD } else { RELEASE_HOLD };
                add_oral(&def.targets, t0 + js_min(stop_closure_delay(def.place, prev_seg), js_max(0.0, dur - 0.03)), t1 + hold, 1.55, def.ipa)
            }
            Manner::Stop => add_oral(&def.targets, t0 + js_min(stop_closure_delay(def.place, prev_seg), js_max(0.0, dur - 0.03)), t1, 1.55, def.ipa),
            Manner::Nasal => add_oral(&def.targets, t0 + js_min(nasal_closure_delay(def.place), js_max(0.0, dur - 0.03)), t1, 1.55, def.ipa),
            Manner::Tap => add_oral(&def.targets, t0, t1, 2.8, def.ipa),
            Manner::Trill => {
                // driven trill: the articulator strikes the place and is pulled back between
                // strikes, so the voice carries on through it. Each strike is its own short gesture
                // with tight ramps: with a stop's 30 ms ramp-in and 18 ms ramp-out the strikes
                // overlapped into one held near-closure and the voice stopped for ~90 ms (Spanish
                // "perro" sounded wrong; tests/trill.rs)
                // an alveolar trill's tongue body raised and forward under it before the first
                // strike: the tip stops at the ridge, and a closure seals only once the blade behind
                // it is up (d's, some 30 ms in). With the body at the vowel's the strikes reached
                // d's tip height and never sealed: an approximant, heard as ㄹ
                if def.place == "alveolar" {
                    gestures.push(Gesture::new(t0 - TRILL_BODY_LEAD, t1, 0.03, 0.05, TRILL_BODY_STRENGTH, Targets::default().with(ArticKey::TbX, 3.2).with(ArticKey::TbY, 7.4)).label(def.ipa));
                }
                // a trill made with the tongue body (ʀ) is brought up to its open position first, so
                // each strike moves it the short way: from the vowel's low body the first strike
                // never arrived and the second sealed, one long closure (a ɢ) instead of beats
                if def.targets.get(ArticKey::TbY).is_some() && def.targets.get(ArticKey::TtY).is_none() {
                    gestures.push(Gesture::new(t0 - TRILL_BODY_LEAD, t1, 0.03, 0.05, TRILL_BODY_STRENGTH, artic_targets(&trill_open(&def.targets).with(ArticKey::TbX, def.targets.get(ArticKey::TbX).unwrap_or(2.0)))).label(def.ipa));
                }
                let n = js_max(2.0, js_round(dur * TRILL_HZ));
                let mut k = 0.0;
                while k < n {
                    let a = t0 + (k / n) * dur;
                    let b = a + TRILL_STRIKE * dur / n;
                    gestures.push(Gesture::new(a, b, TRILL_RAMP, TRILL_RAMP, 40.0, artic_targets(&def.targets)).speed(TRILL_SPEED).release_hold(TRILL_RAMP).label(def.ipa));
                    if k + 1.0 < n {
                        gestures.push(Gesture::new(b + 2.0 * TRILL_RAMP, a + dur / n - TRILL_RAMP, TRILL_RAMP, TRILL_RAMP, 40.0, artic_targets(&trill_open(&def.targets))).speed(TRILL_SPEED).label(def.ipa));
                    }
                    k += 1.0;
                }
            }
            Manner::Affricate => {
                let split = t0 + dur * AFFRICATE_CLOSURE;
                add_oral(&def.targets, t0, split, 2.0, def.ipa);
                // the release is the fricative's own gesture, not a contact release's: it takes
                // the fricative's articulators (the jaw too) and holds to the span's end, where
                // the folds have closed (below). Its 8 ms lead hands over from the closure. A span
                // squeezed under 33 ms (a fast sung note) starts it with the span, not before.
                if let Some(rel) = def.release.and_then(|r| phoneme(r, body)) {
                    oral_gestures_into(&rel, &rel.targets, js_max(t0, split - 0.015), t1, 1.4, def.ipa, gestures);
                }
            }
            Manner::Fricative | Manner::Approximant | Manner::Lateral => add_oral(&def.targets, t0, t1, 1.3, def.ipa),
            Manner::Glottal | Manner::Vowel => {}
        }
        // nasality: the velum lowers in anticipation (into the preceding vowel, as in English). The
        // port opens about 37 ms before the span and seals about 29 ms after it, as its lag isn't
        // compensated. 0.45 cm² is ample for the murmur. Before a voiced stop it seals about 44 ms
        // after: the velum's offset is later than before a voiceless one (Beddor 2007), and the
        // speakers' murmur before /d b g/ falls 10-20 ms later than one sealed at 29 (hill-climb log,
        // experiments 25 and 26).
        if def.nasal == Some(true) {
            let before_voiced_stop = segs.get(i + 1).and_then(|n| n.def.as_ref()).is_some_and(|d| d.manner == Manner::Stop && d.voicing == Voicing::Voiced);
            let seal = if before_voiced_stop { t1 - 0.005 } else { t1 - 0.02 };
            gestures.push(Gesture::new(t0 - 0.02, seal, 0.05, 0.03, 4.0, one(ArticKey::Velum, 0.45)).label("velum"));
        }
        // phonation
        let k2 = 1.0; // abduction is body-scaled in the voice
        let mut voiced_again = t1; // when the folds are back, after an aspirated release
        if def.glottal == Some(Glottal::Open) {
            // the folds close 10 ms before the span's end: with the lungs' port fixed, /h/ is 4-5 dB louder and MFA
            // reads it about that much longer than the speakers' (hill-climb log, experiment 32)
            gestures.push(Gesture::new(t0 - 0.01, t1 - 0.01, 0.03, 0.035, 5.0, one(ControlKey::ABDUCTION, 0.33 * k2)).label("h"));
        } else if def.glottal == Some(Glottal::Breathy) {
            gestures.push(Gesture::new(t0, t1, 0.03, 0.03, 5.0, one(ControlKey::ABDUCTION, 0.1 * k2)).label("ɦ"));
        } else if def.glottal == Some(Glottal::Stop) {
            gestures.push(Gesture::new(t0, t1, 0.012, 0.015, 8.0, one(ControlKey::CLOSURE, 1.0)).label("ʔ"));
        } else if s.ejective == Some(true) && def.voicing == Voicing::Voiceless {
            // an ejective (the beatbox's kick): the glottis sealed through the closure and just
            // past it, and the larynx rising like a piston just before the release, so the air
            // behind the closure bursts out compressed, with no breath after it
            let seal = Gesture::new(t0 - 0.012, t1 + 0.03, 0.012, 0.03, 8.0, one(ControlKey::CLOSURE, 1.0)).label("ejective");
            voiced_again = seal.end();
            gestures.push(seal);
            let mut piston = Gesture::new(t1 - 0.07, t1 + 0.004, 0.03, 0.08, 40.0, artic_targets(&ArticPatch::default().with(ArticKey::Larynx, EJECTIVE_LARYNX))).label("ejective");
            piston.speed = Some(3.0);
            gestures.push(piston);
            // at the lips, as the kick does: the jaw raised under the closure, so the air the piston
            // squeezes is a small mouthful (with the vowel's open jaw the whole mouth was behind the
            // lips and pʼ burst at a fifth of p's), and the closure snapped open. Not further back:
            // tʼ and kʼ have little air behind them already, and the raised jaw weakened them
            if def.place.contains("labial") {
                gestures.push(Gesture::new(t0 - 0.02, t1, 0.03, 0.03, EJECTIVE_JAW_STRENGTH, artic_targets(&ArticPatch::default().with(ArticKey::Jaw, EJECTIVE_JAW))).label("ejective"));
                for g in gestures[own_from..].iter_mut().filter(|g| g.strength >= 40.0 && g.label_str() == def.ipa) {
                    g.speed = Some(EJECTIVE_SNAP);
                    g.ramp_out = 0.01;
                }
            }
        } else if def.airstream == Some(Airstream::Click) {
            // a click (the beatbox's tongue click): the back of the tongue seals low against the
            // velum behind the front closure, leaving a pocket, and the dorsum hollows it just
            // before the front lets go, so the release pops inward. The folds stay apart
            if let Some(k) = phoneme("k", body) {
                let back = ArticPatch::default().with(ArticKey::TbX, 2.3).with(ArticKey::TbY, 7.85).with(ArticKey::Jaw, 0.4);
                oral_gestures_into(&k, &back, t0, t1 + 0.035, 2.0, "click", gestures);
            }
            let mut hollow = Gesture::new(t1 - 0.03, t1 + 0.006, 0.04, 0.03, 40.0, artic_targets(&ArticPatch::default().with(ArticKey::Dorsum, 1.0))).label("click");
            hollow.speed = Some(2.0);
            gestures.push(hollow);
            let folds = Gesture::new(t0, t1 + 0.02, 0.02, 0.03, 6.0, one(ControlKey::ABDUCTION, 0.22)).label("click");
            voiced_again = folds.end();
            gestures.push(folds);
        } else if s.release == Some(Release::Unreleased) && def.manner == Manner::Stop {
            // unreleased (Korean's 밥, English's "apt"): the folds shut as the closure forms and stay
            // shut until after it opens, so no air is behind it and its opening is silent (before
            // a pause, see UNRELEASED_FINAL_SEAL)
            if def.voicing == Voicing::Voiceless {
                let before_pause = segs.get(i + 1).is_none_or(|n| n.ipa == "_");
                let until = t1 + if before_pause { UNRELEASED_FINAL_SEAL } else { RELEASE_HOLD + 0.01 };
                let seal = Gesture::new(t0 - 0.01, until, 0.015, 0.03, 8.0, one(ControlKey::CLOSURE, 1.0)).label("unreleased");
                voiced_again = seal.end();
                gestures.push(seal);
            }
        } else if def.voicing == Voicing::Voiceless && s.release.is_some() && def.manner == Manner::Stop {
            // a nasal or lateral release: the folds apart for the closure only, together again as
            // the air finds its way out by the nose or the sides, with no aspiration after it
            let g = Gesture::new(t0 + 0.25 * dur, t1, 0.035, 0.02, 6.0, one(ControlKey::ABDUCTION, 0.22)).label("release");
            voiced_again = g.end();
            gestures.push(g);
        } else if def.voicing == Voicing::Voiceless {
            if def.manner == Manner::Affricate && s.aspirated.is_none() && s.vot.is_none() {
                // apart from the closure on, and together again as the frication ends: in an
                // affricate the frication is the voice onset time, with no [h] after it, and the
                // vowel keeps its planned length. A front end that sets `aspirated` or `vot`
                // (Mandarin's aspirated affricates) gets the stop's gesture below instead.
                let g = affricate_folds(t0 + 0.15 * dur, t1).label("aspiration");
                voiced_again = g.end();
                gestures.push(g);
            } else if def.manner == Manner::Stop || def.manner == Manner::Affricate {
                // as the front end or speech planner says; the remaining default is aspiration
                // before a vowel except after /s/
                let aspirated = s.aspirated.unwrap_or_else(|| next_vowel && !prev_seg.is_some_and(|p| p.ipa == "s"));
                // the folds stay apart past the release by 40% of the default 50 ms (the ramps
                // make up the rest of the aspiration); a front end's longer or shorter `vot` moves
                // that by the whole difference, so the voice onset time it asks for is what it gets
                let past = match (aspirated, s.vot) {
                    (true, None) => DEFAULT_VOT / rate * 0.4, // as before, to the bit
                    (true, Some(v)) => js_max(0.0, 0.4 * DEFAULT_VOT + v - DEFAULT_VOT) / rate,
                    (false, _) => 0.012 * 0.4,
                };
                let ramp_out = if aspirated { 0.045 } else { 0.02 };
                // a front end's aspiration (held past the release, then its ramp) takes at most half
                // the vowel after it: a run of short syllables with Korean's aspirated stops
                // (타쿠타쿠) kept the folds apart through every vowel, and the word came out
                // whispered. English's own aspiration (no `vot`) is left as it was
                let past = match (next_vowel, aspirated, s.vot) {
                    (true, true, Some(_)) => js_min(past, js_max(0.0, MAX_ASPIRATED_SHARE * (times[i + 1].t1 - times[i + 1].t0) - ramp_out)),
                    _ => past,
                };
                let g = Gesture::new(t0 + 0.25 * dur, t1 + past, 0.035, ramp_out, 6.0, one(ControlKey::ABDUCTION, if aspirated { 0.36 } else { 0.22 })).label("aspiration");
                voiced_again = g.end();
                gestures.push(g);
            } else {
                gestures.push(Gesture::new(t0 - 0.015, t1 + 0.005, 0.03, 0.03, 6.0, one(ControlKey::ABDUCTION, 0.3)).label("voiceless"));
            }
        } else if def.ipa == "ð" && def.manner == Manner::Stop {
            // apart behind the closure, so it is silent and the voice follows the release by 15-20 ms
            // as the speakers' does. The opening is /v z/'s constant, not a measured one (experiment 24)
            gestures.push(Gesture::new(t0 - 0.015, t1, 0.03, 0.03, 6.0, one(ControlKey::ABDUCTION, VOICED_FRICATIVE_OPENING)).label("stop-like ð"));
        } else if def.manner == Manner::Fricative {
            // the folds start to part when a voiceless fricative's do, and close as the constriction
            // opens (about 20 ms after t1, for both)
            let after_nasal = prev_seg.and_then(|p| p.def.as_ref()).is_some_and(|d| d.manner == Manner::Nasal);
            let opening = if def.ipa == "ð" && after_nasal { DH_OPENING } else { VOICED_FRICATIVE_OPENING };
            gestures.push(Gesture::new(t0 - 0.015, t1, 0.03, 0.03, 3.0, one(ControlKey::ABDUCTION, opening)).label("voiced frication"));
        } else if def.manner == Manner::Affricate {
            // the speakers' /dʒ/ differs from their /tʃ/ at its ends, not its frication: voice carries into
            // the closure and fades there, and the frication is as loud and as voiceless as /tʃ/'s
            // (hill-climb log, experiment 29). So the same folds, parted only for the release.
            gestures.push(affricate_folds(t0 + dur * AFFRICATE_CLOSURE, t1).label("voiced affricate"));
        }
        // a breathy-voiced release (Hindi bʱ): the folds part as the closure lets go and stay
        // apart into the start of the vowel
        if s.breathy == Some(true) && def.voicing == Voicing::Voiced && matches!(def.manner, Manner::Stop | Manner::Affricate) {
            let until = js_min(t1 + BREATHY_RELEASE, times.get(i + 1).map_or(f64::MAX, |n| n.t1));
            gestures.push(Gesture::new(t1 - 0.02, until, 0.03, 0.03, 5.0, one(ControlKey::ABDUCTION, BREATHY_ABDUCTION)).label("breathy"));
        }
        // palatalization: the tongue body goes toward /j/ under the consonant, stays there until the
        // voice returns, and lets go into the vowel, so the release carries the [j]-like transition
        if s.palatalized == Some(true) {
            if let Some(tg) = palatal_body(def, body) {
                gestures.push(Gesture::new(t0, voiced_again, PALATAL_RAMP, PALATAL_RAMP, PALATAL_STRENGTH, artic_targets(&tg)).label("palatalized"));
            }
        }
        // an implosive: the larynx drops through the voiced closure, so the voice goes on and the
        // air behind the closure rarefies
        if def.airstream == Some(Airstream::Implosive) {
            gestures.push(Gesture::new(t0, t1, 0.03, 0.04, 40.0, artic_targets(&ArticPatch::default().with(ArticKey::Larynx, IMPLOSIVE_LARYNX))).label("implosive"));
        }
        // a nasal release (tⁿ): the velum lowers at the release while the mouth is still shut; a
        // lateral one (tˡ): the sides of the tongue drop while the tip is still on the ridge
        match s.release {
            Some(Release::Nasal) if def.manner == Manner::Stop => gestures.push(Gesture::new(t1 - 0.01, t1 + RELEASE_HOLD + 0.02, 0.02, 0.03, 4.0, one(ArticKey::Velum, 0.45)).label("nasal release")),
            // quick, as a release is: at the side channel's own speed a click's pocket leaked out
            // over ~40 ms and made no pop
            Some(Release::Lateral) if def.manner == Manner::Stop => gestures.push(Gesture::new(t1, t1 + RELEASE_HOLD + 0.02, 0.002, 0.03, 40.0, artic_targets(&ArticPatch::default().with(ArticKey::Lateral, 1.0))).speed(LATERAL_RELEASE_SPEED).label("lateral release")),
            _ => {}
        }
        // a secondary articulation (ʷ ˠ ˤ), held like palatalization's tongue body: from the
        // consonant's start until the voice returns, on the coordinates it doesn't use itself
        if let Some(sec) = s.secondary {
            let tg = secondary_targets(def, sec);
            if !tg.is_empty() {
                gestures.push(Gesture::new(t0, voiced_again, PALATAL_RAMP, PALATAL_RAMP, PALATAL_STRENGTH, artic_targets(&tg)).label("secondary"));
            }
        }
    }
    // a devoiced sound (n̥, l̥, i̥): the folds apart for its span, as for a voiceless consonant
    for (i, s) in segs.iter().enumerate() {
        if s.devoiced == Some(true) {
            let Span { t0, t1 } = times[i];
            gestures.push(Gesture::new(t0, t1, 0.025, 0.03, 6.0, one(ControlKey::ABDUCTION, 0.36)).label("devoiced"));
        }
    }
    let open_end = o.open_end == Some(true);
    let sung = o.sung == Some(true);
    // ---- breath: on through the utterance. A sung phrase's onset is planned (its first vowel
    // lands on the beat), so a singer times the breath to it: the pressure reaches full drive as
    // the first segment starts, and builds into adducted folds or behind the first constriction
    // rather than voicing ahead of the note. Speech and live notes keep their 20 ms lead.
    let breath_at = if sung { BREATH_SUNG_AT } else { 0.04 };
    let last = segs.last();
    let sonorant = last.is_some_and(|l| l.vowel.is_some()) || last.and_then(|l| l.def).is_some_and(|d| matches!(d.manner, Manner::Nasal | Manner::Approximant | Manner::Lateral | Manner::Tap | Manner::Trill));
    // how long the phrase's last note sounds at its end: back from the end over the sonorants that
    // close it, then over its vowel, and over a vowel right before that only at the same pitch (a
    // diphthong's two halves; the note before in a melisma or a hiatus has its own pitch and is
    // not this note). No vowel there: the closing sonorants alone (a hummed or syllabic ending).
    let closing = |g: &Seg| g.vowel.is_none() && g.def.is_some_and(|d| matches!(d.manner, Manner::Nasal | Manner::Approximant | Manner::Lateral | Manner::Tap | Manner::Trill));
    let mut from = segs.len();
    while from > 0 && closing(&segs[from - 1]) {
        from -= 1;
    }
    if from > 0 && segs[from - 1].vowel.is_some() {
        let pitch = segs[from - 1].f0;
        from -= 1;
        while from > 0 && segs[from - 1].vowel.is_some() && segs[from - 1].f0 == pitch {
            from -= 1;
        }
    }
    let room = if from < segs.len() { end - times[from].t0 } else { 0.0 };
    // a sung phrase that ends on a vowel or sonorant is let go by the folds, with the breath still
    // on, where the last voiced stretch is long enough to keep its tone until the opening starts
    let let_go = sung && sonorant && !open_end && room >= LET_GO_ROOM;
    let breath_end = if let_go { end + LET_GO_BREATH } else { end };
    gestures.push(Gesture::new(o.t0 + breath_at, breath_end, 0.04, if open_end { 0.07 } else { 0.05 }, 1.0, one(ControlKey::BREATH, 1.0)).label("breath"));
    // ---- end of the breath group: the folds part as the breath stops, so a final obstruent is
    // released into silence instead of into an added vowel ("cat-uh"). After a spoken vowel or
    // sonorant they part once the pressure has fallen, so the voice fades out instead of ending in
    // an [h]. A sung one ends the way a singer ends a note: the folds part slowly, from before the
    // vowel's end, while the breath is still there, and the tone thins over the last tenth of a
    // second instead of being cut off as the pressure crosses the voicing threshold.
    if !open_end {
        if let_go {
            let at = end + LET_GO_OPEN_AT;
            gestures.push(Gesture::new(at, end + 0.1, LET_GO_OPENING, 0.06, LET_GO_STRENGTH, one(ControlKey::ABDUCTION, 0.22)).label(EXHALE_LABEL));
        } else {
            let at = end + if sonorant { 0.045 } else { 0.015 };
            gestures.push(Gesture::new(at, end + 0.1, 0.03, 0.06, 6.0, one(ControlKey::ABDUCTION, 0.22)).label(EXHALE_LABEL));
        }
    }
    // ---- intonation: pitch targets on vowels
    let f0 = o.f0.unwrap_or(110.0);
    let accent = o.accent.unwrap_or(0.14);
    let total = js_max(0.2, end - o.t0);
    // the nuclear accent: the phrase's last primary-stressed vowel, a bigger excursion that falls
    // (statements) into the final low; earlier accents are smaller (a "hat" pattern)
    let mut nuclear: isize = -1;
    for &i in &v_idx {
        if segs[i].stress == Some(1) && !segs[i].glide_from {
            nuclear = i as isize;
        }
    }
    // downsteps and upsteps so far: each lowers or raises every later tone by a step
    let mut register = 0i32;
    for (n, &i) in v_idx.iter().enumerate() {
        let s = &segs[i];
        register += s.register.unwrap_or(0) as i32;
        let Span { t0, t1 } = times[i];
        // pitch holds through the consonants up to the next vowel (instead of sagging to the base)
        let hold = if n < v_idx.len() - 1 { js_max(t1, times[v_idx[n + 1]].t0 - 0.03) } else { t1 };
        let mut target: f64;
        let has_f0 = truthy(s.f0);
        if has_f0 {
            target = s.f0.unwrap();
        } else if let Some(level) = s.tone {
            // a tone language: the tone sets the vowel's pitch, under the phrase's declination and
            // its register (down- and upsteps); no stress accent and no final fall or rise, which
            // would overwrite the tone
            let decl = 1.0 - 0.1 * (t0 - o.t0) / total;
            let reg = crate::math::pow(2.0, register as f64 * REGISTER_STEP_SEMITONES / 12.0);
            if let Some(levels) = s.contour.filter(|c| c.len() > 1) {
                // a contour: the vowel's time in equal parts, one level each, the last held on
                // into the consonants after it as a level tone is
                let part = (t1 - t0) / levels.len() as f64;
                let r = js_min(0.06, 0.5 * part);
                for (k, l) in levels.iter().enumerate() {
                    let a = t0 + part * k as f64;
                    let b = if k + 1 == levels.len() { hold } else { a + part };
                    gestures.push(Gesture::new(a, b, r, r, 1.0, one(ControlKey::F0, f0 * decl * reg * tone_ratio(*l))).label("pitch"));
                }
                continue;
            }
            target = f0 * decl * reg * tone_ratio(level);
        } else {
            let prog = (t0 - o.t0) / total;
            let decl = 1.0 - 0.1 * prog;
            let is_nuclear = i as isize == nuclear;
            let acc = if s.stress == Some(1) {
                1.0 + (if is_nuclear { accent * 1.8 } else { accent })
            } else if s.stress == Some(2) {
                1.0 + accent * 0.5
            } else {
                1.0
            };
            target = f0 * decl * acc;
            let last = n == v_idx.len() - 1;
            if last && o.intonation == Some(Intonation::Question) {
                target = f0 * 1.35;
            }
            if last && o.intonation.unwrap_or(Intonation::Statement) == Intonation::Statement {
                if is_nuclear && t1 - t0 > 0.08 {
                    // accent peak early in the vowel, then the fall within it
                    gestures.push(Gesture::new(t0, t0 + 0.35 * (t1 - t0), 0.05, 0.05, 1.0, one(ControlKey::F0, target)).label("pitch"));
                    gestures.push(Gesture::new(t0 + 0.55 * (t1 - t0), t1, 0.06, 0.06, 1.0, one(ControlKey::F0, f0 * 0.82)).label("pitch"));
                    continue;
                }
                target = f0 * 0.82;
            }
        }
        let r = if has_f0 && sung { pitch_ramp(t1 - t0) } else { 0.06 };
        gestures.push(Gesture::new(t0, if has_f0 { t1 } else { hold }, r, r, if has_f0 { 6.0 } else { 1.0 }, one(ControlKey::F0, target)).label("pitch"));
    }
    // sung: a consonant given its note's pitch holds it, so the pitch moves during an onset
    // consonant and has arrived when the vowel starts
    for (i, s) in segs.iter().enumerate() {
        if sung && s.vowel.is_none() && truthy(s.f0) {
            let Span { t0, t1 } = times[i];
            let r = pitch_ramp(t1 - t0);
            gestures.push(Gesture::new(t0, t1, r, r, 6.0, one(ControlKey::F0, s.f0.unwrap())).label("pitch"));
        }
    }
    if rate > 1.0 {
        shorten_timing(&mut gestures[first_gesture..], rate);
    }
    let last = times.last().map_or((end, end), |x| (x.t0, x.t1));
    Timing { end, last }
}

/// The share of an affricate's span that is closure, the rest being frication (the TSP speakers'
/// /tʃ/: about 55 ms of closure, 60-65 ms of frication and a fading tail; their /dʒ/: 45-55, about 45).
const AFFRICATE_CLOSURE: f64 = 0.45;

/// An affricate's folds: apart by `open` for the frication, and together again by `t1`, as it ends. A
/// span too short for the 30 ms closing (a fast sung note) closes faster, so the breath doesn't spill
/// into the vowel.
fn affricate_folds(open: f64, t1: f64) -> Gesture {
    let (hold, closing) = if t1 - open > 0.03 { (t1 - 0.03, 0.03) } else { (open, t1 - open) };
    Gesture::new(open, hold, 0.035, closing, 6.0, one(ControlKey::ABDUCTION, 0.36))
}

/// How much later a nasal's closure is aimed than its span's start (s). `oral_gestures_into` brings
/// contact to about its `a` (a median 0-9 ms early in running speech), but a nasal is heard from when
/// the oral area falls under about 0.05 cm², when the sound has already left for the nose, and that
/// is where MFA starts it on a render: a median 7-13 ms before the span at the lips, 14-18 at the
/// tip, 19-20 at the dorsum. Klatt's durations are acoustic, so a span starts where it sounds closed
/// (hill-climb log, experiment 25). A short sung nasal keeps the 30 ms a stop's delay leaves.
fn nasal_closure_delay(place: &str) -> f64 {
    match place {
        "bilabial" | "labiodental" => 0.01,
        "velar" | "uvular" | "palatal" => 0.02,
        _ => 0.015,
    }
}

/// How much later a stop's closure is aimed than its span's start (s), where the sound before it runs
/// up to the closure. `oral_gestures_into` brings contact to about its `a`, and the sound has gone by
/// then. After a vowel the level is 10 dB down and MFA starts the stop a median 3-8 ms before the span
/// at the lips, 13-27 at the tip, 9-15 at the dorsum, with the voicing and the body making no steady
/// difference. A nasal's numbers don't carry over: a lip closure stays loud until nearly shut, and
/// a nasal's sound leaves for the nose. After a sibilant the noise falls as the closing area nears its
/// channel's, and at the tip the tongue is already up: 16-23, 25-35, 14-21. Nothing to aim for
/// otherwise: a pause, stop or nasal before it has nothing running up to the closure, /f t/ closes on
/// time, and after /ɹ l/ the tip closes late already (hill-climb log, experiment 26). The tip's 19 centres its fall
/// in running speech with the lungs' port fixed (experiment 32).
fn stop_closure_delay(place: &str, prev: Option<&Seg>) -> f64 {
    let Some(prev) = prev else { return 0.0 };
    let (lips, tip, dorsum) = if prev.vowel.is_some() {
        (0.005, 0.019, 0.015)
    } else if matches!(prev.ipa, "s" | "z" | "ʃ" | "ʒ") {
        (0.02, 0.03, 0.02)
    } else {
        return 0.0;
    };
    match place {
        "bilabial" | "labiodental" => lips,
        "velar" | "uvular" | "palatal" => dorsum,
        _ => tip,
    }
}

/// How firmly a palatalized consonant's tongue body is held (the overlapping vowel has 1.0, the
/// consonant's own articulators 40), and how long it takes to take and let go of the posture (s)
const PALATAL_STRENGTH: f64 = 3.0;
const PALATAL_RAMP: f64 = 0.04;

/// A secondary articulation's posture (ʷ rounded lips, ˠ the body raised back as for ɫ, ˤ the root
/// drawn back as for ʕ, less far), on the coordinates the consonant does not use itself.
fn secondary_targets(def: &PhonemeDef, sec: Secondary) -> ArticPatch {
    let want: &[(ArticKey, f64)] = match sec {
        Secondary::Labialized => &[(ArticKey::LipProt, 1.0), (ArticKey::LipWidth, 0.05), (ArticKey::LipAp, 0.3)],
        Secondary::Velarized => &[(ArticKey::TbX, 1.9), (ArticKey::TbY, 6.9)],
        Secondary::Pharyngealized => &[(ArticKey::Root, -0.8), (ArticKey::TbX, 1.4)],
    };
    let mut out = ArticPatch::default();
    for (k, x) in want {
        if !def.dominant.contains(k) {
            out.set(*k, *x);
        }
    }
    out
}

/// The tongue body's posture for a palatalized consonant: /j/'s, on the coordinates the consonant
/// itself does not use. A velar closes with the body's height, so only its front-back
/// place moves (fronted); a consonant with no free body coordinate (palatals, uvulars, /w/, /ɫ/,
/// glottals) has nothing to add.
fn palatal_body(def: &PhonemeDef, body: BodyMix) -> Option<ArticPatch> {
    let j = phoneme("j", body)?;
    let mut out = ArticPatch::default();
    for k in [ArticKey::TbX, ArticKey::TbY] {
        if let (false, Some(x)) = (def.dominant.contains(&k), j.targets.get(k)) {
            out.set(k, x);
        }
    }
    (!out.is_empty() && def.place != "palatal" && def.manner != Manner::Glottal).then_some(out)
}

/// Fast speech: segments shrink by the rate, so the gestures' ramps and release holds must shrink
/// too. With fixed ones, a stop's closure outlasted the short vowel after it: at rate 1.8 the /ɑ/
/// of "ɑtɑtɑ" never opened (tests/fast_speech.rs). Pitch and breath gestures keep their ramps.
fn shorten_timing(gestures: &mut [Gesture], rate: f64) {
    for g in gestures.iter_mut().filter(|g| !g.targets.has(ControlKey::F0) && !g.targets.has(ControlKey::BREATH)) {
        g.ramp_in /= rate;
        g.ramp_out /= rate;
        g.release_hold = g.release_hold.map(|h| h / rate);
    }
}

/// Front-to-back order of the oral places of articulation.
fn place_rank(place: &str) -> Option<u8> {
    Some(match place {
        "bilabial" => 0,
        "labiodental" => 1,
        "dental" => 2,
        "alveolar" => 3,
        "postalveolar" => 4,
        "retroflex" => 5,
        "palatal" => 6,
        "velar" => 7,
        "uvular" => 8,
        _ => return None,
    })
}

/// How much later a pre-placed closure behind another stop's closure is aimed (s): the time its
/// shorter travel saves, so it seals as the front closure opens.
const PLACED_CLOSURE_DELAY: f64 = 0.025;
/// a sound's own release, when its symbol says it: the lateral click ǁ lets go at the tongue's
/// sides, its tip still on the ridge (as tˡ does), so the pocket pops out sideways
fn own_release(ipa: &str) -> Option<Release> {
    (ipa == "ǁ").then_some(Release::Lateral)
}

/// how much faster than its own speed the side channel opens for a lateral release
const LATERAL_RELEASE_SPEED: f64 = 6.0;
/// how long past its span a stop with a release of its own (`Segment::release`) keeps its closure (s)
const RELEASE_HOLD: f64 = 0.04;
/// how long past its span an unreleased stop before a pause keeps the glottis shut (s), and its
/// closure: the glottis never seals tight, so the mouth fills behind the closure while the breath
/// dies away. The folds open once it has (the mouth's air goes back down the trachea), and the
/// lips or tongue let go after that, onto air at rest; with the two together the opening popped
const UNRELEASED_FINAL_SEAL: f64 = 0.06;
const UNRELEASED_FINAL_HOLD: f64 = 0.11;

/// A coronal consonant made with another part of the tongue's front (`Segment::tip`): dental moves
/// the contact forward and down onto the teeth (toward θ's and the dental stop's place), apical
/// raises the tip, laminal keeps the tip down and lifts the blade. Not a coronal: as it is.
pub fn with_tip(mut d: PhonemeDef, tip: Tip) -> PhonemeDef {
    let (Some(x), Some(y)) = (d.targets.get(ArticKey::TtX), d.targets.get(ArticKey::TtY)) else { return d };
    match tip {
        Tip::Dental => {
            d.targets.set(ArticKey::TtX, x + 0.6);
            d.targets.set(ArticKey::TtY, y - 0.6);
            if d.place == "alveolar" {
                d.place = "dental";
            }
        }
        Tip::Apical => {
            let curl = d.targets.get(ArticKey::TtCurl).unwrap_or(0.0);
            d.targets.set(ArticKey::TtCurl, curl.max(0.35));
            d.targets.set(ArticKey::TtY, y + 0.1);
        }
        Tip::Laminal => {
            d.targets.set(ArticKey::TtCurl, 0.0);
            d.targets.set(ArticKey::TtX, x - 0.15);
            if d.targets.get(ArticKey::TbY).is_none() {
                d.targets.set(ArticKey::TbX, 3.4);
                d.targets.set(ArticKey::TbY, 7.6);
            }
        }
    }
    d
}

/// An ejective's jaw under its closure, how firmly it is held there, and how fast its closure
/// snaps open (the beatbox kick's)
const EJECTIVE_JAW: f64 = 0.3;
const EJECTIVE_JAW_STRENGTH: f64 = 10.0;
const EJECTIVE_SNAP: f64 = 3.5;
/// How high an ejective's larynx rises behind its closure (the beatbox kick's highest)
const EJECTIVE_LARYNX: f64 = 1.6;
/// How far an implosive's larynx drops through its closure
const IMPLOSIVE_LARYNX: f64 = -1.0;

/// At most this share of the vowel after an aspirated stop goes to its aspiration (the rest is voiced):
/// enough that a syllable's own vowel (풀 alone, 206 ms) keeps the whole 90 ms its front end asks
/// for, and an 80-90 ms vowel in a quick run (타쿠타쿠) still gets its voice.
const MAX_ASPIRATED_SHARE: f64 = 0.55;

/// An aspirated stop's voice onset time when its front end doesn't say (English's), in seconds.
const DEFAULT_VOT: f64 = 0.05;

/// How far apart two neighbouring tone levels are said (semitones): high and low, two steps, are
/// 3 semitones apart. Chosen, not measured: two-tone languages' high and low tones lie a few
/// semitones apart in speech, and the step is the one number to tune against a recording.
pub const TONE_STEP_SEMITONES: f64 = 1.5;

/// How far a downstep lowers (an upstep raises) every tone after it (semitones). Chosen, not
/// measured: a little more than a level step, so a downstepped high stays above a low.
pub const REGISTER_STEP_SEMITONES: f64 = 2.0;

/// A level tone's pitch relative to the voice's (mid, 3, is the voice's own pitch).
pub fn tone_ratio(level: u8) -> f64 {
    crate::math::pow(2.0, (level as f64 - 3.0) * TONE_STEP_SEMITONES / 12.0)
}

/// Whether stop `i` closes behind the closure of the stop before it, with its own articulators
/// already set by the consonant before that one (/t/ in /ɹpt/: the tip is up for the /ɹ/ and
/// stays free during the lip closure; a rhotic vowel raises it too). After any other vowel ("apt",
/// "napkin") the timing is unchanged.
fn pre_placed_behind_closure(segs: &[Seg], i: usize) -> bool {
    let (Some(def), Some(prev)) = (segs[i].def.as_ref(), i.checked_sub(1).and_then(|j| segs[j].def.as_ref())) else { return false };
    if def.manner != Manner::Stop || prev.manner != Manner::Stop || !closes_in_front(prev.place, def.place) || i < 2 {
        return false;
    }
    let before = &segs[i - 2];
    let rhotic = before.vowel.as_ref().filter(|v| v.get(ArticKey::TtCurl).unwrap_or(0.0) > 0.05);
    let Some(tg) = before.def.as_ref().map(|d| &d.targets).or(rhotic) else { return false };
    def.dominant.iter().all(|k| tg.get(*k).is_some())
}

/// Whether a closure at `front` lies in front of one at `back`.
fn closes_in_front(front: &str, back: &str) -> bool {
    matches!((place_rank(front), place_rank(back)), (Some(f), Some(b)) if f < b)
}

/// Ramps of a given pitch (a sung note's) on a segment `dur` long: 60 ms, but at most half the
/// segment. A ramp-in starts before the segment, so in a fast run a full 60 ms would pull the
/// previous vowel off its note for most of its length.
fn pitch_ramp(dur: f64) -> f64 {
    js_min(0.06, js_max(0.008, 0.5 * dur))
}

/// Oral gestures for one consonant constriction held acoustically from `a` to `b` (closure to
/// release): a dominant gesture on the consonant's own articulators and a weak one on the rest.
/// Movement latencies are compensated so that contact and the acoustic release land about on a and
/// b. The closure is heard earlier than contact: see `nasal_closure_delay`, `stop_closure_delay`.
pub fn oral_gestures(def: &PhonemeDef, tg: &ArticPatch, a: f64, b: f64, speed: f64, label: &str) -> Vec<Gesture> {
    let mut out = Vec::with_capacity(4);
    oral_gestures_into(def, tg, a, b, speed, label, &mut out);
    out
}

/// [`oral_gestures`], appended to `out` (at most four gestures; no allocation when `out` has
/// room for them).
pub fn oral_gestures_into(def: &PhonemeDef, tg: &ArticPatch, a: f64, b: f64, speed: f64, label: &str, out: &mut Vec<Gesture>) {
    let mut dom = ArticPatch::default();
    let mut sec = ArticPatch::default();
    for (k, v) in tg.iter() {
        if def.dominant.contains(&k) {
            dom.set(k, v);
        } else {
            sec.set(k, v);
        }
    }
    let is = |k: &ArticKey, a: ArticKey, b: ArticKey, c: ArticKey| *k == a || *k == b || *k == c;
    // the dorsum is heavy: its releases are slower than tip and lip releases
    let body_only = def.dominant.iter().all(|k| is(k, ArticKey::TbX, ArticKey::TbY, ArticKey::Root));
    let sp = if body_only { 1.0 + (speed - 1.0) * 0.35 } else { speed };
    // articulators need ~10–15 ms to climb out of the overshoot (contact) target, so the
    // gesture releases early and the acoustic release lands on the planned boundary:
    // measured movement latencies (closure lag / release lag) per articulator class
    let closing = matches!(def.manner, Manner::Stop | Manner::Nasal | Manner::Affricate);
    let lips_only = def.dominant.iter().all(|k| *k == ArticKey::LipAp || *k == ArticKey::Labiodental);
    let lead = if closing { if body_only { 0.034 } else if lips_only { 0.019 } else { 0.02 } } else { 0.0 };
    // a consonant must own its constriction articulators (Task-Dynamics style): at strength 40
    // the overlapping vowel contributes ~2 %, so closures seal instead of being diluted
    let early = if closing { if body_only { 0.024 } else if lips_only { 0.022 } else { 0.031 } } else { 0.008 };
    if !dom.is_empty() {
        out.push(Gesture::new(a - early, js_max(a + 0.01, b - lead), 0.03, if body_only { 0.03 } else { 0.018 }, 40.0, artic_targets(&dom)).speed(sp).release_hold(0.045).label(label));
    }
    // alveolars front the tongue body during the closure (the alveolar F2 locus, ~1.8 kHz); not a
    // click's, whose tongue body is the back of its sealed pocket (fronted, it shrank the pocket
    // of the alveolar ǁ and left its release a faint click 40 ms late)
    let alveolar = def.place == "alveolar" && def.airstream != Some(Airstream::Click) && tg.get(ArticKey::TbX).is_none() && matches!(def.manner, Manner::Stop | Manner::Nasal | Manner::Fricative | Manner::Affricate | Manner::Tap);
    if alveolar {
        out.push(Gesture::new(a, b, 0.05, 0.05, 1.2, Targets::default().with(ArticKey::TbX, 3.2).with(ArticKey::TbY, 7.4)).label(label));
    }
    if !sec.is_empty() {
        // a velar's front–back place follows the vowel (fronted /k/ in "key", backed in "caw"):
        // its own tbX only weakly, so the F2 locus moves with the vowel as in natural speech
        let place = if body_only { sec.get(ArticKey::TbX) } else { None };
        if place.is_some() {
            sec.values[ArticKey::TbX.index()] = None;
        }
        if !sec.is_empty() {
            out.push(Gesture::new(a, b, 0.05, 0.05, 2.2, artic_targets(&sec)).label(label));
        }
        if let Some(x) = place {
            out.push(Gesture::new(a, b, 0.05, 0.05, 0.25, one(ArticKey::TbX, x)).label(label));
        }
    }
}

/// One phrase of [`plan_phrases`].
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhraseInput {
    pub segments: Vec<Segment>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub intonation: Option<Intonation>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pause: Option<f64>,
}

/// Plan consecutive phrases (each with its own breath group and intonation) from t0.
/// `o.intonation` is ignored (each phrase brings its own).
pub fn plan_phrases(phrases: &[PhraseInput], o: &PlanOptions) -> Plan {
    let mut all = Plan { gestures: Vec::new(), segments: Vec::new(), end: o.t0 };
    let mut t = o.t0;
    for p in phrases {
        let plan = plan_utterance(&p.segments, &PlanOptions { t0: t, intonation: Some(p.intonation.unwrap_or(Intonation::Statement)), ..o.clone() });
        all.gestures.extend_from_slice(&plan.gestures);
        all.segments.extend(plan.segments);
        t = plan.end + p.pause.unwrap_or(0.25);
        all.end = plan.end;
    }
    all
}
