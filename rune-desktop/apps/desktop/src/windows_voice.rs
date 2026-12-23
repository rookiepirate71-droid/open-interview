//! Local Windows Speech, run in an owned process so Stop closes the microphone.
use crate::state::AppState;
use oi_voice_core::VoiceMode;
use std::{
    io::{BufRead, BufReader},
    os::windows::process::CommandExt,
    path::Path,
    process::{Child, Command, Stdio},
};

#[derive(Default)]
pub struct Practice {
    worker: Option<Child>,
    pub status: String,
    pub answers: Vec<String>,
    pub prompt: String,
}

fn launch(mode: VoiceMode, fixture: Option<&Path>, rate: i32) -> Result<Child, String> {
    let root = std::env::var_os("SystemRoot").ok_or("Windows system directory unavailable")?;
    let mut cmd =
        Command::new(Path::new(&root).join(r"System32\WindowsPowerShell\v1.0\powershell.exe"));
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        &include_str!("speech.ps1").replace("METER_SOURCE", include_str!("meter.cs")),
    ])
    .creation_flags(0x08000000)
    .stdin(Stdio::null())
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
                self.status = format!("{kind}: {text}")
            }
            _ => return false,
        }
        matches!(kind, "Complete" | "Error")
    }
}

impl Drop for Practice {
    fn drop(&mut self) {
        self.stop();
    }
}

impl AppState {
    pub fn start_practice(&mut self) -> Result<(), String> {
        let Some(handle) = self.app_handle.clone() else {
            return Ok(());
        };
        self.account.invalidate();
        self.practice = Practice::default();
        let mut child = launch(self.session.mode, None, self.account.profile().rate)?;
        let id = child.id();
        let output = child.stdout.take().ok_or("Speech output unavailable")?;
        self.practice.worker = Some(child);
        self.practice.status = "Starting local Windows Speech...".into();
        let forward = move || {
            let lines = BufReader::new(output).lines().map_while(Result::ok);
            let closed =
                "Error|Speech service stopped. Check PowerShell and English (US) speech settings.";
            for line in lines.chain(std::iter::once(closed.to_owned())) {
                handle.update(move |state, _| {
                    if state.practice.worker.as_ref().map(Child::id) == Some(id) {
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
    let output = launch(ui.state.session.mode, Some(folder), 0)?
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
