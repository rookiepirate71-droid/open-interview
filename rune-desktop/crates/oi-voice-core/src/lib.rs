//! 6-mode locked voice harness, Study Container grounding, admission guards,
//! verification honesty policy, and live bridge to `voice_app/server.py`.

use oi_hardware::AdmissionLimits;
use oi_vault::{AuthorizationDecision, ByokVault, ProviderId, redact_for_cloud_prompt};
use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum VoiceMode {
    Interview,
    Language,
    SocialSkills,
    Study,
    SpeechPractice,
    FreeConversation,
}

impl VoiceMode {
    pub const ALL: [VoiceMode; 6] = [
        Self::Interview,
        Self::Language,
        Self::SocialSkills,
        Self::Study,
        Self::SpeechPractice,
        Self::FreeConversation,
    ];

    pub fn id(self) -> &'static str {
        match self {
            Self::Interview => "interview",
            Self::Language => "language",
            Self::SocialSkills => "social_skills",
            Self::Study => "study",
            Self::SpeechPractice => "speech_practice",
            Self::FreeConversation => "free_conversation",
        }
    }

    pub fn title(self) -> &'static str {
        match self {
            Self::Interview => "Interview",
            Self::Language => "Language",
            Self::SocialSkills => "Social Skills",
            Self::Study => "Study Mode",
            Self::SpeechPractice => "Speech Practice",
            Self::FreeConversation => "Free Talk",
        }
    }

    pub fn subtitle(self) -> &'static str {
        match self {
            Self::Interview => {
                "Rubric-driven technical & behavioral probes with zero hint leakage."
            }
            Self::Language => {
                "Target-language immersion with live gentle recasts & vocabulary checks."
            }
            Self::SocialSkills => "Roleplay dialogue, active listening cues & clarity rehearsals.",
            Self::Study => "Strictly source-grounded recall & quizzing locked to your notes.",
            Self::SpeechPractice => {
                "Pacing, pause cadence & structure practice (never scores accent or pitch)."
            }
            Self::FreeConversation => {
                "Open full-duplex exploratory voice conversation with live barge-in."
            }
        }
    }

    pub fn contract_rule(self) -> &'static str {
        match self {
            Self::Interview => {
                "LOCK: Stay in interviewer persona; do not reveal rubric answers or switch modes."
            }
            Self::Language => {
                "LOCK: Keep conversation in target language; recast errors concisely."
            }
            Self::SocialSkills => {
                "LOCK: Maintain roleplay scenario and observable communication feedback only."
            }
            Self::Study => {
                "LOCK: Ground every answer solely in StudyContainer citations; refuse speculation."
            }
            Self::SpeechPractice => {
                "LOCK: Coach observable pacing & structure only; zero accent/pitch/trait scoring."
            }
            Self::FreeConversation => {
                "LOCK: Natural back-and-forth dialogue respecting interruption & privacy bounds."
            }
        }
    }
}

/// Observable acoustic & latency proxies. Explicitly marked non-scoring so downstream code
/// never treats delivery proxies as personality, emotion, or interview scores.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct DeliveryTelemetry {
    pub rms_dbfs: f32,
    pub speaking_wpm: f32,
    pub pause_ms: u32,
    pub frame_p50_ms: f32,
    pub frame_p95_ms: f32,
    pub deadline_miss_pct: f32,
    pub acoustic_proxy_only_not_emotion_or_score: bool,
}

impl Default for DeliveryTelemetry {
    fn default() -> Self {
        Self {
            rms_dbfs: -60.0,
            speaking_wpm: 0.0,
            pause_ms: 0,
            frame_p50_ms: 0.0,
            frame_p95_ms: 0.0,
            deadline_miss_pct: 0.0,
            acoustic_proxy_only_not_emotion_or_score: true,
        }
    }
}

/// Enforces the hard honesty constraint from C-6c16d503a362 and C-72e08937b96:
/// final-answer scoring stays disabled until an independent heard-question verifier confirms
/// what audio was actually spoken to the user.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct VerificationGuard {
    pub heard_question_verified: bool,
    pub hardware_aec_measured: bool,
    pub model_text_is_nonfinal: bool,
    pub last_verified_transcript: Option<String>,
}

impl Default for VerificationGuard {
    fn default() -> Self {
        Self {
            heard_question_verified: false,
            hardware_aec_measured: false,
            model_text_is_nonfinal: true,
            last_verified_transcript: None,
        }
    }
}

impl VerificationGuard {
    pub fn can_score_final_answer(&self) -> Result<(), &'static str> {
        if !self.heard_question_verified {
            return Err(
                "Final-answer scoring disabled: model_text is non-final and no heard-question ASR verifier has confirmed spoken prompt.",
            );
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StudySourceDoc {
    pub title: String,
    pub excerpt: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionState {
    pub mode: VoiceMode,
    pub session_active: bool,
    pub mode_locked: bool,
    pub context_version: u64,
    pub frames_since_last_injection: u32,
    pub refusal_events: Vec<String>,
    pub study_sources: Vec<StudySourceDoc>,
    pub verification: VerificationGuard,
}

impl Default for SessionState {
    fn default() -> Self {
        Self {
            mode: VoiceMode::Interview,
            session_active: false,
            mode_locked: true,
            context_version: 0,
            frames_since_last_injection: 20,
            refusal_events: Vec::new(),
            study_sources: vec![StudySourceDoc {
                title: "Distributed Systems Notes.md".to_string(),
                excerpt: "Raft leader election uses randomized election timeouts (150-300 ms) to prevent split votes.".to_string(),
            }],
            verification: VerificationGuard::default(),
        }
    }
}

impl SessionState {
    pub fn start_session(&mut self, mode: VoiceMode) -> Result<(), String> {
        if mode == VoiceMode::Study && self.study_sources.is_empty() {
            return Err(
                "Study Mode requires at least one source document in StudyContainer.".to_string(),
            );
        }
        self.mode = mode;
        self.session_active = true;
        self.mode_locked = true;
        self.context_version = self.context_version.saturating_add(1);
        self.frames_since_last_injection = 20;
        self.verification = VerificationGuard::default();
        Ok(())
    }

    pub fn stop_session(&mut self) {
        self.session_active = false;
        self.context_version = self.context_version.saturating_add(1);
    }

    /// Prevents silent mode drift while a session is locked and active.
    pub fn request_mode_switch(&mut self, next: VoiceMode) -> Result<(), String> {
        if self.session_active && self.mode_locked && next != self.mode {
            let msg = format!(
                "Mode-lock prevented drift from {} to {} during active session; end session first.",
                self.mode.title(),
                next.title()
            );
            self.refusal_events.push(msg.clone());
            return Err(msg);
        }
        self.mode = next;
        Ok(())
    }

    /// Validates a context injection against hardware admission limits (>=20 frame cooldown)
    /// and prepares a redacted prompt when routing to a cloud provider.
    pub fn prepare_context_injection(
        &mut self,
        raw_instruction: &str,
        provider: ProviderId,
        vault: &ByokVault,
        limits: &AdmissionLimits,
    ) -> Result<String, String> {
        if self.frames_since_last_injection < limits.min_injection_cooldown_frames {
            return Err(format!(
                "Injection rate-limited: waited {} of {} required frames (protects 80 ms deadline).",
                self.frames_since_last_injection, limits.min_injection_cooldown_frames
            ));
        }
        let auth = vault.authorize_call(provider, 0.02);
        let redact = match auth {
            AuthorizationDecision::Allowed { redact_prompts, .. } => redact_prompts,
            AuthorizationDecision::Denied(reason) => return Err(reason),
        };
        let sanitized = if redact {
            redact_for_cloud_prompt(raw_instruction)
        } else {
            raw_instruction.to_string()
        };
        self.frames_since_last_injection = 0;
        self.context_version = self.context_version.saturating_add(1);
        Ok(sanitized)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct GatewayStatus {
    pub reachable: bool,
    pub base_url: String,
    pub summary: String,
    pub active_streams: usize,
    pub last_run_id: Option<String>,
}

impl Default for GatewayStatus {
    fn default() -> Self {
        Self {
            reachable: false,
            base_url: "http://127.0.0.1:8765".to_string(),
            summary: "Local voice_app server not detected (loopback 127.0.0.1:8765)".to_string(),
            active_streams: 0,
            last_run_id: None,
        }
    }
}

/// Polls the local Open Interview `voice_app/server.py` monitoring endpoint on loopback.
pub fn poll_local_gateway(base_url: &str) -> GatewayStatus {
    let url = format!("{}/api/monitor/status", base_url.trim_end_matches('/'));
    let config = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_millis(600)))
        .build();
    let agent: ureq::Agent = config.into();
    match agent.get(&url).call() {
        Ok(resp) => {
            let body = resp.into_body().read_to_string().unwrap_or_default();
            let parsed: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
            let run_id = parsed
                .get("run_id")
                .and_then(|v| v.as_str())
                .map(ToOwned::to_owned);
            let streams = parsed
                .get("active_sessions")
                .and_then(|v| v.as_u64())
                .unwrap_or(0) as usize;
            GatewayStatus {
                reachable: true,
                base_url: base_url.to_string(),
                summary: "Connected to local voice_app gateway".to_string(),
                active_streams: streams,
                last_run_id: run_id,
            }
        }
        Err(_) => GatewayStatus {
            reachable: false,
            base_url: base_url.to_string(),
            summary: "Offline — start `python -m voice_app.server` for live audio gateway"
                .to_string(),
            active_streams: 0,
            last_run_id: None,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mode_lock_blocks_mid_session_drift_and_requires_study_sources() {
        let mut sess = SessionState::default();
        sess.start_session(VoiceMode::Interview).unwrap();
        assert!(
            sess.request_mode_switch(VoiceMode::FreeConversation)
                .is_err()
        );
        assert_eq!(sess.mode, VoiceMode::Interview);
        assert_eq!(sess.refusal_events.len(), 1);

        sess.stop_session();
        assert!(sess.request_mode_switch(VoiceMode::Study).is_ok());

        sess.study_sources.clear();
        assert!(sess.start_session(VoiceMode::Study).is_err());
    }

    #[test]
    fn verification_guard_disables_final_scoring_until_heard_question_verified() {
        let guard = VerificationGuard::default();
        assert!(guard.can_score_final_answer().is_err());
        let verified = VerificationGuard {
            heard_question_verified: true,
            ..guard
        };
        assert!(verified.can_score_final_answer().is_ok());
    }

    #[test]
    fn injection_cooldown_and_cloud_redaction_are_enforced() {
        let path = std::env::temp_dir().join(format!("oi_vc_test_{}.json", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let mut vault = ByokVault::load_or_create(path.clone());
        vault
            .set_api_key(ProviderId::OpenAiRealtime, "sk-test-abcdefghijkl")
            .unwrap();
        vault.state_mut().cloud_audio_consent = true;

        let limits = AdmissionLimits {
            max_audio_workers_per_process: 4,
            capture_queue_ms: 160,
            max_concurrent_duplex_streams: 1,
            min_injection_cooldown_frames: 20,
            ollama_allowed_without_vram: true,
        };

        let mut sess = SessionState::default();
        sess.start_session(VoiceMode::Interview).unwrap();
        let out = sess
            .prepare_context_injection(
                "Ask candidate bob@example.com about Raft consensus.",
                ProviderId::OpenAiRealtime,
                &vault,
                &limits,
            )
            .unwrap();
        assert!(!out.contains("bob@example.com"));
        assert!(out.contains("[REDACTED_EMAIL]"));

        // Immediate second injection must be rate-limited by 20-frame cooldown.
        assert!(
            sess.prepare_context_injection(
                "Follow up",
                ProviderId::OpenAiRealtime,
                &vault,
                &limits
            )
            .is_err()
        );
        let _ = std::fs::remove_file(&path);
    }
}
