use oi_voice_core::live::LiveInterview;
use std::{hint::black_box, time::Instant};

const WARMUP_SAMPLES: usize = 2_000;
const MEASURED_SAMPLES: usize = 20_000;

fn normal_follow_up(iteration: usize) -> String {
    let mut live = LiveInterview::new("restore service in 17 minutes");
    assert!(live.human_started(1, false));
    let answer = format!("I chose migration and checked recovery {iteration}");
    let Some(selection) = live.finish(1, &answer) else {
        panic!("final answer creates selection");
    };
    let Some(question) = live.follow_up(selection.revision, "impact") else {
        panic!("current selection produces a follow-up");
    };
    question
}

fn correction_during_speech(iteration: usize) -> String {
    let mut live = LiveInterview::new("restore service in 17 minutes");
    assert!(live.human_started(1, false));
    let correction = format!("I chose migration, not rollback. Does that make sense? {iteration}");
    let Some(response) = live.partial(1, &correction) else {
        panic!("recognized cue produces an inline response");
    };
    black_box(live.finish(1, &correction));
    response
}

fn withdrawn_choice(iteration: usize) -> String {
    let mut live = LiveInterview::new("restore service in 17 minutes");
    assert!(live.human_started(1, false));
    black_box(live.finish(1, "I chose rollback"));
    assert!(live.human_started(2, true));
    let answer = format!("Actually, not a rollback or a rollout {iteration}");
    let Some(selection) = live.finish(2, &answer) else {
        panic!("correction creates selection");
    };
    let Some(question) = live.follow_up(selection.revision, "ownership") else {
        panic!("withdrawn choice produces a clarification");
    };
    question
}

fn nearest_rank(samples: &[u128], percentile: usize) -> u128 {
    let rank = (samples.len() * percentile).div_ceil(100);
    samples[rank.saturating_sub(1)]
}

fn measure(name: &str, mut operation: impl FnMut(usize) -> String) {
    for iteration in 0..WARMUP_SAMPLES {
        black_box(operation(iteration));
    }

    let mut samples = Vec::with_capacity(MEASURED_SAMPLES);
    for iteration in 0..MEASURED_SAMPLES {
        let start = Instant::now();
        black_box(operation(iteration));
        samples.push(start.elapsed().as_nanos());
    }
    samples.sort_unstable();

    println!(
        "scenario={name} samples={} p50={}ns p80={}ns p90={}ns p95={}ns p99={}ns max={}ns",
        samples.len(),
        nearest_rank(&samples, 50),
        nearest_rank(&samples, 80),
        nearest_rank(&samples, 90),
        nearest_rank(&samples, 95),
        nearest_rank(&samples, 99),
        samples[samples.len() - 1],
    );
}

fn main() {
    println!(
        "measurement=Rust live policy only; includes session setup and allocations; excludes speech recognition, audio devices, Ollama, and playback"
    );
    println!("warmup_samples={WARMUP_SAMPLES}");
    measure("normal_follow_up", normal_follow_up);
    measure("correction_during_speech", correction_during_speech);
    measure("withdrawn_choice", withdrawn_choice);
}
