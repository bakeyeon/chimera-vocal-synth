//! An explicit length in IPA, `s{120}`: the sound lasts that many milliseconds at rate 1. Asked for
//! to compare sounds that differ only in length (English word-final s, said longer or shorter by
//! what it is: part of the stem, a plural, a clitic).
use chimera::phonetics::ipa::{skipped_ipa, tokenize_ipa};
use chimera::phonetics::planner::{PlanOptions, plan_utterance};

fn span_ms(ipa: &str, which: &str) -> f64 {
    let plan = plan_utterance(&tokenize_ipa(ipa), &PlanOptions { body: "male".into(), t0: 0.05, ..Default::default() });
    let s = plan.segments.iter().rev().find(|s| s.ipa == which).expect("the segment");
    1000.0 * (s.t1 - s.t0)
}

#[test]
fn braces_set_the_length() {
    let segs = tokenize_ipa("bʌs{140}");
    assert_eq!(segs.last().unwrap().dur, Some(0.14));
    assert_eq!(tokenize_ipa("bʌs").last().unwrap().dur, None);
    // on a vowel, with stress and tone marks around it
    let v = &tokenize_ipa("ˈná{250}")[1];
    assert_eq!((v.dur, v.tone), (Some(0.25), Some(4)));
    assert!(skipped_ipa("bʌs{140} ˈná{250}").is_empty());
}

#[test]
fn the_plan_gives_the_sound_that_long() {
    for ms in [60.0, 90.0, 140.0] {
        let got = span_ms(&format!("bʌs{{{ms}}}"), "s");
        assert!((got - ms).abs() < 0.5, "asked {ms} ms, planned {got:.1}");
    }
    // the same word without braces keeps the duration rules' length
    let free = span_ms("bʌs", "s");
    assert!(free > 0.0 && (free - 140.0).abs() > 1.0, "{free}");
}

#[test]
fn bad_braces_are_reported_and_skipped() {
    assert_eq!(skipped_ipa("s{long}a").unknown, ["{long}".to_string()]);
    assert_eq!(skipped_ipa("{120}a").unknown, ["{120}".to_string()]);
    assert_eq!(skipped_ipa("s{1}a").unknown, ["{1}".to_string()]);
    // the sound is still said, at its own length
    assert_eq!(tokenize_ipa("s{long}a").iter().map(|s| (s.ipa.as_str(), s.dur)).collect::<Vec<_>>(), [("s", None), ("a", None)]);
}
