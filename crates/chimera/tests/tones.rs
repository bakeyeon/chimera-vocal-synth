//! Level tones written in IPA (combining double acute, acute, macron, grave, double grave) set the
//! pitch of the vowel they sit on. The case that prompted them: a Fe'fe' (Bamileke) sentence from a
//! grammar, `sø̀wèn kàʔ lɛ sø̀nù mbí sø̀wèn` "nobody said anything to anybody", and the minimal pairs
//! nú "snake" / nù "problem". Before, `è` (one code point after NFC) was an unknown symbol and the
//! vowel was dropped, and `ø̀`'s grave was an ignored mark: the words lost vowels and every tone.
use chimera::analysis::pitch::{YinOpts, yin_pitch};
use chimera::anatomy::human::{BODY_FEMALE, BODY_MALE, HumanBody};
use chimera::control::score::ControlKey;
use chimera::phonetics::ipa::{skipped_ipa, tokenize_ipa};
use chimera::phonetics::planner::{PlanOptions, TONE_STEP_SEMITONES, plan_utterance, tone_ratio};
use chimera::phonetics::{Intonation, Plan, Segment};
use chimera::voice::human_voice::{HumanVoice, SourcePatch};

fn tones(ipa: &str) -> Vec<(String, Option<u8>)> {
    tokenize_ipa(ipa).into_iter().map(|s| (s.ipa, s.tone)).collect()
}

fn st(ratio: f64) -> f64 {
    12.0 * ratio.log2()
}

#[test]
fn tone_marks_are_read_on_vowels() {
    // the five, on u, in order
    let us: Vec<Option<u8>> = ["nű", "nú", "nū", "nù", "nȕ"].iter().map(|w| tokenize_ipa(w)[1].tone).collect();
    assert_eq!(us, [Some(5), Some(4), Some(3), Some(2), Some(1)]);
    // no mark, no tone
    assert_eq!(tokenize_ipa("nu")[1].tone, None);
}

#[test]
fn a_precomposed_letter_is_its_vowel_and_tone() {
    // NFC makes è one code point (U+00E8); typed either way it is e with a low tone
    assert_eq!(tones("w\u{e8}n"), tones("we\u{300}n"));
    assert_eq!(tones("wèn"), [("w".into(), None), ("e".into(), Some(2)), ("n".into(), None)]);
    // letters that never compose: ø ɛ ɔ ə
    assert_eq!(tokenize_ipa("sø̀")[1].tone, Some(2));
    assert_eq!(tokenize_ipa("lɛ́")[1].tone, Some(4));
    // after a length mark, and with a nasal tilde
    assert_eq!(tokenize_ipa("aː\u{301}")[0].tone, Some(4));
    let nasal = &tokenize_ipa("a\u{303}\u{300}")[0];
    assert_eq!((nasal.nasalized, nasal.tone), (Some(true), Some(2)));
}

#[test]
fn the_fefe_sentence_is_said_whole() {
    let r = skipped_ipa("sø̀wèn kàʔ lɛ sø̀nù mbí sø̀wèn");
    assert!(r.is_empty(), "{r:?}");
    let vowels: Vec<(String, Option<u8>)> = tones("sø̀wèn kàʔ lɛ sø̀nù mbí sø̀wèn").into_iter().filter(|(ipa, _)| !"swnkʔlmb".contains(ipa.as_str())).collect();
    let want = [("ø", 2), ("e", 2), ("a", 2), ("ɛ", 0), ("ø", 2), ("u", 2), ("i", 4), ("ø", 2), ("e", 2)];
    assert_eq!(vowels, want.iter().map(|(v, l)| (v.to_string(), (*l > 0).then_some(*l as u8))).collect::<Vec<_>>());
}

#[test]
fn a_tone_on_a_consonant_is_reported() {
    // a syllabic nasal's tone (ǹ, ḿ) has no vowel to carry it yet: the nasal is said, the mark reported
    let r = skipped_ipa("ǹdá");
    assert_eq!(r.ignored_marks, ["n\u{300}".to_string()]);
    assert!(r.unknown.is_empty() && r.no_sound.is_empty(), "{r:?}");
    assert_eq!(tokenize_ipa("ǹdá")[0].tone, None);
}

#[test]
fn central_rounded_u_has_a_sound() {
    assert!(skipped_ipa("ʉ").is_empty(), "{:?}", skipped_ipa("ʉ"));
    assert!(skipped_ipa("bʉ́").is_empty());
}

fn pitch_targets(plan: &Plan) -> Vec<f64> {
    plan.gestures.iter().filter(|g| g.label_str() == "pitch").filter_map(|g| g.targets.get(ControlKey::F0)).collect()
}

fn plan(segs: &[Segment], f0: f64) -> Plan {
    plan_utterance(segs, &PlanOptions { body: "male".into(), t0: 0.05, f0: Some(f0), intonation: Some(Intonation::Statement), ..Default::default() })
}

#[test]
fn high_and_low_are_planned_two_steps_apart() {
    let (h, l) = (pitch_targets(&plan(&tokenize_ipa("nú"), 120.0)), pitch_targets(&plan(&tokenize_ipa("nù"), 120.0)));
    assert_eq!((h.len(), l.len()), (1, 1), "{h:?} {l:?}");
    assert!((st(h[0] / l[0]) - 2.0 * TONE_STEP_SEMITONES).abs() < 1e-9, "{} st", st(h[0] / l[0]));
    // a one-vowel statement's tone is not pulled down by the final fall: high stays above the voice
    assert!(h[0] > 120.0 && l[0] < 120.0, "{h:?} {l:?}");
    assert!((tone_ratio(3) - 1.0).abs() < 1e-12);
}

#[test]
fn a_sentence_keeps_each_tone_under_declination() {
    // nú nù nú nù: every high above both lows beside it, though the line declines
    let p = pitch_targets(&plan(&tokenize_ipa("nú nù nú nù"), 120.0));
    assert_eq!(p.len(), 4, "{p:?}");
    assert!(p[0] > p[1] && p[2] > p[1] && p[2] > p[3], "{p:?}");
    assert!(p[2] < p[0] && p[3] < p[1], "declination: {p:?}");
}

/// The tones, heard: rendered through the voice, the vowel's measured f0 is where the plan put it.
#[test]
fn the_voice_says_the_tones() {
    const FS: f64 = 48000.0;
    let voices: [(HumanBody, &str, f64); 2] = [(BODY_MALE, "male", 112.0), (BODY_FEMALE, "female", 205.0)];
    let measure = |ipa: &str, body: HumanBody, name: &str, f0: f64| -> f64 {
        let mut v = HumanVoice::new(FS, body, 2);
        v.set_source(&SourcePatch::f0(f0));
        let plan = plan_utterance(&tokenize_ipa(ipa), &PlanOptions { body: name.into(), t0: 0.05, f0: Some(f0), intonation: Some(Intonation::Statement), ..Default::default() });
        v.schedule(&plan.gestures);
        let mut out = vec![0.0f32; (FS * (plan.end + 0.3)).round() as usize];
        for c in out.chunks_mut(128) {
            v.render(c);
        }
        let u = plan.segments.iter().find(|s| s.ipa == "u").expect("the vowel");
        // the vowel's second half, where the pitch has arrived
        let (a, b) = (((u.t0 + 0.5 * (u.t1 - u.t0)) * FS) as usize, (u.t1 * FS) as usize);
        let frames: Vec<f64> = (a..b.saturating_sub(2400)).step_by(480).map(|i| out[i..i + 2400].iter().map(|x| *x as f64).collect::<Vec<_>>()).map(|f| yin_pitch(&f, FS, YinOpts { min_f0: Some(60.0), max_f0: Some(500.0), ..Default::default() }).f0).filter(|f| *f > 0.0).collect();
        assert!(!frames.is_empty(), "{ipa} {name}: no voiced frame");
        frames.iter().sum::<f64>() / frames.len() as f64
    };
    for (body, name, f0) in voices {
        let (h, l) = (measure("nú", body, name, f0), measure("nù", body, name, f0));
        let apart = st(h / l);
        println!("{name}: nú {h:.1} Hz, nù {l:.1} Hz, {apart:.2} st apart (planned {:.2})", 2.0 * TONE_STEP_SEMITONES);
        assert!((apart - 2.0 * TONE_STEP_SEMITONES).abs() < 1.0, "{name}: {apart:.2} st");
    }
}
