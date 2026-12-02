//! Consonants from the chart that came out as something else (2026-11-29: clicked one by one,
//! several "sounded like ㄹ whatever they were"). Each said between two ɑ, as the chart says them:
//! - the trills r ʀ ʙ never closed (r reached d's tip height with the tongue body low, ʀ's heavy body
//!   was pulled back too far to return, ʙ struck short of the lips): a level voiced sound, an
//!   approximant. They now beat.
//! - ɱ, its lip tucked under the teeth, never closed: a nasalised glide. It now seals as m does.
//! - ʎ sealed like ɟ (the side channel opens only beside the tongue tip): it is now open, voiced.
//! - β, calibrated to a static slit, stayed twice as open in speech: a loud, muffled glide like w.
//!   It now sits between b and v.
use chimera::anatomy::human::BODY_MALE;
use chimera::phonetics::ipa::tokenize_ipa;
use chimera::phonetics::planner::{PlanOptions, plan_utterance};
use chimera::voice::human_voice::{HumanVoice, SourcePatch, VoiceTelemetry};

const FS: f64 = 48000.0;

struct Said {
    out: Vec<f32>,
    /// per 1 ms: the narrowest oral section (cm²), the voicing
    rows: Vec<(f32, f64)>,
    /// the consonant's span (s) and the first vowel's
    c: (f64, f64),
    vowel: (f64, f64),
}

fn say(c: &str) -> Said {
    let ipa = format!("ˈɑ{c}ɑ");
    let mut v = HumanVoice::new(FS, BODY_MALE, 2);
    v.set_source(&SourcePatch::f0(112.0));
    let plan = plan_utterance(&tokenize_ipa(&ipa), &PlanOptions { body: "male".into(), t0: 0.05, f0: Some(112.0), ..Default::default() });
    v.schedule(&plan.gestures);
    let mut out = vec![0.0f32; (FS * (plan.end + 0.3)).round() as usize];
    let mut tele = VoiceTelemetry::default();
    let mut rows = vec![];
    for ch in out.chunks_mut(48) {
        v.render(ch);
        v.telemetry(&mut tele);
        rows.push((tele.or_areas.iter().fold(f32::MAX, |m, x| m.min(*x)), tele.voicing));
    }
    assert!(out.iter().all(|x| x.is_finite()), "{ipa}");
    let (s, v0) = (&plan.segments[1], &plan.segments[0]);
    Said { out, rows, c: (s.t0, s.t1), vowel: (v0.t0, v0.t1) }
}

impl Said {
    fn rms(&self, a: f64, b: f64) -> f64 {
        let (i, j) = ((a * FS) as usize, (b * FS) as usize);
        (self.out[i..j].iter().map(|x| (*x as f64).powi(2)).sum::<f64>() / (j - i) as f64).sqrt()
    }
    /// the consonant's level per 5 ms (dB re the vowel before it), from 10 ms before to 10 ms after
    fn levels(&self) -> Vec<f64> {
        let vowel = self.rms(self.vowel.0 + 0.04, self.vowel.1 - 0.02);
        let mut t = self.c.0 - 0.01;
        let mut out = vec![];
        while t + 0.005 <= self.c.1 + 0.01 {
            out.push(20.0 * (self.rms(t, t + 0.005) / vowel).log10());
            t += 0.005;
        }
        out
    }
    /// the rows from 15 ms before the consonant to 15 ms after
    fn around(&self) -> &[(f32, f64)] {
        &self.rows[((self.c.0 - 0.015) * 1000.0) as usize..((self.c.1 + 0.015) * 1000.0) as usize]
    }
    fn min_area(&self) -> f32 {
        self.around().iter().map(|r| r.0).fold(f32::MAX, f32::min)
    }
    fn voicing(&self) -> f64 {
        let r = &self.rows[(self.c.0 * 1000.0) as usize..(self.c.1 * 1000.0) as usize];
        r.iter().map(|x| x.1).sum::<f64>() / r.len() as f64
    }
    /// the consonant's middle level (dB re the vowel)
    fn level(&self) -> f64 {
        let d = self.c.1 - self.c.0;
        20.0 * (self.rms(self.c.0 + 0.2 * d, self.c.1 - 0.2 * d) / self.rms(self.vowel.0 + 0.04, self.vowel.1 - 0.02)).log10()
    }
}

/// Beats: dips of the level 5 dB or more under the highest level before them, each followed by a
/// rise of 5 dB or more (so one long closure counts once)
fn beats(levels: &[f64]) -> usize {
    let (mut n, mut high, mut floor, mut low) = (0, f64::MIN, f64::MAX, false);
    for &l in levels {
        if !low {
            high = high.max(l);
            if l < high - 5.0 {
                low = true;
                floor = l;
            }
        } else {
            floor = floor.min(l);
            if l > floor + 5.0 {
                n += 1;
                low = false;
                high = l;
            }
        }
    }
    n
}

#[test]
fn the_trills_beat() {
    for c in ["r", "ʀ", "ʙ"] {
        let s = say(c);
        let l = s.levels();
        println!("{c}: {} beats, dB per 5 ms {:?}, voicing {:.2}", beats(&l), l.iter().map(|x| x.round() as i32).collect::<Vec<_>>(), s.voicing());
        assert!(beats(&l) >= 1, "{c}: no beat, a level sound {l:?}");
        // and at least one strike closes far enough to be heard as a strike, not a wobble
        assert!(l.iter().cloned().fold(f64::MAX, f64::min) < -15.0, "{c}: {l:?}");
        // voiced throughout, not a held stop
        assert!(s.voicing() > 0.6, "{c}: voicing {}", s.voicing());
    }
    // r and ʀ, made with the tongue, beat twice in their ~100 ms
    for c in ["r", "ʀ"] {
        let l = say(c).levels();
        assert!(beats(&l) >= 2, "{c}: {} beats {l:?}", beats(&l));
    }
}

#[test]
fn the_labiodental_nasal_closes_like_m() {
    let (m, f) = (say("m"), say("ɱ"));
    println!("m min area {:.3}, ɱ {:.3}", m.min_area(), f.min_area());
    assert!(f.min_area() < 0.02, "ɱ never closes: {}", f.min_area());
}

#[test]
fn the_palatal_lateral_stays_open() {
    let (l, stop) = (say("ʎ"), say("ɟ"));
    println!("ʎ min area {:.3} voicing {:.2}; ɟ {:.3}", l.min_area(), l.voicing(), stop.min_area());
    assert!(l.min_area() > 0.03, "ʎ seals: {}", l.min_area());
    assert!(l.voicing() > 0.9);
}

#[test]
fn beta_is_between_b_and_v() {
    let (b, beta, v) = (say("b"), say("β"), say("v"));
    println!("level re vowel: b {:.1}, β {:.1}, v {:.1} dB; β voicing {:.2}, min area {:.3}, v {:.3}", b.level(), beta.level(), v.level(), beta.voicing(), beta.min_area(), v.min_area());
    // no louder than v and far louder than b; mostly voiced; a narrow slit, neither closed (a b)
    // nor the old wide glide (0.36 cm²)
    assert!(beta.level() < v.level() && beta.level() > b.level() + 8.0, "{} {} {}", b.level(), beta.level(), v.level());
    assert!(beta.voicing() > 0.6);
    assert!(beta.min_area() > 0.03 && beta.min_area() < 0.2, "β's slit {}", beta.min_area());
}

/// The fricatives made with the tongue body, x ç χ, were an [h] breathed through the mouth: the
/// aspiration's highs got through their narrow channel and buried their own friction under a hiss
/// above 6 kHz (x peaked at 7.8 kHz, as bright as s). Heard through it, the aspiration is muffled
/// (human_airway: DORSAL_ASPIRATION_HZ), and the friction is on top: x and χ low, ç between them and s.
#[test]
fn back_fricatives_are_not_a_hiss() {
    use chimera::analysis::fft::{Fft, hann, power_spectrum_db};
    const N: usize = 2048;
    let spectrum = |c: &str| {
        let s = say(c);
        let d = s.c.1 - s.c.0;
        let (a, b) = (((s.c.0 + 0.25 * d) * FS) as usize, ((s.c.1 - 0.25 * d) * FS) as usize);
        let (fft, win) = (Fft::new(N), hann(N));
        let mut acc = vec![0.0; N / 2];
        let mut i = a.saturating_sub(N / 2);
        while i + N <= b + N / 2 {
            let frame: Vec<f64> = s.out[i..i + N].iter().map(|x| *x as f64).collect();
            for (k, db) in power_spectrum_db(&frame, &fft, &win).iter().take(N / 2).enumerate() {
                acc[k] += 10f64.powf(db / 10.0);
            }
            i += 512;
        }
        let bin = FS / N as f64;
        // the peak between 1 and 11 kHz, and the centre of gravity there
        let (lo, hi) = ((1000.0 / bin) as usize, (11000.0 / bin) as usize);
        let peak = (lo..hi).max_by(|x, y| acc[*x].partial_cmp(&acc[*y]).unwrap()).unwrap() as f64 * bin;
        let centre = (lo..hi).map(|k| acc[k] * k as f64 * bin).sum::<f64>() / (lo..hi).map(|k| acc[k]).sum::<f64>();
        (peak, centre)
    };
    let (s, x, c, chi) = (spectrum("s"), spectrum("x"), spectrum("ç"), spectrum("χ"));
    println!("peak / centre (Hz): s {s:.0?}, ç {c:.0?}, x {x:.0?}, χ {chi:.0?}");
    assert!(x.0 < 2500.0 && chi.0 < 2500.0, "x {x:?} χ {chi:?}: a velar or uvular fricative peaks low");
    assert!(c.1 < s.1 && x.1 < c.1, "the centres: s {s:?} > ç {c:?} > x {x:?}");
}
