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

// ---- contours, tone letters, Chao digits, downstep

fn levels(ipa: &str) -> Vec<(String, Option<u8>, Option<Vec<u8>>, Option<i8>)> {
    tokenize_ipa(ipa).into_iter().filter(|s| s.tone.is_some() || s.register.is_some()).map(|s| (s.ipa, s.tone, s.contour, s.register)).collect()
}

#[test]
fn tone_letters_and_chao_digits_go_to_the_vowel_before_them() {
    // Wiktionary writes Mandarin's falling tone after the syllable, coda and all: ɕiɛ˥˩, tʂʊŋ˥
    assert_eq!(levels("ɕiɛ˥˩"), [("ɛ".into(), Some(5), Some(vec![5, 1]), None)]);
    assert_eq!(levels("tʂʊŋ˥"), [("ʊ".into(), Some(5), None, None)]);
    // a dipping tone, three letters; the same in digits; a level tone written twice is one level
    assert_eq!(levels("ma˨˩˦")[0].2, Some(vec![2, 1, 4]));
    assert_eq!(levels("ma²¹⁴")[0].2, Some(vec![2, 1, 4]));
    assert_eq!(levels("ma⁵⁵"), [("a".into(), Some(5), None, None)]);
}

#[test]
fn contour_diacritics_are_the_ipa_charts() {
    assert_eq!(levels("mǎ")[0].2, Some(vec![1, 5]));
    assert_eq!(levels("mâ")[0].2, Some(vec![5, 1]));
    assert_eq!(levels("ma\u{1DC4}")[0].2, Some(vec![4, 5]));
    assert_eq!(levels("ma\u{1DC8}")[0].2, Some(vec![3, 4, 3]));
    assert!(skipped_ipa("mǎ mâ ma\u{1DC4} ma\u{1DC5} ma\u{1DC8} ma˧˥ ma³⁵").is_empty());
}

#[test]
fn downsteps_add_up_on_the_vowels_after_them() {
    assert_eq!(levels("bá ꜜbá ꜜꜜbá ꜛbá").iter().map(|l| l.3).collect::<Vec<_>>(), [None, Some(-1), Some(-2), Some(1)]);
    // in the plan: each downstepped high lower than the one before, all still above the voice's pitch
    let p = pitch_targets(&plan(&tokenize_ipa("bá ꜜbá ꜜbá"), 120.0));
    assert_eq!(p.len(), 3, "{p:?}");
    assert!(p[0] > p[1] && p[1] > p[2], "{p:?}");
    // a downstepped high is still above a low said at the same point
    let low = pitch_targets(&plan(&tokenize_ipa("bá ꜜbá bà"), 120.0));
    assert!(low[1] > low[2], "{low:?}");
}

#[test]
fn a_contour_is_planned_as_pitch_targets_through_the_vowel() {
    let rising = pitch_targets(&plan(&tokenize_ipa("ma˧˥"), 120.0));
    let falling = pitch_targets(&plan(&tokenize_ipa("ma˥˩"), 120.0));
    let dipping = pitch_targets(&plan(&tokenize_ipa("ma˨˩˦"), 120.0));
    assert_eq!((rising.len(), falling.len(), dipping.len()), (2, 2, 3));
    assert!(rising[1] > rising[0] && falling[1] < falling[0], "{rising:?} {falling:?}");
    assert!(dipping[1] < dipping[0] && dipping[2] > dipping[0], "{dipping:?}");
    // a diphthong spreads it over its parts: taɪ˧˥ rises from a to ɪ
    let d = pitch_targets(&plan(&tokenize_ipa("taɪ˧˥"), 120.0));
    assert!(d.len() == 2 && d[1] > d[0], "{d:?}");
}

/// Contours, heard: a rising tone's pitch ends higher than it starts, a falling one's lower.
#[test]
fn the_voice_says_contours() {
    const FS: f64 = 48000.0;
    let f0_at = |ipa: &str, body: HumanBody, name: &str, f0: f64| -> (f64, f64) {
        let mut v = HumanVoice::new(FS, body, 2);
        v.set_source(&SourcePatch::f0(f0));
        let plan = plan_utterance(&tokenize_ipa(ipa), &PlanOptions { body: name.into(), t0: 0.05, f0: Some(f0), ..Default::default() });
        v.schedule(&plan.gestures);
        let mut out = vec![0.0f32; (FS * (plan.end + 0.3)).round() as usize];
        for c in out.chunks_mut(128) {
            v.render(c);
        }
        let a = plan.segments.iter().find(|s| s.ipa == "a").expect("the vowel");
        let at = |u: f64| {
            let i = ((a.t0 + u * (a.t1 - a.t0)) * FS) as usize;
            // 25 ms and a looser threshold: inside a gliding pitch a longer window is aperiodic
            // enough (0.26 in the male fall) for YIN's default 0.15 to call it unvoiced
            let frame: Vec<f64> = out[i - 600..i + 600].iter().map(|x| *x as f64).collect();
            yin_pitch(&frame, FS, YinOpts { min_f0: Some(60.0), max_f0: Some(500.0), threshold: Some(0.4) }).f0
        };
        (at(0.2), at(0.85))
    };
    for (body, name, f0) in [(BODY_MALE, "male", 112.0), (BODY_FEMALE, "female", 205.0)] {
        let (r0, r1) = f0_at("ma˧˥", body, name, f0);
        let (f0s, f1) = f0_at("ma˥˩", body, name, f0);
        println!("{name}: ma˧˥ {r0:.0} -> {r1:.0} Hz, ma˥˩ {f0s:.0} -> {f1:.0} Hz");
        assert!([r0, r1, f0s, f1].iter().all(|f| *f > 0.0), "{name}: unvoiced: {r0} {r1} {f0s} {f1}");
        assert!(r1 > r0 * 1.05 && f1 < f0s / 1.05, "{name}: rising {r0} {r1}, falling {f0s} {f1}");
    }
}
