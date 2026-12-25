//! Local Windows Speech, run in an owned process so Stop closes the microphone.
use crate::state::AppState;
use oi_voice_core::VoiceMode;
mod live;
use live::LivePractice;
use std::{
    io::{BufRead, BufReader},
    os::windows::process::CommandExt,
    path::Path,
    process::{Child, Command, Stdio},
    sync::Arc,
    time::{Instant, SystemTime, UNIX_EPOCH},
};

#[derive(Default)]
pub struct Practice {
    worker: Option<Child>,
    identity: Arc<()>,
    started: Option<Instant>,
    pub completed: Option<(u128, u64)>,
    pub live: Option<LivePractice>,
    pub brief: rune::TextEdit,
    pub status: String,
    pub answers: Vec<String>,
    pub prompt: String,
}

fn launch(mode: VoiceMode, fixture: Option<&Path>, rate: i32, live: bool) -> Result<Child, String> {
    let root = std::env::var_os("SystemRoot").ok_or("Windows system directory unavailable")?;
    let mut cmd =
        Command::new(Path::new(&root).join(r"System32\WindowsPowerShell\v1.0\powershell.exe"));
    let script = if live {
        include_str!("live.ps1").replace("LIVE_SOURCE", include_str!("live.cs"))
    } else {
        include_str!("speech.ps1").replace("METER_SOURCE", include_str!("meter.cs"))
    };
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .creation_flags(0x08000000)
        .stdin(if live { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .env_remove("OI_TEST_INPUT")
        .env("OI_RATE", rate.to_string())
        .env("OI_MODE", mode.id());
    if let Some(path) = fixture {
        cmd.env("OI_TEST_INPUT", path);
    }
    cmd.spawn()
        .map_err(|e| format!("Cannot start Windows Speech: {e}"))
}

impl Practice {
    pub fn stop(&mut self) {
        self.started = None;
        self.live = None;
        self.brief = Default::default();
        if let Some(mut child) = self.worker.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    fn event(&mut self, line: &str) -> bool {
        let Some((kind, text)) = line.split_once('|') else {
            return false;
        };
        match kind {
            "Answer" => self.answers.push(text.to_owned()),
            "Speaking" | "Listening" | "Complete" | "Error" => {
                if kind == "Speaking" {
                    self.prompt = text.to_owned();
                }
                if kind == "Complete"
                    && self.answers.len() == 2
                    && self.answers.iter().all(|a| !a.trim().is_empty())
                    && let Some(start) = self.started.take()
                    && let Ok(end) = SystemTime::now().duration_since(UNIX_EPOCH)
                {
                    self.completed = Some((end.as_millis(), start.elapsed().as_secs().max(1)));
                }
                self.status = format!("{kind}: {text}")
            }
            _ => return false,
        }
        matches!(kind, "Complete" | "Error")
    }

    fn dashboard_url(&self, mode: VoiceMode) -> Option<String> {
        let (ended, seconds) = self.completed?;
        let words: usize = self
            .answers
            .iter()
            .map(|a| a.split_whitespace().count())
            .sum();
        // A fragment keeps the summary out of GitHub Pages request logs.
        Some(format!(
            "https://voice-voice.online/dashboard/#ended={ended}&mode={}&seconds={seconds}&answers={}&words={words}",
            mode.id(),
            self.answers.len()
        ))
    }
}

impl Drop for Practice {
    fn drop(&mut self) {
        self.stop();
    }
}

impl AppState {
    pub fn sync_statistics(&mut self) {
        let Some(url) = self.practice.dashboard_url(self.session.mode) else {
            return;
        };
        if Command::new("explorer.exe").arg(url).spawn().is_err() {
            self.account.notice =
                "Could not open the dashboard. Check your default browser and try again.".into();
        }
    }

    pub fn start_practice(&mut self, live: bool) -> Result<(), String> {
        let Some(handle) = self.app_handle.clone() else {
            return Ok(());
        };
        self.account.invalidate();
        self.practice = Practice::default();
        let mut practice = Practice::default();
        practice.worker = Some(launch(
            self.session.mode,
            None,
            self.account.profile().rate,
            live,
        )?);
        let child = practice
            .worker
            .as_mut()
            .ok_or("Speech worker unavailable")?;
        let output = child.stdout.take().ok_or("Speech output unavailable")?;
        if live {
            practice.brief = rune::TextEdit::new(&self.account.profile().goal);
            practice.live = Some(LivePractice::new(
                &self.account,
                child.stdin.take().ok_or("Speech input unavailable")?,
            )?);
        }
        self.practice = practice;
        self.practice.started = Some(Instant::now());
        let identity = self.practice.identity.clone();
        self.practice.status = "Starting local Windows Speech...".into();
        let forward = move || {
            let lines = BufReader::new(output).lines().map_while(Result::ok);
            let closed =
                "Error|Speech service stopped. Check PowerShell and English (US) speech settings.";
            for line in lines.chain(std::iter::once(closed.to_owned())) {
                let identity = identity.clone();
                handle.update(move |state, _| {
                    if state.practice.worker.is_some()
                        && Arc::ptr_eq(&state.practice.identity, &identity)
                    {
                        state.receive_speech(&line);
                    }
                });
            }
        };
        std::thread::Builder::new()
            .name("windows-voice".into())
            .spawn(forward)
            .map_err(|e| {
                self.practice.stop();
                e.to_string()
            })?;
        Ok(())
    }

    fn receive_speech(&mut self, line: &str) {
        if self.practice.live.is_some() && self.receive_live(line) {
            return;
        }
        if line.starts_with("Listening|") || line.starts_with("Speaking|") {
            self.orb.level = 0.;
        }
        if let Some((kind @ ("Input" | "Output"), value)) = line.split_once('|') {
            let input = kind == "Input";
            if self.session.session_active
                && self
                    .practice
                    .status
                    .starts_with(if input { "Listening:" } else { "Speaking:" })
            {
                if let Ok(level) = value.parse::<u8>() {
                    self.orb.sample(level, input, self.account.saved.still);
                }
            }
            return;
        }
        if line.starts_with("Answer|") {
            self.session.advance_turn(0);
        }
        if self.practice.event(line) {
            self.orb.reset();
            self.status_toast = if line.starts_with("Complete|") {
                "Practice complete. Start a new session to clear the transcript.".into()
            } else {
                "Check audio devices and English (US) speech settings.".into()
            };
            self.session.stop_session();
            self.practice.stop();
        }
    }
}

pub fn check(folder: &Path) -> Result<(), String> {
    let path = folder.canonicalize().map_err(|e| e.to_string())?;
    for name in ["answer-1.wav", "answer-2.wav"] {
        if !path.join(name).is_file() {
            return Err(format!("Missing {name}"));
        }
    }
    for name in ["question.wav", "followup.wav", "feedback.wav"] {
        if path.join(name).try_exists().map_err(|e| e.to_string())? {
            return Err(format!("{name} already exists"));
        }
    }
    let state = AppState::with_vault_path(
        None,
        path.join("diagnostic-vault.json"),
        path.join("models"),
    );
    let mut ui = rune::Runtime::new(
        state,
        crate::views::root_view,
        crate::WINDOW_SIZE,
        rune::Env::new(false, 1.0),
    );
    ui.frame(0.0);
    let (x, y) = ui.find("toggle-session").ok_or("Start button missing")?;
    ui.pointer_down(x, y);
    ui.pointer_up(x, y);
    ui.frame(1.0 / 60.0);
    if !ui.state.session.session_active {
        return Err("Start button did not activate the session".into());
    }
    ui.state.practice.started = Some(Instant::now());
    let output = launch(ui.state.session.mode, Some(folder), 0, false)?
        .wait_with_output()
        .map_err(|e| e.to_string())?;
    let mut peak = [0.0_f32; 2];
    for line in String::from_utf8_lossy(&output.stdout).lines() {
        println!("{line}");
        ui.state.receive_speech(line);
        if line.starts_with("Input|") || line.starts_with("Output|") {
            let index = usize::from(line.starts_with("Input|"));
            peak[index] = peak[index].max(ui.state.orb.level);
        }
        ui.frame(1.0 / 60.0);
    }
    if output.status.success()
        && peak.iter().all(|v| *v > 0.15)
        && !ui.state.session.session_active
        && ui.state.practice.answers.len() == 2
        && ui.state.practice.completed.is_some()
        && ui.state.practice.status.starts_with("Complete:")
        && ui
            .state
            .session
            .verification
            .can_score_final_answer()
            .is_err()
    {
        Ok(())
    } else {
        Err("Voice check failed".to_owned())
    }
}

#[test]
fn session_events_do_not_accept_partial_or_unrecognized_output() {
    let mut p = Practice::default();
    assert!(!p.event("Unknown|Complete"));
    assert!(!p.event("Answer|My team saved two hours"));
    assert_eq!(p.answers, ["My team saved two hours"]);
    assert!(p.event("Complete|Finished"));
    assert!(p.event("Error|No microphone"));
}

#[test]
fn dashboard_link_only_contains_completed_session_statistics() {
    let mut p = Practice::default();
    p.started = Some(Instant::now());
    p.event("Answer|Private answer");
    assert!(p.dashboard_url(VoiceMode::Interview).is_none());
    p.event("Answer|Another private answer");
    p.event("Complete|Private feedback");
    p.stop();
    let url = p.dashboard_url(VoiceMode::Interview).unwrap();
    let (ended, seconds) = p.completed.unwrap();
    assert_eq!(
        url,
        format!(
            "https://voice-voice.online/dashboard/#ended={ended}&mode=interview&seconds={seconds}&answers=2&words=5"
        )
    );
    assert_eq!(
        p.dashboard_url(VoiceMode::Interview).as_deref(),
        Some(url.as_str())
    );
}
