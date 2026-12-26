//! Console-only Cargo example. Reuse the desktop views and speech events without a window.
#![allow(
    dead_code,
    reason = "The example shares desktop modules but never starts background services."
)]

#[cfg(windows)]
mod account;
#[cfg(windows)]
mod library;
#[cfg(windows)]
mod live_selector;
#[cfg(windows)]
mod opening;
#[cfg(windows)]
mod orb;
#[cfg(windows)]
mod state;
#[cfg(windows)]
mod views;
#[cfg(windows)]
mod windows_voice;

#[cfg(not(windows))]
fn main() {
    eprintln!("oi-agent requires the Windows desktop speech adapter.");
    std::process::exit(2)
}

#[cfg(windows)]
const WINDOW_SIZE: (f32, f32) = (1160.0, 760.0);

#[cfg(windows)]
fn main() -> std::io::Result<std::process::ExitCode> {
    use std::{env, fs, process};
    let args: Vec<_> = env::args().skip(1).collect();
    let ram = match args.as_slice() {
        [] => None,
        [flag, n] if flag == "--fixture-ram-mib" => n.parse::<u64>().ok(),
        _ => None,
    };
    if !args.is_empty() && ram.is_none() {
        eprintln!("usage: oi-agent [--fixture-ram-mib N] < requests.jsonl");
        return Ok(process::ExitCode::from(2));
    }
    // Never open a previous run's vault, even after an interrupted test.
    let root = env::temp_dir().join(format!("oi-agent-{}", process::id()));
    fs::create_dir(&root)?;
    let outcome = driver::run(&root, ram);
    fs::remove_dir_all(root)?;
    outcome
}

#[cfg(windows)]
mod driver {
    use crate::{
        WINDOW_SIZE,
        state::{AppState, Screen},
        views::root_view,
        windows_voice::LivePractice,
    };
    use oi_voice_core::VoiceMode;
    use rune::render::{Gpu, OFFSCREEN_FORMAT, Offscreen, Renderer};
    use rune::{Env, Key, KeyEvent, Runtime, TextEdit};
    use serde::Deserialize;
    use serde_json::{Map, Value, json};
    use std::{
        io::{self, BufRead, Read, Write},
        path::Path,
        process::ExitCode,
        sync::mpsc::{Receiver, sync_channel},
    };

    #[derive(Deserialize)]
    #[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
    enum Action {
        State {},
        Tree {},
        Snapshot {},
        Resize { width: u16, height: u16 },
        Scroll { key: String, dy: i16 },
        Click { key: String },
        Type { key: String, text: String },
        Speech { line: String },
        Expect { state: Map<String, Value> },
    }

    fn field(key: &str) -> bool {
        matches!(key, "mode-filter" | "live-brief" | "name" | "goal")
    }

    // Exclude buttons for downloads, browser handoff, account keys and network calls.
    fn allowed(key: &str) -> bool {
        matches!(
            key,
            "toggle-session"
                | "start-live"
                | "apply-brief"
                | "clear-transcript"
                | "toggle-theme"
                | "toggle-sidebar"
                | "search-modes"
                | "pin-mode"
                | "open-settings"
                | "new-profile"
                | "save-profile"
                | "delete-profile"
                | "still"
                | "simulate-l4"
                | "new-session"
                | "forget"
                | "manage"
                | "speed--2"
                | "speed-0"
                | "speed-2"
        ) || ["profile-", "tint-"].iter().any(|prefix| {
            key.strip_prefix(prefix)
                .is_some_and(|v| v.parse::<usize>().is_ok())
        }) || field(key)
            || Screen::ALL.iter().any(|s| s.key() == key)
            || VoiceMode::ALL
                .iter()
                .any(|m| Some(m.id()) == key.strip_prefix("mode-"))
    }

    struct Agent {
        ui: Runtime<AppState>,
        commands: Option<Receiver<String>>,
        capture: Option<(Gpu, Renderer, Offscreen)>,
        ram_fixture: bool,
    }

    impl Agent {
        fn snapshot(&mut self, n: u64) -> Result<String, String> {
            let dir = format!("oi-frames-{}", std::process::id());
            let (w, h) = self.ui.window_viewport();
            if self.capture.is_none() {
                let gpu = Gpu::try_new(Gpu::instance(), None)?;
                let renderer = Renderer::new(&gpu.device, OFFSCREEN_FORMAT);
                let target = Offscreen::new(&gpu.device, w as u32, h as u32);
                std::fs::create_dir(&dir).map_err(|e| e.to_string())?;
                self.capture = Some((gpu, renderer, target));
            }
            let (gpu, renderer, target) = self.capture.as_mut().ok_or("capture unavailable")?;
            if (target.width, target.height) != (w as u32, h as u32) {
                *target = Offscreen::new(&gpu.device, w as u32, h as u32);
            }
            renderer.render_runtime_to_offscreen(&gpu.device, &gpu.queue, target, &mut self.ui);
            let path = format!("{dir}/{n}.png");
            rune::render::write_png(
                Path::new(&path),
                target.width,
                target.height,
                &target.read(&gpu.device),
            )
            .map_err(|e| e.to_string())?;
            Ok(path)
        }

        fn state(&self) -> Value {
            let s = &self.ui.state;
            json!({
                "screen": s.screen.key(), "mode": s.session.mode.id(), "dark": s.dark_mode,
                "active": s.session.session_active, "locked": s.session.mode_locked && s.session.lifecycle.is_mode_locked_state(),
                "turn": s.session.turn_index, "mind": s.session.mind_state,
                "scoring": s.session.verification.can_score_final_answer().is_ok(),
                "live": s.practice.live.is_some(), "liveAvailable": self.ui.find("start-live").is_some(),
                "answers": s.practice.answers.len(), "status": s.practice.status,
                "level": s.orb.level, "refusals": s.session.refusal_events.len(),
                "ramMiB": s.detected_ram_mib, "fixtureRam":self.ram_fixture,
                "viewport": [self.ui.window_viewport().0 as u32, self.ui.window_viewport().1 as u32], "profile": s.account.saved.active,
                "notice":s.account.notice, "toast": s.status_toast,
            })
        }

        fn click(&mut self, key: &str) -> Result<(), String> {
            if !allowed(key) {
                return Err("control not enabled in the agent".into());
            }
            let active = self.ui.state.session.session_active;
            self.ui.try_click(key).map_err(|e| e.to_string())?;
            let s = &mut self.ui.state;
            if !active && s.session.session_active {
                // With no AppHandle the desktop never starts a microphone or a selector.
                s.practice = Default::default();
                if key == "start-live" {
                    let (tx, rx) = sync_channel(4);
                    s.practice.brief = TextEdit::new(&s.account.profile().goal);
                    s.practice.live = Some(LivePractice::with_commands(&s.account, tx));
                    self.commands = Some(rx);
                }
            }
            Ok(())
        }

        fn act(&mut self, action: Action) -> Result<(), String> {
            match action {
                Action::State {} | Action::Tree {} | Action::Snapshot {} => {}
                Action::Resize { width, height } => {
                    if !(960..=3840).contains(&width) || !(620..=2160).contains(&height) {
                        return Err("viewport outside 960x620 to 3840x2160".into());
                    }
                    self.ui.set_viewport((width.into(), height.into()), 1.);
                }
                Action::Scroll { key, dy } => {
                    let (x, y) = self.ui.find(&key).ok_or("scroll target not found")?;
                    self.ui.wheel(x, y, dy.into());
                }
                Action::Click { key } => self.click(&key)?,
                Action::Type { key, text } => {
                    if !field(&key) || text.len() > 512 || text.contains(char::is_control) {
                        return Err("invalid field or text".into());
                    }
                    self.click(&key)?;
                    self.ui.key(KeyEvent::from(Key::Text(text)));
                }
                Action::Speech { line } => {
                    let s = &mut self.ui.state;
                    if !s.session.session_active {
                        return Err("start a session before sending speech".into());
                    }
                    let (kind, value) = line.split_once('|').ok_or("expected a speech event")?;
                    let live = s.practice.live.is_some();
                    let valid = match kind {
                        "Speaking" | "Listening" | "Error" => true,
                        "Input" | "Output" => value.parse::<u8>().is_ok_and(|n| n <= 100),
                        "Ready" => live && value.is_empty(),
                        "Begin" | "Partial" | "Final" => {
                            live && value.split_once('|').is_some_and(|(n, data)| {
                                n.parse::<u64>().is_ok_and(|epoch| epoch > 0)
                                    && (kind != "Begin" || matches!(data, "0" | "1"))
                            })
                        }
                        "Answer" => !live && s.practice.answers.len() < 2,
                        "Complete" => !live,
                        _ => false,
                    };
                    if !valid || line.contains(char::is_control) {
                        return Err("invalid speech event for this session".into());
                    }
                    s.receive_speech(&line);
                }
                Action::Expect { state } => {
                    let actual = self.state();
                    if state.is_empty() {
                        return Err("expected one or more state fields".into());
                    }
                    for (key, expected) in state {
                        if actual.get(&key) != Some(&expected) {
                            return Err(format!("state mismatch: {key}"));
                        }
                    }
                }
            }
            Ok(())
        }

        fn step(&mut self, n: u64, bytes: &[u8]) -> Value {
            let action = serde_json::from_slice::<Action>(bytes);
            let tree = matches!(action, Ok(Action::Tree {}));
            let snapshot = matches!(action, Ok(Action::Snapshot {}));
            let result = action
                .map_err(|_| "invalid request".to_string())
                .and_then(|op| self.act(op));
            self.ui.frame(1. / 60.);
            self.ui.settle_all();
            self.ui.frame(1. / 60.);
            let commands: Vec<_> = self.commands.iter().flat_map(|r| r.try_iter()).collect();
            if self.ui.state.practice.live.is_none() {
                self.commands = None;
            }
            let mut reply =
                json!({"n":n, "ok":result.is_ok(), "state":self.state(), "commands":commands});
            if let Err(message) = result {
                reply["error"] = json!(message);
            }
            if snapshot {
                match self.snapshot(n) {
                    Ok(path) => reply["png"] = json!(path),
                    Err(message) => {
                        reply["ok"] = json!(false);
                        reply["error"] = json!(message);
                    }
                }
            }
            if tree {
                reply["tree"] = Value::Array(
                    self.ui
                        .elements()
                        .into_iter()
                        .filter(|e| !e.exiting && (e.key.is_some() || e.text.is_some()))
                        .map(|e| {
                            json!({"key":e.key,"label":e.label,"text":e.text,"role":e.role,
                        "rect":e.rect,"allowed":e.key.as_deref().is_some_and(allowed)})
                        })
                        .collect(),
                );
            }
            reply
        }
    }

    pub fn run(root: &Path, ram: Option<u64>) -> io::Result<ExitCode> {
        let mut state =
            AppState::with_vault_path(None, root.join("vault.json"), root.join("models"));
        if let Some(mib) = ram {
            state.detected_ram_mib = mib;
        }
        let mut agent = Agent {
            ui: Runtime::new(state, root_view, WINDOW_SIZE, Env::new(false, 1.0)),
            commands: None,
            capture: None,
            ram_fixture: ram.is_some(),
        };
        agent.ui.frame(0.);
        let mut input = io::stdin().lock();
        let mut out = io::stdout().lock();
        let mut exit = ExitCode::SUCCESS;
        let mut line = Vec::new();
        const LIMIT: u64 = 16 * 1024;
        for n in 1.. {
            line.clear();
            let read = input
                .by_ref()
                .take(LIMIT + 1)
                .read_until(b'\n', &mut line)?;
            if read == 0 {
                break;
            }
            if read as u64 > LIMIT {
                if !line.ends_with(b"\n") {
                    input.skip_until(b'\n')?;
                }
                line.clear();
            }
            let reply = agent.step(n, &line);
            if reply["ok"] != true {
                exit = ExitCode::FAILURE;
            }
            serde_json::to_writer(&mut out, &reply)?;
            writeln!(out)?;
            out.flush()?;
        }
        Ok(exit)
    }
}
