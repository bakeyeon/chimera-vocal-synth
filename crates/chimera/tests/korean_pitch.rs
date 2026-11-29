//! Seoul Korean's accentual-phrase start in speech: a word's first syllable low after a lax stop
//! (불), high after an aspirated or tense one (풀, 뿔), and its second syllable high. With the VOT,
//! the pitch is what tells 불 from 풀 (Speak's Compare names it).
use chimera::analysis::pitch::{YinOpts, yin_pitch};
use chimera::anatomy::human::{BODY_FEMALE, BODY_MALE, HumanBody};
use chimera::phonetics::korean::word_syllables;
use chimera::phonetics::planner::{PlanOptions, plan_utterance};
use chimera::phonetics::{Intonation, Segment};
use chimera::voice::human_voice::{HumanVoice, SourcePatch};

fn tones(word: &str) -> Vec<Option<u8>> {
    word_syllables(word).iter().map(|s| s.nucleus.tone).collect()
}

/// a word as Speak says it: each syllable's onset, vowel and coda in order
fn spoken(word: &str) -> Vec<Segment> {
    word_syllables(word).into_iter().flat_map(|s| s.onset.into_iter().chain([s.nucleus]).chain(s.coda)).collect()
}

#[test]
fn the_first_syllable_is_low_after_a_lax_stop_high_after_the_others() {
    assert_eq!(tones("불"), [Some(2)]);
    assert_eq!(tones("풀"), [Some(4)]);
    assert_eq!(tones("뿔"), [Some(4)]);
    // ㅅ ㅎ start high, sonorants and no consonant low
    assert_eq!(tones("사"), [Some(4)]);
    assert_eq!(tones("하"), [Some(4)]);
    assert_eq!(tones("나"), [Some(2)]);
    assert_eq!(tones("아"), [Some(2)]);
}

#[test]
fn the_second_syllable_is_high_and_the_rest_free() {
    assert_eq!(tones("바다"), [Some(2), Some(4)]);
    assert_eq!(tones("사과"), [Some(4), Some(4)]);
    assert_eq!(tones("바나나"), [Some(2), Some(4), None]);
}

/// Heard: the vowel after ㅍ or ㅃ is higher than after ㅂ, by about the planned three semitones.
#[test]
fn the_voice_starts_puul_higher_than_bul() {
    const FS: f64 = 48000.0;
    let f0_of = |word: &str, body: HumanBody, name: &str, f0: f64| -> f64 {
        let mut v = HumanVoice::new(FS, body, 2);
        v.set_source(&SourcePatch::f0(f0));
        let plan = plan_utterance(&spoken(word), &PlanOptions { body: name.into(), t0: 0.05, f0: Some(f0), intonation: Some(Intonation::Flat), ..Default::default() });
        v.schedule(&plan.gestures);
        let mut out = vec![0.0f32; (FS * (plan.end + 0.3)).round() as usize];
        for c in out.chunks_mut(128) {
            v.render(c);
        }
        let u = plan.segments.iter().find(|s| s.ipa == "u").expect("the vowel");
        let i = ((u.t0 + 0.6 * (u.t1 - u.t0)) * FS) as usize;
        let frame: Vec<f64> = out[i - 600..i + 600].iter().map(|x| *x as f64).collect();
        yin_pitch(&frame, FS, YinOpts { min_f0: Some(60.0), max_f0: Some(500.0), threshold: Some(0.4) }).f0
    };
    for (body, name, f0) in [(BODY_MALE, "male", 112.0), (BODY_FEMALE, "female", 205.0)] {
        let (bul, pul, ppul) = (f0_of("불", body, name, f0), f0_of("풀", body, name, f0), f0_of("뿔", body, name, f0));
        let st = |a: f64, b: f64| 12.0 * (b / a).log2();
        println!("{name}: 불 {bul:.0} Hz, 풀 {pul:.0} Hz, 뿔 {ppul:.0} Hz ({:.1} st above 불)", st(bul, pul));
        assert!(bul > 0.0 && pul > 0.0 && ppul > 0.0, "{name}: unvoiced");
        assert!(st(bul, pul) > 2.0 && st(bul, ppul) > 2.0, "{name}: {bul} {pul} {ppul}");
    }
}

/// The owner's report: 타쿠타쿠 came out whispered. Each aspirated stop's 90 ms kept the folds apart
/// through the next short vowel (80-90 ms), so no vowel but the last had any voice (mean voicing
/// 0.00). A front end's aspiration now takes at most 55 % of the vowel after it.
#[test]
fn a_quick_run_of_aspirated_syllables_keeps_its_voice() {
    const FS: f64 = 48000.0;
    let mut v = HumanVoice::new(FS, BODY_MALE, 2);
    v.set_source(&SourcePatch::f0(112.0));
    let plan = plan_utterance(&spoken("타쿠타쿠"), &PlanOptions { body: "male".into(), t0: 0.05, f0: Some(112.0), ..Default::default() });
    v.schedule(&plan.gestures);
    let mut out = vec![0.0f32; (FS * (plan.end + 0.3)).round() as usize];
    let mut voicing = vec![];
    for c in out.chunks_mut(128) {
        v.render(c);
        voicing.push(v.glottis.voicing);
    }
    let vowels: Vec<f64> = plan
        .segments
        .iter()
        .filter(|s| s.ipa == "a" || s.ipa == "u")
        .map(|s| {
            let (a, b) = ((s.t0 * FS / 128.0) as usize, (s.t1 * FS / 128.0) as usize);
            voicing[a..b].iter().sum::<f64>() / (b - a) as f64
        })
        .collect();
    println!("타쿠타쿠 mean voicing per vowel: {vowels:.2?}");
    assert_eq!(vowels.len(), 4);
    assert!(vowels.iter().all(|m| *m > 0.3), "{vowels:?}");
}
