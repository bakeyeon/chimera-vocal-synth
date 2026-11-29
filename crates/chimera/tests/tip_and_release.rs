//! The tongue-tip marks (dental t̪, apical t̺, laminal t̻) move a coronal's contact; the release
//! marks say how a stop lets go: unreleased p̚ (the glottis shut behind a silent opening), nasal tⁿ
//! (through the nose), lateral tˡ (at the tongue's sides). ᵐ ⁿ ᵑ before a consonant are a
//! prenasalized stop's nasal (ⁿd).
use chimera::anatomy::human::{ArticKey, BODY_MALE, BodyMix};
use chimera::phonetics::inventory::phoneme;
use chimera::phonetics::ipa::{skipped_ipa, tokenize_ipa};
use chimera::phonetics::planner::{PlanOptions, plan_utterance, with_tip};
use chimera::phonetics::{Release, Segment, Tip};
use chimera::voice::human_voice::{HumanVoice, SourcePatch};

const FS: f64 = 48000.0;

fn first(ipa: &str) -> Segment {
    tokenize_ipa(ipa).into_iter().next().unwrap()
}

#[test]
fn the_tip_marks_are_read_on_coronals_only() {
    assert_eq!(first("t\u{32A}a").tip, Some(Tip::Dental));
    assert_eq!(first("n\u{33A}a").tip, Some(Tip::Apical));
    assert_eq!(first("s\u{33B}a").tip, Some(Tip::Laminal));
    assert!(skipped_ipa("t\u{32A}a d\u{32A}a n\u{32A}a l\u{32A}a s\u{33A}a t\u{33B}a").is_empty());
    // a labial or a velar has no tongue tip to place: the mark is reported
    assert_eq!(skipped_ipa("p\u{32A}a").ignored_marks, vec!["p\u{32A}".to_string()]);
    assert_eq!(first("k\u{33A}a").tip, None);
}

#[test]
fn a_dental_contact_is_further_forward_and_lower_than_an_alveolar_one() {
    let t = phoneme("t", BodyMix::MALE).unwrap();
    let dental = with_tip(t, Tip::Dental);
    let (x, y) = (t.targets.get(ArticKey::TtX).unwrap(), t.targets.get(ArticKey::TtY).unwrap());
    assert!(dental.targets.get(ArticKey::TtX).unwrap() > x && dental.targets.get(ArticKey::TtY).unwrap() < y);
    assert_eq!(dental.place, "dental");
    assert!(with_tip(t, Tip::Apical).targets.get(ArticKey::TtCurl).unwrap() > 0.3);
    assert_eq!(with_tip(t, Tip::Laminal).targets.get(ArticKey::TtCurl), Some(0.0));
    // a bilabial stays as it is
    let p = phoneme("p", BodyMix::MALE).unwrap();
    assert_eq!(with_tip(p, Tip::Dental).targets, p.targets);
    // the planned closure is the dental one
    let plan = plan_utterance(&tokenize_ipa("ˈat\u{32A}a"), &PlanOptions { body: "male".into(), t0: 0.05, ..Default::default() });
    let closure = plan.gestures.iter().find(|g| g.label_str() == "t" && g.targets.get(ArticKey::TtX).is_some()).expect("t's closure");
    assert!(closure.targets.get(ArticKey::TtX).unwrap() > x);
}

#[test]
fn the_release_marks_are_read_on_oral_stops() {
    assert_eq!(first("p\u{31A}").release, Some(Release::Unreleased));
    assert_eq!(first("tⁿa").release, Some(Release::Nasal));
    assert_eq!(first("tˡa").release, Some(Release::Lateral));
    assert!(skipped_ipa("ap\u{31A} ak\u{31A}ta atⁿa atˡa adⁿa").is_empty());
    // not on a nasal, a fricative or a click; ˡ not on a labial
    assert!(!skipped_ipa("an\u{31A}").ignored_marks.is_empty());
    assert!(!skipped_ipa("as\u{31A}").ignored_marks.is_empty());
    assert!(!skipped_ipa("pˡa").ignored_marks.is_empty());
}

#[test]
fn small_nasals_before_a_stop_are_its_prenasalization() {
    let segs: Vec<String> = tokenize_ipa("aⁿda ᵐba ᵑga").into_iter().map(|s| s.ipa).collect();
    assert_eq!(segs, ["a", "n", "d", "a", "m", "b", "a", "ŋ", "g", "a"]);
    let n = &tokenize_ipa("aⁿda")[1];
    assert!(n.dur.unwrap() < 0.06, "short: {:?}", n.dur);
    assert!(skipped_ipa("aⁿda ᵐba ᵑga").is_empty());
}

/// A stop rendered: its burst (the loudest sample from just before its span's end to 120 ms after)
/// and how long the velum is open around its release.
fn rendered(ipa: &str, c: &str) -> (f32, f64) {
    let mut v = HumanVoice::new(FS, BODY_MALE, 2);
    v.set_source(&SourcePatch::f0(112.0));
    let plan = plan_utterance(&tokenize_ipa(ipa), &PlanOptions { body: "male".into(), t0: 0.05, f0: Some(112.0), ..Default::default() });
    v.schedule(&plan.gestures);
    let mut out = vec![0.0f32; (FS * (plan.end + 0.3)).round() as usize];
    let mut velum = vec![];
    for ch in out.chunks_mut(128) {
        v.render(ch);
        velum.push(v.artic.x.get(ArticKey::Velum));
    }
    assert!(out.iter().all(|x| x.is_finite()), "{ipa}: not finite");
    let k = plan.segments.iter().position(|s| s.ipa == c).expect(c);
    let s = &plan.segments[k];
    let rel = (s.t1 * FS) as usize;
    // up to 120 ms after, or 10 ms before a consonant after it lets go (its own burst)
    let until = plan.segments.get(k + 1).filter(|n| n.kind != "vowel").map_or(rel + 5760, |n| ((n.t1 - 0.01) * FS) as usize);
    let peak = out[rel - 240..until.min(rel + 5760).min(out.len())].iter().fold(0f32, |m, x| m.max(x.abs()));
    let (a, b) = ((s.t1 * FS / 128.0) as usize, ((s.t1 + 0.04) * FS / 128.0) as usize);
    (peak, velum[a..b].iter().sum::<f64>() / (b - a) as f64)
}

/// Heard: a final stop's burst, gone when it is unreleased. (Before another stop, as in akta, the
/// next closure already covers the first's release, marked or not.)
#[test]
fn an_unreleased_stop_has_no_burst() {
    for (plain, unreleased, c) in [("ˈap", "ˈap\u{31A}", "p"), ("ˈat", "ˈat\u{31A}", "t"), ("ˈak", "ˈak\u{31A}", "k")] {
        let (burst, _) = rendered(plain, c);
        let (silent, _) = rendered(unreleased, c);
        println!("{plain}: burst {burst:.3}; {unreleased}: {silent:.3}");
        assert!(silent < 0.5 * burst, "{unreleased}: {silent} vs {burst}");
    }
}

#[test]
fn a_nasal_release_opens_the_velum_and_a_lateral_one_the_sides() {
    let (_, shut) = rendered("ˈata", "t");
    let (_, open) = rendered("ˈatⁿa", "t");
    println!("velum at t's release: {shut:.3}, tⁿ {open:.3}");
    assert!(open > shut + 0.2, "{open} vs {shut}");
    let plan = plan_utterance(&tokenize_ipa("ˈatˡa"), &PlanOptions { body: "male".into(), t0: 0.05, ..Default::default() });
    let t = plan.segments.iter().find(|s| s.ipa == "t").unwrap();
    let lateral = plan.gestures.iter().find(|g| g.label_str() == "lateral release").expect("the sides drop");
    assert!(lateral.t0 <= t.t1 && lateral.end() > t.t1);
}

/// The lateral click ǁ lets go at the sides, its tip still on the ridge: the pocket pops out at
/// the release (it was sealed like ǃ and, its tongue body fronted as an alveolar's, popped faintly
/// 40 ms late as the back seal let go).
#[test]
fn the_lateral_click_pops_out_at_the_sides() {
    let plan = plan_utterance(&tokenize_ipa("ˈaǁa"), &PlanOptions { body: "male".into(), t0: 0.05, ..Default::default() });
    let c = plan.segments.iter().find(|s| s.ipa == "ǁ").unwrap();
    let lateral = plan.gestures.iter().find(|g| g.label_str() == "lateral release").expect("the sides drop");
    assert!((lateral.t0 - c.t1).abs() < 0.005);
    // no tongue-body fronting under a click: its body is the back of the pocket
    assert!(!plan.gestures.iter().any(|g| g.label_str() == "ǁ" && g.targets.get(ArticKey::TbX) == Some(3.2)));
    let mut v = HumanVoice::new(FS, BODY_MALE, 2);
    v.set_source(&SourcePatch::f0(112.0));
    let plan = plan_utterance(&tokenize_ipa("ˈaǁa"), &PlanOptions { body: "male".into(), t0: 0.05, f0: Some(112.0), ..Default::default() });
    v.schedule(&plan.gestures);
    let mut out = vec![0.0f32; (FS * (plan.end + 0.3)).round() as usize];
    let mut tip = vec![];
    for ch in out.chunks_mut(48) {
        v.render(ch);
        tip.push(v.artic.x.get(ArticKey::TtY));
    }
    let rel = (c.t1 * FS) as usize;
    let (k, peak) = out[rel - 240..rel + 2400].iter().enumerate().fold((0, 0f32), |m, (k, x)| if x.abs() > m.1 { (k, x.abs()) } else { m });
    let at = rel - 240 + k;
    let ms = (at as f64 - rel as f64) / FS * 1000.0;
    println!("ǁ pop {peak:.3} at {ms:+.1} ms, tip y {:.2}", tip[at / 48]);
    assert!(peak > 0.2 && ms.abs() < 5.0, "{peak} at {ms} ms");
    // the tip still up at the ridge (ALV_STOP's y is 9.68; a vowel's tip is below 9)
    assert!(tip[at / 48] > 9.3);
}

