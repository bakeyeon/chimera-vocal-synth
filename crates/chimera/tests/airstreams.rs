//! Consonants not made with the lungs' air, as the beatbox already makes them: ejectives (ʼ: the
//! glottis sealed, the larynx a piston), implosives (ɓ ɗ ʄ ɠ ʛ: the larynx drops through a voiced
//! closure) and clicks (ʘ ǀ ǃ ǂ ǁ: a pocket sealed front and back, hollowed, popping inward).
use chimera::anatomy::human::BODY_MALE;
use chimera::phonetics::ipa::{skipped_ipa, tokenize_ipa};
use chimera::phonetics::planner::{PlanOptions, plan_utterance};
use chimera::voice::human_voice::{HumanVoice, SourcePatch};

const FS: f64 = 48000.0;

/// A consonant between vowels, heard: voicing through its closure, the burst's peak just after its
/// release, and the noise 15-50 ms after (aspiration).
fn heard(ipa: &str, c: &str) -> (f64, f32, f64) {
    let mut v = HumanVoice::new(FS, BODY_MALE, 2);
    v.set_source(&SourcePatch::f0(112.0));
    let plan = plan_utterance(&tokenize_ipa(ipa), &PlanOptions { body: "male".into(), t0: 0.05, f0: Some(112.0), ..Default::default() });
    v.schedule(&plan.gestures);
    let mut out = vec![0.0f32; (FS * (plan.end + 0.3)).round() as usize];
    let mut voi = vec![];
    for ch in out.chunks_mut(128) {
        v.render(ch);
        voi.push(v.glottis.voicing);
    }
    assert!(out.iter().all(|x| x.is_finite()), "{ipa}: not finite");
    let s = plan.segments.iter().find(|s| s.ipa == c).expect(c);
    let rel = (s.t1 * FS) as usize;
    let peak = out[rel - 240..rel + 960].iter().fold(0f32, |m, x| m.max(x.abs()));
    let after = (out[rel + 720..rel + 2400].iter().map(|x| (*x as f64).powi(2)).sum::<f64>() / 1680.0).sqrt();
    let (a, b) = ((s.t0 * FS / 128.0) as usize, (s.t1 * FS / 128.0) as usize);
    (voi[a..b].iter().sum::<f64>() / (b - a) as f64, peak, after)
}

#[test]
fn every_symbol_is_read() {
    assert!(skipped_ipa("pʼa tʼa kʼa tsʼa sʼa ɓa ɗa ʄa ɠa ʛa ʘa ǀa ǃa ǂa ǁa").is_empty());
    assert_eq!(tokenize_ipa("kʼa")[0].ejective, Some(true));
    // ʼ on a voiced or a sonorant consonant is reported, not read
    assert!(!skipped_ipa("bʼa").ignored_marks.is_empty());
}

#[test]
fn an_ejective_bursts_harder_and_breathes_less_than_its_plain_stop() {
    let (_, k_peak, k_after) = heard("ˈaka", "k");
    let (voicing, e_peak, e_after) = heard("ˈakʼa", "k");
    println!("k peak {k_peak:.3} after {k_after:.3}; kʼ peak {e_peak:.3} after {e_after:.3}, closure voicing {voicing:.2}");
    assert!(e_peak > k_peak, "the compressed burst: {e_peak} vs {k_peak}");
    assert!(e_after < 0.7 * k_after, "no breath after it: {e_after} vs {k_after}");
    assert!(voicing < 0.1);
}

#[test]
fn an_implosive_keeps_its_voice_through_the_closure() {
    let (b, _, _) = heard("ˈaba", "b");
    let (implosive, _, _) = heard("ˈaɓa", "ɓ");
    println!("closure voicing: b {b:.2}, ɓ {implosive:.2}");
    assert!(implosive > b + 0.1, "{implosive} vs {b}");
}

#[test]
fn clicks_pop() {
    let (_, t_peak, _) = heard("ˈata", "t");
    for c in ["ǃ", "ǀ", "ǂ", "ǁ"] {
        let (voicing, peak, _) = heard(&format!("ˈa{c}a"), c);
        println!("{c} peak {peak:.3} (t {t_peak:.3}), closure voicing {voicing:.2}");
        assert!(peak > t_peak, "{c}: {peak} vs {t_peak}");
        assert!(voicing < 0.1);
    }
    // the bilabial click pops too, more quietly
    let (_, peak, _) = heard("ˈaʘa", "ʘ");
    assert!(peak > 0.03, "ʘ: {peak}");
}

/// pʼ: the whole mouth was behind the lips, with the vowel's open jaw, and the piston's squeeze
/// burst at a fifth of p's (0.022 vs 0.121). The jaw raised under the closure and the lips snapped
/// open, as the beatbox's kick does, give it 0.091; tʼ and kʼ, with little air behind them, are as
/// they were.
#[test]
fn a_labial_ejective_bursts_too() {
    let (_, p_peak, p_after) = heard("ˈapa", "p");
    let (voicing, e_peak, e_after) = heard("ˈapʼa", "p");
    println!("p peak {p_peak:.3} after {p_after:.3}; pʼ peak {e_peak:.3} after {e_after:.3}");
    assert!(e_peak > 0.6 * p_peak, "{e_peak} vs {p_peak}");
    assert!(e_after < 0.5 * p_after);
    assert!(voicing < 0.1);
}
