//! IPA diacritics the voice now says: the vowel marks move a vowel on the chart (advanced,
//! retracted, centralized, mid-centralized, raised, lowered, ATR, RTR), ʷ ˠ ˤ add a secondary
//! articulation, the ring below devoices, the caret below voices.
use chimera::airway::frequency::{find_peaks, transfer_function};
use chimera::anatomy::human::{BODY_MALE, BodyMix, NEUTRAL};
use chimera::control::score::ControlKey;
use chimera::math::pow;
use chimera::phonetics::Secondary;
use chimera::phonetics::ipa::{skipped_ipa, tokenize_ipa};
use chimera::phonetics::planner::{PlanOptions, plan_utterance, vowel_artic, vowel_at_artic};
use chimera::voice::human_airway::HumanAirway;
use chimera::voice::human_voice::{HumanVoice, SourcePatch};

fn first(ipa: &str) -> chimera::phonetics::Segment {
    tokenize_ipa(ipa).into_iter().next().unwrap()
}

#[test]
fn vowel_marks_move_the_vowel_on_the_chart() {
    let at = |ipa: &str| first(ipa).vowel_at.expect(ipa);
    // e is [0.3 height, 0.05 back] in the references
    assert!(at("e\u{31D}")[0] < 0.3 && at("e\u{31E}")[0] > 0.3, "raised, lowered");
    assert!(at("u\u{31F}")[1] < 1.0 && at("i\u{320}")[1] > 0.0, "advanced, retracted");
    let c = at("ë");
    assert!(c[1] > 0.2 && c[1] < 0.5, "centralized: {c:?}");
    let m = at("i\u{33D}");
    assert!(m[0] > 0.2 && m[1] > 0.2, "mid-centralized: {m:?}");
    assert!(at("e\u{318}")[0] < 0.3 && at("e\u{319}")[0] > 0.3, "ATR, RTR");
    // rounding stays the vowel's own; the marks are read, nothing reported
    assert_eq!(at("ü")[2], 1.0);
    assert!(skipped_ipa("e\u{31D} u\u{31F} ë i\u{33D} e\u{318} o\u{319}").is_empty());
}

#[test]
fn a_centralized_u_is_fronter_than_u() {
    let f2 = |p: [f64; 3]| {
        let mut air = HumanAirway::new(96000.0, BODY_MALE);
        air.apply(&vowel_at_artic(p, BodyMix::MALE).unwrap().apply_to(&NEUTRAL), 0.0);
        let freqs: Vec<f64> = (0..700).map(|i| 120.0 * pow(4600.0 / 120.0, i as f64 / 699.0)).collect();
        let h = transfer_function(&air.net.linear_elements(), air.pharynx.first_node(), &freqs, &[air.glottis_port]);
        find_peaks(&freqs, &h.mag, 150.0)[1].freq
    };
    let u = f2([0.0, 1.0, 1.0]);
    let centralized = f2(first("ü").vowel_at.unwrap());
    println!("u F2 {u:.0} Hz, ü (centralized u) {centralized:.0} Hz");
    assert!(centralized > u + 150.0, "{u} {centralized}");
    assert!(vowel_artic("u", BodyMix::MALE).is_some());
}

#[test]
fn secondary_articulations_are_planned_on_the_coordinates_the_consonant_leaves_free() {
    assert_eq!(first("kʷa").secondary, Some(Secondary::Labialized));
    assert_eq!(first("tˠa").secondary, Some(Secondary::Velarized));
    assert_eq!(first("sˤa").secondary, Some(Secondary::Pharyngealized));
    let secondary = |ipa: &str| {
        let plan = plan_utterance(&tokenize_ipa(ipa), &PlanOptions { body: "male".into(), t0: 0.05, ..Default::default() });
        plan.gestures.iter().find(|g| g.label_str() == "secondary").map(|g| g.targets.clone())
    };
    let kw = secondary("kʷa").expect("kʷ's rounding");
    assert!(kw.get(chimera::anatomy::human::ArticKey::LipProt).is_some());
    // a bilabial keeps its own lip aperture: only protrusion and width are added
    let pw = secondary("pʷa").expect("pʷ's rounding");
    assert!(pw.get(chimera::anatomy::human::ArticKey::LipAp).is_none());
    assert!(secondary("ka").is_none());
    assert!(skipped_ipa("kʷa tˠa sˤa").is_empty());
}

#[test]
fn the_caret_below_voices_a_voiceless_consonant() {
    assert_eq!(first("s\u{32C}a").ipa, "z");
    assert_eq!(first("t\u{32C}a").ipa, "d");
    assert!(skipped_ipa("s\u{32C}a").is_empty());
}

/// Heard: a devoiced nasal has almost no voice where a plain one is fully voiced.
#[test]
fn the_ring_below_devoices() {
    assert_eq!(first("n\u{325}a").devoiced, Some(true));
    // on a voiceless consonant it says what it is already
    assert_eq!(first("s\u{325}a").devoiced, None);
    assert!(skipped_ipa("n\u{325}a s\u{325}a i\u{325}").is_empty());
    const FS: f64 = 48000.0;
    let voicing = |ipa: &str| {
        let mut v = HumanVoice::new(FS, BODY_MALE, 2);
        v.set_source(&SourcePatch::f0(112.0));
        let plan = plan_utterance(&tokenize_ipa(ipa), &PlanOptions { body: "male".into(), t0: 0.05, f0: Some(112.0), ..Default::default() });
        v.schedule(&plan.gestures);
        let mut out = vec![0.0f32; (FS * (plan.end + 0.3)).round() as usize];
        let mut voi = vec![];
        for c in out.chunks_mut(128) {
            v.render(c);
            voi.push(v.glottis.voicing);
        }
        let n = plan.segments.iter().find(|s| s.ipa == "n").unwrap();
        let (a, b) = ((n.t0 * FS / 128.0) as usize, (n.t1 * FS / 128.0) as usize);
        voi[a..b].iter().sum::<f64>() / (b - a) as f64
    };
    let (plain, devoiced) = (voicing("ˈana"), voicing("ˈan\u{325}a"));
    println!("n voicing {plain:.2}, n̥ {devoiced:.2}");
    assert!(plain > 0.9 && devoiced < 0.5, "{plain} {devoiced}");
    let _ = ControlKey::ABDUCTION;
}
