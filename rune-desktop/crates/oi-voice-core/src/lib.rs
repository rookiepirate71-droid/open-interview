#![forbid(unsafe_code)]
//! 6-mode locked voice harness, Study Container grounding, explicit session lifecycle,
//! monotonic frame-TTL context-span expiration, admission guards, verification honesty policy,
//! and live bridge to `voice_app/server.py`.

use oi_hardware::AdmissionLimits;
use oi_vault::{AuthorizationDecision, ByokVault, ProviderId, redact_for_cloud_prompt};
use serde::{Deserialize, Serialize};
use std::time::Duration;

pub mod live;

/// Default monotonic frame TTL for injected context spans (100 frames = 8.0 s at 80 ms/frame).
pub const DEFAULT_CONTEXT_SPAN_TTL_FRAMES: u64 = 100;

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

/// Explicit voice session lifecycle state machine.
///
/// Legal transitions:
/// - `Idle -> Active` (`start_session`)
/// - `Active -> Draining` (`begin_drain`)
/// - `Active -> Closed` (`close_session` / `stop_session`)
/// - `Draining -> Closed` (`close_session` / `stop_session`)
/// - `Closed -> Idle` (`reset_to_idle`)
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SessionLifecycle {
    Idle,
    Active,
    Draining,
    Closed,
}

impl SessionLifecycle {
    pub const fn can_transition_to(self, next: SessionLifecycle) -> bool {
        matches!(
            (self, next),
            (Self::Idle, Self::Active)
                | (Self::Active, Self::Draining)
                | (Self::Active, Self::Closed)
                | (Self::Draining, Self::Closed)
                | (Self::Closed, Self::Idle)
        )
    }

    pub const fn accepts_context_injection(self) -> bool {
        matches!(self, Self::Active)
    }

    pub const fn is_mode_locked_state(self) -> bool {
        matches!(self, Self::Active | Self::Draining)
    }
}

/// A single injected context span bounded by a strictly monotonic frame clock.
/// Spans with `current_frame >= expires_at_frame` are pruned automatically so stale
/// context cannot leak across turns.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContextSpan {
    pub id: u64,
    pub turn_index: u64,
    pub text: String,
    pub created_at_frame: u64,
    pub ttl_frames: u64,
    pub expires_at_frame: u64,
}

impl ContextSpan {
    pub const fn is_expired_at(&self, frame: u64) -> bool {
        frame >= self.expires_at_frame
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

/// Observable model state-of-mind derived strictly from real session lifecycle and
/// runtime harness events (never driven by a cosmetic timer).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AgentMindState {
    Idle,
    Listening,
    Thinking,
    Speaking,
    BargeIn,
    Citing,
}

/// Normalized Moon / Ripple / Drape geometry blend weights driving the single living Agent Orb.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct OrbBlendWeights {
    pub moon: f32,
    pub ripple: f32,
    pub drape: f32,
}

impl AgentMindState {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Listening => "listening",
            Self::Thinking => "thinking",
            Self::Speaking => "speaking",
            Self::BargeIn => "barge_in",
            Self::Citing => "citing",
        }
    }

    pub const fn title(self) -> &'static str {
        match self {
            Self::Idle => "Idle",
            Self::Listening => "Listening",
            Self::Thinking => "Thinking",
            Self::Speaking => "Speaking",
            Self::BargeIn => "Barge-In",
            Self::Citing => "Citing",
        }
    }

    pub const fn orb_weights(self) -> OrbBlendWeights {
        match self {
            Self::Idle => OrbBlendWeights {
                moon: 0.86,
                ripple: 0.04,
                drape: 0.10,
            },
            Self::Listening => OrbBlendWeights {
                moon: 0.22,
                ripple: 0.72,
                drape: 0.06,
            },
            Self::Thinking => OrbBlendWeights {
                moon: 0.18,
                ripple: 0.22,
                drape: 0.60,
            },
            Self::Speaking => OrbBlendWeights {
                moon: 0.10,
                ripple: 0.52,
                drape: 0.38,
            },
            Self::BargeIn => OrbBlendWeights {
                moon: 0.05,
                ripple: 0.88,
                drape: 0.07,
            },
            Self::Citing => OrbBlendWeights {
                moon: 0.62,
                ripple: 0.12,
                drape: 0.26,
            },
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionState {
    pub mode: VoiceMode,
    pub lifecycle: SessionLifecycle,
    pub mind_state: AgentMindState,
    pub session_active: bool,
    pub mode_locked: bool,
    pub context_version: u64,
    pub current_frame: u64,
    pub turn_index: u64,
    pub frames_since_last_injection: u32,
    pub active_context_spans: Vec<ContextSpan>,
    pub pruned_span_count: u64,
    pub refusal_events: Vec<String>,
    pub study_sources: Vec<StudySourceDoc>,
    pub verification: VerificationGuard,
    next_span_id: u64,
}

impl Default for SessionState {
    fn default() -> Self {
        Self {
            mode: VoiceMode::Interview,
            lifecycle: SessionLifecycle::Idle,
            mind_state: AgentMindState::Idle,
            session_active: false,
            mode_locked: true,
            context_version: 0,
            current_frame: 0,
            turn_index: 0,
            frames_since_last_injection: 20,
            active_context_spans: Vec::new(),
            pruned_span_count: 0,
            refusal_events: Vec::new(),
            study_sources: vec![StudySourceDoc {
                title: "Distributed Systems Notes.md".to_string(),
                excerpt: "Raft leader election uses randomized election timeouts (150-300 ms) to prevent split votes.".to_string(),
            }],
            verification: VerificationGuard::default(),
            next_span_id: 1,
        }
    }
}

impl SessionState {
    /// Transitions `Idle -> Active` and locks the selected voice mode.
    pub fn start_session(&mut self, mode: VoiceMode) -> Result<(), String> {
        if !self.lifecycle.can_transition_to(SessionLifecycle::Active) {
            return Err(format!(
                "Invalid lifecycle transition {:?} -> Active; close and reset to Idle first.",
                self.lifecycle
            ));
        }
        if mode == VoiceMode::Study && self.study_sources.is_empty() {
            return Err(
                "Study Mode requires at least one source document in StudyContainer.".to_string(),
            );
        }
        self.mode = mode;
        self.lifecycle = SessionLifecycle::Active;
        self.mind_state = AgentMindState::Listening;
        self.session_active = true;
        self.mode_locked = true;
        self.context_version = self.context_version.saturating_add(1);
        self.frames_since_last_injection = 20;
        self.active_context_spans.clear();
        self.verification = VerificationGuard::default();
        Ok(())
    }

    /// Transitions `Active -> Draining`. Blocks new context injections while keeping mode-lock
    /// active until pending frames finish draining and `close_session` is called.
    pub fn begin_drain(&mut self) -> Result<(), String> {
        if !self.lifecycle.can_transition_to(SessionLifecycle::Draining) {
            return Err(format!(
                "Invalid lifecycle transition {:?} -> Draining (session must be Active).",
                self.lifecycle
            ));
        }
        self.lifecycle = SessionLifecycle::Draining;
        self.mind_state = AgentMindState::Citing;
        self.session_active = false;
        self.prune_expired_spans();
        self.context_version = self.context_version.saturating_add(1);
        Ok(())
    }

    /// Transitions `Active | Draining -> Closed`, immediately purging all remaining context spans
    /// so no state can leak past session closure.
    pub fn close_session(&mut self) -> Result<usize, String> {
        if !self.lifecycle.can_transition_to(SessionLifecycle::Closed) {
            return Err(format!(
                "Invalid lifecycle transition {:?} -> Closed (session must be Active or Draining).",
                self.lifecycle
            ));
        }
        self.lifecycle = SessionLifecycle::Closed;
        self.mind_state = AgentMindState::Idle;
        self.session_active = false;
        let purged = self.active_context_spans.len();
        self.active_context_spans.clear();
        self.pruned_span_count = self.pruned_span_count.saturating_add(purged as u64);
        self.context_version = self.context_version.saturating_add(1);
        Ok(purged)
    }

    /// Explicitly resets a `Closed` session back to `Idle` while preserving the monotonic frame
    /// clock and advancing `turn_index` so previous-session spans can never revive.
    pub fn reset_to_idle(&mut self) -> Result<(), String> {
        if !self.lifecycle.can_transition_to(SessionLifecycle::Idle) {
            return Err(format!(
                "Invalid lifecycle transition {:?} -> Idle (session must be Closed first).",
                self.lifecycle
            ));
        }
        self.lifecycle = SessionLifecycle::Idle;
        self.mind_state = AgentMindState::Idle;
        self.session_active = false;
        self.active_context_spans.clear();
        self.verification = VerificationGuard::default();
        self.turn_index = self.turn_index.saturating_add(1);
        self.context_version = self.context_version.saturating_add(1);
        Ok(())
    }

    /// Records a real barge-in interruption while the session is `Active`.
    pub fn record_barge_in(&mut self) -> Result<AgentMindState, String> {
        if self.lifecycle != SessionLifecycle::Active {
            return Err(format!(
                "Barge-in ignored in {:?} lifecycle state (session must be Active).",
                self.lifecycle
            ));
        }
        self.mind_state = AgentMindState::BargeIn;
        self.context_version = self.context_version.saturating_add(1);
        Ok(self.mind_state)
    }

    /// Records active agent audio output generation while the session is `Active`.
    pub fn record_agent_speaking(&mut self) -> Result<AgentMindState, String> {
        if self.lifecycle != SessionLifecycle::Active {
            return Err(format!(
                "Speaking transition ignored in {:?} lifecycle state (session must be Active).",
                self.lifecycle
            ));
        }
        self.mind_state = AgentMindState::Speaking;
        Ok(self.mind_state)
    }

    /// Records return to active user listening while the session is `Active`.
    pub fn record_listening(&mut self) -> Result<AgentMindState, String> {
        if self.lifecycle != SessionLifecycle::Active {
            return Err(format!(
                "Listening transition ignored in {:?} lifecycle state (session must be Active).",
                self.lifecycle
            ));
        }
        self.mind_state = AgentMindState::Listening;
        Ok(self.mind_state)
    }

    /// Returns the current live `AgentMindState` and corresponding Moon/Ripple/Drape orb weights.
    pub const fn mind_state_and_weights(&self) -> (AgentMindState, OrbBlendWeights) {
        (self.mind_state, self.mind_state.orb_weights())
    }

    /// Convenience stop transition used by UI controls: closes an `Active` or `Draining` session
    /// and purges all active context spans.
    pub fn stop_session(&mut self) {
        if self.lifecycle.can_transition_to(SessionLifecycle::Closed) {
            let _ = self.close_session();
        } else {
            self.session_active = false;
            self.active_context_spans.clear();
        }
    }

    /// Prevents silent mode drift while a session is locked in `Active` or `Draining` states.
    pub fn request_mode_switch(&mut self, next: VoiceMode) -> Result<(), String> {
        if self.lifecycle.is_mode_locked_state() && self.mode_locked && next != self.mode {
            let msg = format!(
                "Mode-lock prevented drift from {} to {} during {:?} session; close session first.",
                self.mode.title(),
                next.title(),
                self.lifecycle
            );
            self.refusal_events.push(msg.clone());
            return Err(msg);
        }
        self.mode = next;
        Ok(())
    }

    /// Advances the strictly monotonic frame clock by `delta_frames`, updates injection cooldown,
    /// and automatically prunes expired context spans.
    pub fn advance_frames(&mut self, delta_frames: u64) -> usize {
        self.current_frame = self.current_frame.saturating_add(delta_frames);
        let cooldown_delta = delta_frames.min(u32::MAX as u64) as u32;
        self.frames_since_last_injection = self
            .frames_since_last_injection
            .saturating_add(cooldown_delta);
        self.prune_expired_spans()
    }

    /// Advances the frame clock to an explicit monotonic target frame.
    /// Rejects non-monotonic regressions (`frame < current_frame`) so expired spans cannot revive.
    pub fn set_monotonic_frame(&mut self, frame: u64) -> Result<usize, String> {
        if frame < self.current_frame {
            return Err(format!(
                "Non-monotonic frame regression rejected: {frame} < {}",
                self.current_frame
            ));
        }
        Ok(self.advance_frames(frame - self.current_frame))
    }

    /// Advances to the next turn after `elapsed_frames` and prunes all expired context spans so
    /// expired instructions cannot leak into the new turn.
    pub fn advance_turn(&mut self, elapsed_frames: u64) -> usize {
        let pruned = self.advance_frames(elapsed_frames);
        self.turn_index = self.turn_index.saturating_add(1);
        pruned
    }

    /// Removes all context spans whose `expires_at_frame <= current_frame` (or all spans when
    /// the session is `Idle` or `Closed`).
    pub fn prune_expired_spans(&mut self) -> usize {
        let before = self.active_context_spans.len();
        if matches!(
            self.lifecycle,
            SessionLifecycle::Idle | SessionLifecycle::Closed
        ) {
            self.active_context_spans.clear();
        } else {
            let now = self.current_frame;
            self.active_context_spans
                .retain(|span| !span.is_expired_at(now));
        }
        let removed = before.saturating_sub(self.active_context_spans.len());
        if removed > 0 {
            self.pruned_span_count = self.pruned_span_count.saturating_add(removed as u64);
            self.context_version = self.context_version.saturating_add(1);
        }
        removed
    }

    /// Returns only currently live, unexpired context spans (never emits expired or closed spans).
    pub fn active_spans(&self) -> Vec<&ContextSpan> {
        if matches!(
            self.lifecycle,
            SessionLifecycle::Idle | SessionLifecycle::Closed
        ) {
            return Vec::new();
        }
        self.active_context_spans
            .iter()
            .filter(|span| !span.is_expired_at(self.current_frame))
            .collect()
    }

    /// Validates a context injection against lifecycle state (`Active` only), hardware admission
    /// limits (>=20 frame cooldown), and cloud PII redaction, recording a monotonic TTL span.
    pub fn prepare_context_injection(
        &mut self,
        raw_instruction: &str,
        provider: ProviderId,
        vault: &ByokVault,
        limits: &AdmissionLimits,
    ) -> Result<String, String> {
        let span = self.prepare_context_injection_with_ttl(
            raw_instruction,
            provider,
            vault,
            limits,
            DEFAULT_CONTEXT_SPAN_TTL_FRAMES,
        )?;
        Ok(span.text)
    }

    /// Validates and records a context span with an explicit monotonic `ttl_frames` expiration.
    pub fn prepare_context_injection_with_ttl(
        &mut self,
        raw_instruction: &str,
        provider: ProviderId,
        vault: &ByokVault,
        limits: &AdmissionLimits,
        ttl_frames: u64,
    ) -> Result<ContextSpan, String> {
        if !self.lifecycle.accepts_context_injection() {
            return Err(format!(
                "Context injection rejected in {:?} lifecycle state (session must be Active).",
                self.lifecycle
            ));
        }
        if ttl_frames == 0 {
            return Err("Context span ttl_frames must be >= 1.".to_string());
        }
        self.prune_expired_spans();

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

        let span = ContextSpan {
            id: self.next_span_id,
            turn_index: self.turn_index,
            text: sanitized,
            created_at_frame: self.current_frame,
            ttl_frames,
            expires_at_frame: self.current_frame.saturating_add(ttl_frames),
        };
        self.next_span_id = self.next_span_id.saturating_add(1);
        self.active_context_spans.push(span.clone());
        self.frames_since_last_injection = 0;
        self.context_version = self.context_version.saturating_add(1);
        self.mind_state = if self.mode == VoiceMode::Study {
            AgentMindState::Citing
        } else {
            AgentMindState::Thinking
        };
        Ok(span)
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

    fn test_limits() -> AdmissionLimits {
        AdmissionLimits {
            max_audio_workers_per_process: 4,
            capture_queue_ms: 160,
            max_concurrent_duplex_streams: 1,
            min_injection_cooldown_frames: 20,
            ollama_allowed_without_vram: true,
        }
    }

    #[test]
    fn mode_lock_blocks_mid_session_drift_and_requires_study_sources() {
        let mut sess = SessionState::default();
        assert_eq!(sess.lifecycle, SessionLifecycle::Idle);
        sess.start_session(VoiceMode::Interview).unwrap();
        assert_eq!(sess.lifecycle, SessionLifecycle::Active);
        assert!(
            sess.request_mode_switch(VoiceMode::FreeConversation)
                .is_err()
        );
        assert_eq!(sess.mode, VoiceMode::Interview);
        assert_eq!(sess.refusal_events.len(), 1);

        sess.stop_session();
        assert_eq!(sess.lifecycle, SessionLifecycle::Closed);
        assert!(sess.request_mode_switch(VoiceMode::Study).is_ok());

        sess.reset_to_idle().unwrap();
        assert_eq!(sess.lifecycle, SessionLifecycle::Idle);
        sess.study_sources.clear();
        assert!(sess.start_session(VoiceMode::Study).is_err());
    }

    #[test]
    fn session_lifecycle_enforces_valid_transitions_and_blocks_draining_or_closed_injections() {
        let path = std::env::temp_dir().join(format!("oi_vc_life_{}.json", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let vault = ByokVault::load_or_create(path.clone());
        let limits = test_limits();

        let mut sess = SessionState::default();
        assert_eq!(sess.lifecycle, SessionLifecycle::Idle);

        // Forbidden transitions from Idle.
        assert!(sess.begin_drain().is_err());
        assert!(sess.close_session().is_err());
        assert!(sess.reset_to_idle().is_err());
        assert!(
            sess.prepare_context_injection("nope", ProviderId::LocalOllama, &vault, &limits)
                .is_err()
        );

        // Idle -> Active.
        sess.start_session(VoiceMode::Interview).unwrap();
        assert_eq!(sess.lifecycle, SessionLifecycle::Active);
        assert!(sess.session_active);

        // Cannot double-start or reset directly from Active.
        assert!(sess.start_session(VoiceMode::Interview).is_err());
        assert!(sess.reset_to_idle().is_err());

        // Inject a span while Active.
        let span = sess
            .prepare_context_injection_with_ttl(
                "Ask follow-up on consensus safety.",
                ProviderId::LocalOllama,
                &vault,
                &limits,
                50,
            )
            .unwrap();
        assert_eq!(span.expires_at_frame, 50);
        assert_eq!(sess.active_spans().len(), 1);

        // Active -> Draining: blocks new injections and keeps mode lock active.
        sess.begin_drain().unwrap();
        assert_eq!(sess.lifecycle, SessionLifecycle::Draining);
        assert!(!sess.session_active);
        assert!(sess.begin_drain().is_err());
        assert!(sess.start_session(VoiceMode::Interview).is_err());
        assert!(sess.reset_to_idle().is_err());
        assert!(sess.request_mode_switch(VoiceMode::Language).is_err());
        assert!(
            sess.prepare_context_injection(
                "late injection",
                ProviderId::LocalOllama,
                &vault,
                &limits
            )
            .is_err()
        );
        // Existing unexpired span remains observable while draining until TTL expires or close.
        assert_eq!(sess.active_spans().len(), 1);

        // Advance frames past TTL during Draining: span expires and prunes automatically.
        assert_eq!(sess.advance_frames(50), 1);
        assert!(sess.active_spans().is_empty());

        // Draining -> Closed after all spans drained.
        let purged = sess.close_session().unwrap();
        assert_eq!(purged, 0);
        assert_eq!(sess.lifecycle, SessionLifecycle::Closed);
        assert!(sess.active_spans().is_empty());
        assert!(sess.active_context_spans.is_empty());
        assert!(sess.close_session().is_err());
        assert!(sess.begin_drain().is_err());
        assert!(sess.start_session(VoiceMode::Interview).is_err());
        assert!(
            sess.prepare_context_injection(
                "post-close injection",
                ProviderId::LocalOllama,
                &vault,
                &limits
            )
            .is_err()
        );

        // Closed -> Idle -> Active: also verify close_session immediately purges unexpired spans.
        sess.advance_frames(10);
        let frame_before_reset = sess.current_frame;
        sess.reset_to_idle().unwrap();
        assert_eq!(sess.lifecycle, SessionLifecycle::Idle);
        assert_eq!(sess.current_frame, frame_before_reset);
        sess.start_session(VoiceMode::FreeConversation).unwrap();
        assert_eq!(sess.lifecycle, SessionLifecycle::Active);
        assert!(sess.active_spans().is_empty());

        let _unexpired = sess
            .prepare_context_injection_with_ttl(
                "Unexpired span purged on direct close.",
                ProviderId::LocalOllama,
                &vault,
                &limits,
                200,
            )
            .unwrap();
        assert_eq!(sess.active_spans().len(), 1);
        assert_eq!(sess.close_session().unwrap(), 1);
        assert!(sess.active_spans().is_empty());

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn monotonic_context_span_expiration_prunes_and_prevents_cross_turn_leakage() {
        let path = std::env::temp_dir().join(format!("oi_vc_ttl_{}.json", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let vault = ByokVault::load_or_create(path.clone());
        let limits = test_limits();

        let mut sess = SessionState::default();
        sess.start_session(VoiceMode::Interview).unwrap();

        // Zero TTL rejected fail-closed.
        assert!(
            sess.prepare_context_injection_with_ttl(
                "invalid zero ttl",
                ProviderId::LocalOllama,
                &vault,
                &limits,
                0,
            )
            .is_err()
        );

        // Turn 0, frame 0: short-lived span expires at frame 25.
        let short_span = sess
            .prepare_context_injection_with_ttl(
                "Turn 0 probe: ask about Raft log replication.",
                ProviderId::LocalOllama,
                &vault,
                &limits,
                25,
            )
            .unwrap();
        assert_eq!(short_span.created_at_frame, 0);
        assert_eq!(short_span.expires_at_frame, 25);
        assert_eq!(short_span.turn_index, 0);

        // Advance 20 frames (frame 20): cooldown satisfied, short_span still alive (20 < 25).
        assert_eq!(sess.advance_frames(20), 0);
        assert_eq!(sess.current_frame, 20);
        assert_eq!(sess.active_spans().len(), 1);

        // Non-monotonic frame regression must fail closed so expired spans can never revive.
        assert!(sess.set_monotonic_frame(10).is_err());
        assert_eq!(sess.current_frame, 20);

        // Inject a longer span at frame 20 with TTL 40 (expires at frame 60).
        let long_span = sess
            .prepare_context_injection_with_ttl(
                "Persistent rubric note for turn 1.",
                ProviderId::LocalOllama,
                &vault,
                &limits,
                40,
            )
            .unwrap();
        assert_eq!(long_span.created_at_frame, 20);
        assert_eq!(long_span.expires_at_frame, 60);
        assert_eq!(sess.active_spans().len(), 2);

        // Advance into turn 1 by 5 frames (frame 25): short_span expires and prunes automatically!
        let pruned = sess.advance_turn(5);
        assert_eq!(pruned, 1);
        assert_eq!(sess.current_frame, 25);
        assert_eq!(sess.turn_index, 1);
        assert_eq!(sess.pruned_span_count, 1);
        let live_turn_1 = sess.active_spans();
        assert_eq!(live_turn_1.len(), 1);
        assert_eq!(live_turn_1[0].id, long_span.id);
        assert!(
            !live_turn_1
                .iter()
                .any(|s| s.text.contains("Raft log replication")),
            "expired turn-0 span must not leak into turn 1"
        );

        // Attempting to rewind frame clock below 25 fails closed.
        assert!(sess.set_monotonic_frame(24).is_err());

        // Advance monotonically to frame 60: long_span expires and prunes too.
        assert_eq!(sess.set_monotonic_frame(60).unwrap(), 1);
        assert!(sess.active_spans().is_empty());
        assert!(sess.active_context_spans.is_empty());
        assert_eq!(sess.pruned_span_count, 2);

        let _ = std::fs::remove_file(&path);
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

        let limits = test_limits();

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

    #[test]
    fn real_session_transitions_drive_agent_mind_state_without_timer() {
        let path = std::env::temp_dir().join(format!("oi_mind_test_{}.json", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let vault = ByokVault::load_or_create(path.clone());
        let limits = test_limits();

        let mut sess = SessionState::default();
        assert_eq!(sess.mind_state, AgentMindState::Idle);
        assert!(sess.record_barge_in().is_err());

        // Start session -> Listening (Ripple-dominant)
        sess.start_session(VoiceMode::Interview).unwrap();
        let (st, w) = sess.mind_state_and_weights();
        assert_eq!(st, AgentMindState::Listening);
        assert!((w.moon + w.ripple + w.drape - 1.0).abs() < 1e-5);
        assert!(w.ripple > w.moon);

        // Context injection -> Thinking (Drape-dominant)
        sess.prepare_context_injection(
            "Probe latency tail after NF4 swap.",
            ProviderId::LocalOllama,
            &vault,
            &limits,
        )
        .unwrap();
        let (st, w) = sess.mind_state_and_weights();
        assert_eq!(st, AgentMindState::Thinking);
        assert!(w.drape > w.moon);

        // Agent audio output -> Speaking
        assert_eq!(
            sess.record_agent_speaking().unwrap(),
            AgentMindState::Speaking
        );

        // Interruption -> BargeIn
        assert_eq!(sess.record_barge_in().unwrap(), AgentMindState::BargeIn);
        assert!(sess.mind_state.orb_weights().ripple > 0.8);

        // Drain -> Citing, Close -> Idle
        sess.begin_drain().unwrap();
        assert_eq!(sess.mind_state, AgentMindState::Citing);
        sess.close_session().unwrap();
        assert_eq!(sess.mind_state, AgentMindState::Idle);

        // Study mode context injection maps directly to Citing
        sess.reset_to_idle().unwrap();
        sess.start_session(VoiceMode::Study).unwrap();
        sess.prepare_context_injection(
            "Cite Raft timeout notes.",
            ProviderId::LocalOllama,
            &vault,
            &limits,
        )
        .unwrap();
        assert_eq!(sess.mind_state, AgentMindState::Citing);
        let _ = std::fs::remove_file(&path);
    }
}
