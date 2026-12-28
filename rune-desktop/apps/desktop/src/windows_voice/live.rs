use crate::{account::Account, live_selector, state::AppState};
use oi_voice_core::live::{LiveInterview, MAX_BRIEF_CHARS, Revision, Selection};
use std::{
    io::Write,
    process::ChildStdin,
    sync::{
        Arc,
        mpsc::{SyncSender, sync_channel},
    },
};

pub struct LivePractice {
    engine: LiveInterview,
    commands: SyncSender<String>,
    valid: Arc<()>,
    model: String,
    port: u16,
    selecting: bool,
}

impl LivePractice {
    pub(super) fn new(account: &Account, mut pipe: ChildStdin) -> Result<Self, String> {
        let (commands, reader) = sync_channel::<String>(4);
        std::thread::Builder::new()
            .name("live-speech-output".into())
            .spawn(move || {
                for command in reader {
                    if writeln!(pipe, "{command}").is_err() {
                        break;
                    }
                }
            })
            .map_err(|e| e.to_string())?;
        Ok(Self::with_commands(account, commands))
    }

    pub(crate) fn with_commands(account: &Account, commands: SyncSender<String>) -> Self {
        Self {
            engine: LiveInterview::new(&account.profile().goal),
            commands,
            valid: Arc::new(()),
            model: account.saved.model.clone(),
            port: account.saved.port,
            selecting: false,
        }
    }
}

impl AppState {
    fn live_command(&mut self, command: String) {
        let Some(live) = &self.practice.live else {
            return;
        };
        if live.commands.try_send(command).is_err() {
            self.receive_speech("Error|Live speech output unavailable.");
        }
    }

    pub fn change_brief(&mut self) {
        let Some(live) = &mut self.practice.live else {
            return;
        };
        let text = self.practice.brief.text.trim();
        if text.is_empty() || text.chars().count() > MAX_BRIEF_CHARS {
            self.practice.status = format!("Brief: Enter 1 to {MAX_BRIEF_CHARS} characters.");
            return;
        }
        live.engine.set_brief(text);
        live.valid = Arc::new(());
        let pending = live.engine.selection();
        self.practice.prompt.clear();
        self.practice.status = "Listening: Brief updated. Keep talking.".into();
        self.live_command("Cancel".into());
        if let Some(request) = pending {
            self.choose_probe(request);
        }
    }

    /// The local selector can be slow on a small machine. Allow at most one
    /// outstanding request. A newer utterance can proceed immediately offline.
    fn choose_probe(&mut self, request: Selection) {
        let Some(live) = &mut self.practice.live else {
            return;
        };
        let revision = request.revision;
        let Some(handle) = self.app_handle.clone().filter(|_| !live.selecting) else {
            self.speak_probe(revision, "impact");
            return;
        };
        let identity = self.practice.identity.clone();
        let valid = Arc::downgrade(&live.valid);
        let model = live.model.clone();
        let port = live.port;
        let timeout_handle = handle.clone();
        let timeout_identity = identity.clone();
        // The microphone stays live even during a cold model load. Whichever
        // result arrives first consumes the same single-use revision.
        let deadline = std::time::Duration::from_millis(800);
        if rune::task::spawn_after("live-probe-deadline", deadline, move || {
            timeout_handle.update(move |state, _| {
                if Arc::ptr_eq(&timeout_identity, &state.practice.identity) {
                    state.speak_probe(revision, "impact");
                }
            });
        })
        .is_err()
        {
            self.speak_probe(revision, "impact");
            return;
        }
        live.selecting = true;
        self.practice.status = "Thinking: Listening for more…".into();
        if rune::task::spawn("live-interview-probe", move || {
            let label = live_selector::select(port, &model, &request, || valid.upgrade().is_some());
            handle.update(move |state, _| {
                if !Arc::ptr_eq(&identity, &state.practice.identity) {
                    return;
                }
                if let Some(live) = &mut state.practice.live {
                    live.selecting = false;
                    state.speak_probe(revision, label.as_deref().unwrap_or("impact"));
                }
            });
        })
        .is_err()
        {
            live.selecting = false;
            self.speak_probe(revision, "impact");
        }
    }

    fn speak_probe(&mut self, revision: Revision, label: &str) {
        if let Some(live) = &mut self.practice.live
            && let Some(question) = live.engine.follow_up(revision, label)
        {
            live.valid = Arc::new(());
            self.live_command(format!("{}|{question}", revision.epoch));
        }
    }

    pub(super) fn receive_live(&mut self, line: &str) -> bool {
        let Some(live) = &mut self.practice.live else {
            return false;
        };
        let mut fields = line.splitn(3, '|');
        let kind = fields.next().unwrap_or_default();
        match kind {
            "Ready" => {
                let opening = format!("0|{}", live.engine.question());
                self.live_command(opening);
                return true;
            }
            "Speaking" => {
                let _ = self.session.record_agent_speaking();
                return false;
            }
            "Listening" => {
                let _ = self.session.record_listening();
                return false;
            }
            "Begin" | "Partial" | "Final" => {}
            _ => return false,
        }
        let Some(epoch) = fields.next().and_then(|v| v.parse::<u64>().ok()) else {
            return true;
        };
        let text = fields.next().unwrap_or_default();
        match kind {
            "Begin" if live.engine.human_started(epoch, text == "1") => {
                live.valid = Arc::new(());
                if text == "1" {
                    let _ = self.session.record_barge_in();
                } else {
                    let _ = self.session.record_listening();
                }
                self.practice.prompt.clear();
                self.practice.status = "Listening: Microphone active".into();
            }
            "Partial" if live.engine.is_capturing(epoch) => {
                self.practice.status =
                    format!("Listening: {}", text.chars().take(160).collect::<String>());
                if let Some(reaction) = live.engine.partial(epoch, text) {
                    self.live_command(format!("{epoch}|{reaction}"));
                }
            }
            "Final" if live.engine.is_capturing(epoch) => {
                let cue = live.engine.final_cue(epoch, text);
                let request = live.engine.finish(epoch, text);
                self.practice.answers = live.engine.recent().iter().cloned().collect();
                if let Some(cue) = cue {
                    self.live_command(format!("{epoch}|{cue}"));
                } else if let Some(request) = request {
                    self.session.advance_turn(0);
                    self.choose_probe(request);
                } else {
                    self.practice.status = "Listening: Microphone active".into();
                }
            }
            _ => {}
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use oi_voice_core::VoiceMode;

    #[test]
    fn live_worker_events_drive_overlap_and_next_spoken_goal() {
        let temp = std::env::temp_dir().join(format!("oi-live-{}", std::process::id()));
        let mut state =
            AppState::with_vault_path(None, temp.join("vault.json"), temp.join("models"));
        let (commands, audio) = sync_channel(4);
        state.session.start_session(VoiceMode::Interview).unwrap();
        state.practice.live = Some(LivePractice {
            engine: LiveInterview::new("cut costs"),
            commands,
            valid: Arc::new(()),
            model: "unused".into(),
            port: 0,
            selecting: false,
        });
        state.receive_speech("Ready|");
        assert!(audio.try_recv().unwrap().starts_with("0|"));
        state.receive_speech("Speaking|What decision did you make?");
        state.receive_speech("Begin|1|1");
        assert_eq!(
            state.session.mind_state,
            oi_voice_core::AgentMindState::BargeIn
        );
        state.receive_speech("Partial|1|I chose a rollback. Does that make sense");
        assert!(audio.try_recv().unwrap().contains("rollback"));
        state.receive_speech("Final|1|I chose a rollback. Does that make sense?");
        assert!(audio.try_recv().is_err());

        state.receive_speech("Begin|2|1");
        state.practice.brief = rune::TextEdit::new("restore service in 17 minutes");
        state.change_brief();
        assert_eq!(audio.try_recv().unwrap(), "Cancel");
        state.receive_speech("Final|1|Late stale utterance");
        assert!(audio.try_recv().is_err());
        state.receive_speech("Final|2|I checked the error rate.");
        let outbound = audio.try_recv().unwrap();
        assert!(
            outbound.starts_with("2|")
                && outbound.contains("17 minutes")
                && outbound.contains("rollback")
        );
        state.receive_speech("Speaking|What was the impact?");
        for late in ["Partial|2|Late hypothesis", "Final|2|Late result"] {
            state.receive_speech(late);
            assert_eq!(state.practice.status, "Speaking: What was the impact?");
            assert!(audio.try_recv().is_err());
        }
        assert_eq!(state.practice.answers.len(), 2);
        assert!(state.session.verification.can_score_final_answer().is_err());
        state.toggle_session();
        assert!(!state.session.session_active && state.practice.live.is_none());
    }
}
