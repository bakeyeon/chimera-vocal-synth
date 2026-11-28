//! A vowel said at a place on the vowel chart (`Segment::vowel_at`): a language's own vowel, placed
//! where its description puts it (Fe'fe''s ɐ, a grammar's chart), blended from the calibrated
//! vowels nearest that place.
use chimera::airway::frequency::{find_peaks, transfer_function};
use chimera::anatomy::human::{BODY_MALE, BodyMix, HumanArtic, NEUTRAL};
use chimera::math::pow;
use chimera::phonetics::Segment;
use chimera::phonetics::planner::{PlanOptions, plan_utterance, vowel_artic, vowel_at_artic};
use chimera::phonetics::vowel_data::VOWELS;
use chimera::voice::human_airway::HumanAirway;

fn f1_f2(a: &HumanArtic) -> (f64, f64) {
    let mut air = HumanAirway::new(96000.0, BODY_MALE);
    air.apply(a, 0.0);
    let freqs: Vec<f64> = (0..700).map(|i| 120.0 * pow(4600.0 / 120.0, i as f64 / 699.0)).collect();
    let el = air.net.linear_elements();
    let h = transfer_function(&el, air.pharynx.first_node(), &freqs, &[air.glottis_port]);
    let pk: Vec<f64> = find_peaks(&freqs, &h.mag, 150.0).iter().map(|p| p.freq).collect();
    (pk[0], pk[1])
}

fn at(ipa: &str) -> [f64; 3] {
    let v = VOWELS.iter().find(|v| v.ipa == ipa).unwrap();
    [v.height, v.back, if v.round { 1.0 } else { 0.0 }]
}

#[test]
fn a_reference_vowels_own_place_is_that_vowel() {
    for ipa in ["i", "e", "a", "u", "ø", "ɐ", "ʉ"] {
        assert_eq!(vowel_at_artic(at(ipa), BodyMix::MALE), vowel_artic(ipa, BodyMix::MALE), "{ipa}");
    }
}

#[test]
fn a_place_between_two_vowels_sounds_between_them() {
    // halfway down the front edge from i to e, and from e to ɛ: F1 rises between theirs
    for (lo, hi) in [("i", "e"), ("e", "ɛ")] {
        let (a, b) = (at(lo), at(hi));
        let mid = [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0, 0.0];
        let f1 = |p: [f64; 3]| f1_f2(&vowel_at_artic(p, BodyMix::MALE).unwrap().apply_to(&NEUTRAL)).0;
        let (fa, fm, fb) = (f1(a), f1(mid), f1(b));
        println!("{lo} {fa:.0} / between {fm:.0} / {hi} {fb:.0} Hz");
        assert!(fa < fm && fm < fb, "{lo} {fa} {fm} {hi} {fb}");
    }
}

#[test]
fn moving_a_vowel_forward_raises_f2() {
    // ɐ where the chart puts it, then moved halfway to the front edge (toward æ). Backward barely
    // moves F2: the references' open back unrounded vowels (ɑ 1333, ʌ 1200 Hz) are not far below ɐ's
    let [h, b, r] = at("ɐ");
    let f2 = |p: [f64; 3]| f1_f2(&vowel_at_artic(p, BodyMix::MALE).unwrap().apply_to(&NEUTRAL)).1;
    let (own, front) = (f2([h, b, r]), f2([h, b / 2.0, r]));
    println!("ɐ F2 {own:.0} Hz, moved forward {front:.0} Hz");
    assert!(front > own + 100.0, "{own} {front}");
}

#[test]
fn the_planner_says_the_placed_vowel() {
    // the planned vowel gesture carries the blended articulation, not the symbol's own
    let place = [0.8, 0.9, 0.0];
    let seg = |vowel_at| vec![Segment::new("b"), Segment { vowel_at, ..Segment::new("ɐ") }];
    let targets = |segs: Vec<Segment>| {
        let plan = plan_utterance(&segs, &PlanOptions { body: "male".into(), t0: 0.05, ..Default::default() });
        plan.gestures.iter().find(|g| g.label_str() == "ɐ").map(|g| g.targets.clone()).expect("the vowel's gesture")
    };
    assert_ne!(format!("{:?}", targets(seg(None))), format!("{:?}", targets(seg(Some(place)))));
    // a consonant ignores a place
    let c = vec![Segment { vowel_at: Some(place), ..Segment::new("b") }, Segment::new("a")];
    let plain = vec![Segment::new("b"), Segment::new("a")];
    let opts = PlanOptions { body: "male".into(), t0: 0.05, ..Default::default() };
    // (compared as text: unused targets are NaN, which never equals itself)
    assert_eq!(format!("{:?}", plan_utterance(&c, &opts)), format!("{:?}", plan_utterance(&plain, &opts)));
}
