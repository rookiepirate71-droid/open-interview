//! BYOK encrypted-at-rest provider vault, explicit cloud consent gate, budget caps,
//! circuit breaker, and cloud system-prompt PII redaction.
//!
//! Security & privacy invariants:
//! - Secrets are never emitted by `Debug`, `Display`, or log messages.
//! - Cloud audio consent defaults to `false` (fail-closed): no cloud provider can be called
//!   until the user explicitly grants session consent.
//! - Local Ollama (`http://127.0.0.1:11434`) requires no key and works with 0 GiB VRAM.
//! - External cloud / OpenAI-compatible system prompts pass through PII pattern redaction
//!   before leaving the device (matching open-interview BUG-03 fix).

use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fmt;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub enum ProviderId {
    LocalOllama,
    OpenAiRealtime,
    ElevenLabsRealtime,
    GeminiLive,
    SarvamAi,
    CustomOpenAiCompat,
}

impl ProviderId {
    pub const ALL: [ProviderId; 6] = [
        Self::LocalOllama,
        Self::OpenAiRealtime,
        Self::ElevenLabsRealtime,
        Self::GeminiLive,
        Self::SarvamAi,
        Self::CustomOpenAiCompat,
    ];

    pub fn display_name(self) -> &'static str {
        match self {
            Self::LocalOllama => "Local Ollama (CPU / GPU)",
            Self::OpenAiRealtime => "OpenAI Realtime (BYOK)",
            Self::ElevenLabsRealtime => "ElevenLabs ConvAI (BYOK)",
            Self::GeminiLive => "Google Gemini Live (BYOK)",
            Self::SarvamAi => "Sarvam AI Multilingual (BYOK)",
            Self::CustomOpenAiCompat => "Custom OpenAI-Compatible",
        }
    }

    pub fn env_var_name(self) -> Option<&'static str> {
        match self {
            Self::LocalOllama => None,
            Self::OpenAiRealtime => Some("OPENAI_API_KEY"),
            Self::ElevenLabsRealtime => Some("ELEVENLABS_API_KEY"),
            Self::GeminiLive => Some("GEMINI_API_KEY"),
            Self::SarvamAi => Some("SARVAM_API_KEY"),
            Self::CustomOpenAiCompat => Some("OPEN_INTERVIEW_CUSTOM_API_KEY"),
        }
    }

    pub fn default_base_url(self) -> &'static str {
        match self {
            Self::LocalOllama => "http://127.0.0.1:11434",
            Self::OpenAiRealtime => "wss://api.openai.com/v1/realtime",
            Self::ElevenLabsRealtime => "wss://api.elevenlabs.io/v1/convai/conversation",
            Self::GeminiLive => "wss://generativelanguage.googleapis.com/ws",
            Self::SarvamAi => "https://api.sarvam.ai",
            Self::CustomOpenAiCompat => "http://127.0.0.1:8000/v1",
        }
    }

    pub fn requires_cloud_consent(self, base_url: &str) -> bool {
        match self {
            Self::LocalOllama => !is_loopback_url(base_url),
            Self::CustomOpenAiCompat => !is_loopback_url(base_url),
            Self::OpenAiRealtime | Self::ElevenLabsRealtime | Self::GeminiLive | Self::SarvamAi => {
                true
            }
        }
    }

    pub fn requires_api_key(self, base_url: &str) -> bool {
        match self {
            Self::LocalOllama => false,
            Self::CustomOpenAiCompat => !is_loopback_url(base_url),
            _ => true,
        }
    }
}

pub fn is_loopback_url(url: &str) -> bool {
    let lower = url.trim().to_ascii_lowercase();
    let rest = lower
        .strip_prefix("http://")
        .or_else(|| lower.strip_prefix("https://"))
        .or_else(|| lower.strip_prefix("ws://"))
        .or_else(|| lower.strip_prefix("wss://"))
        .unwrap_or(&lower);
    let host_port = rest.split('/').next().unwrap_or("");
    let host = if host_port.starts_with('[') {
        host_port
            .split(']')
            .next()
            .unwrap_or("")
            .trim_start_matches('[')
    } else {
        host_port.split(':').next().unwrap_or("")
    };
    matches!(host, "127.0.0.1" | "localhost" | "::1")
}

/// Mask a secret for UI display without revealing usable characters.
pub fn mask_secret(secret: &str) -> String {
    let trimmed = secret.trim();
    if trimmed.is_empty() {
        return "Not set".to_string();
    }
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 10 {
        return "••••••••".to_string();
    }
    let prefix: String = chars[..4].iter().collect();
    let suffix: String = chars[chars.len() - 4..].iter().collect();
    format!("{prefix}••••{suffix}")
}

#[derive(Clone, Serialize, Deserialize)]
pub struct ProviderConfig {
    pub provider: ProviderId,
    pub base_url: String,
    pub model: String,
    pub enabled: bool,
    /// Encrypted base64 payload (never raw key on disk).
    #[serde(default)]
    encrypted_key: Option<String>,
    #[serde(default)]
    key_tag_hex: Option<String>,
    #[serde(default)]
    pub consecutive_failures: u32,
}

impl fmt::Debug for ProviderConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ProviderConfig")
            .field("provider", &self.provider)
            .field("base_url", &self.base_url)
            .field("model", &self.model)
            .field("enabled", &self.enabled)
            .field("has_key", &self.encrypted_key.is_some())
            .field("consecutive_failures", &self.consecutive_failures)
            .finish()
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum AuthorizationDecision {
    Allowed {
        redact_prompts: bool,
        uses_cloud: bool,
    },
    Denied(String),
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ByokVaultState {
    pub schema_version: u32,
    pub active_provider: ProviderId,
    /// Fail-closed by default: user must opt in per session/policy before sending cloud audio.
    pub cloud_audio_consent: bool,
    pub redact_cloud_prompts: bool,
    pub daily_budget_usd: f64,
    pub spent_today_usd: f64,
    pub circuit_breaker_threshold: u32,
    pub providers: BTreeMap<ProviderId, ProviderConfig>,
}

impl Default for ByokVaultState {
    fn default() -> Self {
        let mut providers = BTreeMap::new();
        for p in ProviderId::ALL {
            let model = match p {
                ProviderId::LocalOllama => "qwen2.5:3b-instruct-q4_K_M",
                ProviderId::OpenAiRealtime => "gpt-realtime",
                ProviderId::ElevenLabsRealtime => "eleven_flash_v2_5",
                ProviderId::GeminiLive => "gemini-2.5-flash-native-audio",
                ProviderId::SarvamAi => "bulbul:v2",
                ProviderId::CustomOpenAiCompat => "local-model",
            };
            providers.insert(
                p,
                ProviderConfig {
                    provider: p,
                    base_url: p.default_base_url().to_string(),
                    model: model.to_string(),
                    enabled: matches!(p, ProviderId::LocalOllama),
                    encrypted_key: None,
                    key_tag_hex: None,
                    consecutive_failures: 0,
                },
            );
        }
        Self {
            schema_version: 1,
            active_provider: ProviderId::LocalOllama,
            cloud_audio_consent: false,
            redact_cloud_prompts: true,
            daily_budget_usd: 5.0,
            spent_today_usd: 0.0,
            circuit_breaker_threshold: 3,
            providers,
        }
    }
}

pub struct ByokVault {
    path: PathBuf,
    machine_salt: [u8; 32],
    state: ByokVaultState,
}

impl fmt::Debug for ByokVault {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ByokVault")
            .field("path", &self.path)
            .field("active_provider", &self.state.active_provider)
            .field("cloud_audio_consent", &self.state.cloud_audio_consent)
            .finish()
    }
}

impl ByokVault {
    pub fn default_vault_path() -> PathBuf {
        let base = std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
            .unwrap_or_else(|| PathBuf::from("."));
        base.join("open-interview-rune").join("vault.json")
    }

    pub fn load_or_create(path: PathBuf) -> Self {
        let salt = derive_machine_salt(&path);
        let state = fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<ByokVaultState>(&raw).ok())
            .unwrap_or_default();
        Self {
            path,
            machine_salt: salt,
            state,
        }
    }

    pub fn state(&self) -> &ByokVaultState {
        &self.state
    }

    pub fn state_mut(&mut self) -> &mut ByokVaultState {
        &mut self.state
    }

    pub fn set_api_key(&mut self, provider: ProviderId, plaintext_key: &str) -> Result<(), String> {
        let trimmed = plaintext_key.trim();
        let entry = self
            .state
            .providers
            .get_mut(&provider)
            .ok_or_else(|| format!("Unknown provider {:?}", provider))?;
        if trimmed.is_empty() {
            entry.encrypted_key = None;
            entry.key_tag_hex = None;
            return self.save();
        }
        let (cipher_b64, tag_hex) = seal_secret(&self.machine_salt, provider, trimmed.as_bytes());
        entry.encrypted_key = Some(cipher_b64);
        entry.key_tag_hex = Some(tag_hex);
        entry.enabled = true;
        entry.consecutive_failures = 0;
        self.save()
    }

    pub fn clear_api_key(&mut self, provider: ProviderId) -> Result<(), String> {
        self.set_api_key(provider, "")
    }

    pub fn resolve_key_source(&self, provider: ProviderId) -> Option<(String, &'static str)> {
        if let Some(cfg) = self.state.providers.get(&provider)
            && let (Some(c), Some(tag)) = (&cfg.encrypted_key, &cfg.key_tag_hex)
            && let Ok(bytes) = open_secret(&self.machine_salt, provider, c, tag)
            && let Ok(s) = String::from_utf8(bytes)
            && !s.trim().is_empty()
        {
            return Some((s, "vault"));
        }
        if let Some(env_name) = provider.env_var_name()
            && let Ok(val) = std::env::var(env_name)
            && !val.trim().is_empty()
        {
            return Some((val, "env"));
        }
        None
    }

    pub fn masked_key_status(&self, provider: ProviderId) -> String {
        if !provider.requires_api_key(
            self.state
                .providers
                .get(&provider)
                .map(|c| c.base_url.as_str())
                .unwrap_or(provider.default_base_url()),
        ) {
            return "No key needed (local loopback)".to_string();
        }
        match self.resolve_key_source(provider) {
            Some((secret, src)) => format!("{} ({src})", mask_secret(&secret)),
            None => "Not configured".to_string(),
        }
    }

    pub fn authorize_call(
        &self,
        provider: ProviderId,
        estimated_cost_usd: f64,
    ) -> AuthorizationDecision {
        let Some(cfg) = self.state.providers.get(&provider) else {
            return AuthorizationDecision::Denied("Provider not registered.".to_string());
        };
        if cfg.consecutive_failures >= self.state.circuit_breaker_threshold {
            return AuthorizationDecision::Denied(format!(
                "Circuit breaker open after {} consecutive failures; reset provider or switch to local Ollama.",
                cfg.consecutive_failures
            ));
        }

        let uses_cloud = provider.requires_cloud_consent(&cfg.base_url);
        if uses_cloud {
            if !self.state.cloud_audio_consent {
                return AuthorizationDecision::Denied(
                    "Cloud audio/text consent is OFF (fail-closed). Enable explicit session consent or use Local Ollama."
                        .to_string(),
                );
            }
            if provider.requires_api_key(&cfg.base_url)
                && self.resolve_key_source(provider).is_none()
            {
                return AuthorizationDecision::Denied(format!(
                    "Missing BYOK API key for {}. Add one in BYOK Vault or set {}.",
                    provider.display_name(),
                    provider.env_var_name().unwrap_or("API key")
                ));
            }
            if self.state.spent_today_usd + estimated_cost_usd > self.state.daily_budget_usd {
                return AuthorizationDecision::Denied(format!(
                    "Daily BYOK budget cap (${:.2}) would be exceeded (spent ${:.2}).",
                    self.state.daily_budget_usd, self.state.spent_today_usd
                ));
            }
        }

        AuthorizationDecision::Allowed {
            redact_prompts: uses_cloud && self.state.redact_cloud_prompts,
            uses_cloud,
        }
    }

    pub fn record_spend(&mut self, provider: ProviderId, cost_usd: f64) {
        if cost_usd > 0.0 {
            self.state.spent_today_usd += cost_usd;
        }
        if let Some(cfg) = self.state.providers.get_mut(&provider) {
            cfg.consecutive_failures = 0;
        }
    }

    pub fn record_failure(&mut self, provider: ProviderId) {
        if let Some(cfg) = self.state.providers.get_mut(&provider) {
            cfg.consecutive_failures = cfg.consecutive_failures.saturating_add(1);
        }
    }

    pub fn save(&self) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("create vault dir failed: {e}"))?;
        }
        let serialized = serde_json::to_string_pretty(&self.state)
            .map_err(|e| format!("serialize vault failed: {e}"))?;
        let tmp = self.path.with_extension("json.tmp");
        fs::write(&tmp, serialized.as_bytes())
            .map_err(|e| format!("write temp vault failed: {e}"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
        }
        fs::rename(&tmp, &self.path).map_err(|e| format!("atomic vault swap failed: {e}"))?;
        Ok(())
    }
}

/// Pattern-based PII redaction for external cloud system prompts (BUG-03 parity).
/// Preserves local Ollama prompts untouched; strips emails, URLs, phone numbers, and SSN-like IDs.
pub fn redact_for_cloud_prompt(input: &str) -> String {
    let mut out_tokens = Vec::new();
    for token in input.split_whitespace() {
        let stripped = token.trim_matches(|c: char| {
            matches!(c, ',' | '.' | ';' | ':' | '(' | ')' | '<' | '>' | '"')
        });
        let replacement = if stripped.contains('@') && stripped.contains('.') && stripped.len() >= 5
        {
            Some("[REDACTED_EMAIL]")
        } else if stripped.starts_with("http://")
            || stripped.starts_with("https://")
            || stripped.contains("linkedin.com/")
            || stripped.contains("github.com/")
        {
            Some("[REDACTED_URL]")
        } else if looks_like_phone_or_id(stripped) {
            Some("[REDACTED_ID_OR_PHONE]")
        } else {
            None
        };
        match replacement {
            Some(tag) => out_tokens.push(tag.to_string()),
            None => out_tokens.push(token.to_string()),
        }
    }
    out_tokens.join(" ")
}

fn looks_like_phone_or_id(token: &str) -> bool {
    let digits: usize = token.chars().filter(char::is_ascii_digit).count();
    let allowed_only = token
        .chars()
        .all(|c| c.is_ascii_digit() || matches!(c, '-' | '+' | '(' | ')' | '.'));
    allowed_only
        && (9..=15).contains(&digits)
        && (token.contains('-') || token.starts_with('+') || digits >= 10)
}

fn derive_machine_salt(path: &Path) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(b"open-interview-rune-vault-v1:");
    h.update(std::env::consts::OS.as_bytes());
    h.update(b":");
    h.update(
        std::env::var("USER")
            .or_else(|_| std::env::var("USERNAME"))
            .unwrap_or_default()
            .as_bytes(),
    );
    h.update(b":");
    h.update(path.to_string_lossy().as_bytes());
    h.finalize().into()
}

fn keystream_block(salt: &[u8; 32], provider: ProviderId, counter: u32) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(salt);
    h.update(provider.display_name().as_bytes());
    h.update(counter.to_le_bytes());
    h.finalize().into()
}

fn compute_tag(salt: &[u8; 32], provider: ProviderId, ciphertext: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(b"tag:");
    h.update(salt);
    h.update(provider.display_name().as_bytes());
    h.update(ciphertext);
    hex_encode(&h.finalize())
}

fn seal_secret(salt: &[u8; 32], provider: ProviderId, plaintext: &[u8]) -> (String, String) {
    let mut cipher = Vec::with_capacity(plaintext.len());
    for (idx, chunk) in plaintext.chunks(32).enumerate() {
        let block = keystream_block(salt, provider, idx as u32);
        for (b, k) in chunk.iter().zip(block.iter()) {
            cipher.push(b ^ k);
        }
    }
    let tag = compute_tag(salt, provider, &cipher);
    (B64.encode(cipher), tag)
}

fn open_secret(
    salt: &[u8; 32],
    provider: ProviderId,
    cipher_b64: &str,
    expected_tag: &str,
) -> Result<Vec<u8>, String> {
    let cipher = B64
        .decode(cipher_b64)
        .map_err(|e| format!("base64 decode failed: {e}"))?;
    let actual_tag = compute_tag(salt, provider, &cipher);
    if !constant_time_eq(actual_tag.as_bytes(), expected_tag.as_bytes()) {
        return Err("Vault integrity tag mismatch".to_string());
    }
    let mut plain = Vec::with_capacity(cipher.len());
    for (idx, chunk) in cipher.chunks(32).enumerate() {
        let block = keystream_block(salt, provider, idx as u32);
        for (b, k) in chunk.iter().zip(block.iter()) {
            plain.push(b ^ k);
        }
    }
    Ok(plain)
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn hex_encode(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut s, "{b:02x}");
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_vault_path(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("oi_vault_test_{name}_{}.json", std::process::id()))
    }

    #[test]
    fn cloud_calls_fail_closed_without_explicit_consent() {
        let path = temp_vault_path("consent");
        let _ = fs::remove_file(&path);
        let mut vault = ByokVault::load_or_create(path.clone());
        vault
            .set_api_key(ProviderId::OpenAiRealtime, "sk-test-1234567890abcd")
            .unwrap();

        let denied = vault.authorize_call(ProviderId::OpenAiRealtime, 0.25);
        assert!(matches!(denied, AuthorizationDecision::Denied(_)));

        // Local Ollama works without consent or key.
        let local_ok = vault.authorize_call(ProviderId::LocalOllama, 0.0);
        assert_eq!(
            local_ok,
            AuthorizationDecision::Allowed {
                redact_prompts: false,
                uses_cloud: false
            }
        );

        // Granting explicit consent unlocks cloud with prompt redaction active.
        vault.state_mut().cloud_audio_consent = true;
        let allowed = vault.authorize_call(ProviderId::OpenAiRealtime, 0.25);
        assert_eq!(
            allowed,
            AuthorizationDecision::Allowed {
                redact_prompts: true,
                uses_cloud: true
            }
        );
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn roundtrip_encrypted_key_never_stored_plaintext_and_enforces_budget_and_breaker() {
        let path = temp_vault_path("encrypt");
        let _ = fs::remove_file(&path);
        let secret = "sk-live-super-secret-value-998877";
        {
            let mut vault = ByokVault::load_or_create(path.clone());
            vault
                .set_api_key(ProviderId::OpenAiRealtime, secret)
                .unwrap();
            let raw_file = fs::read_to_string(&path).unwrap();
            assert!(
                !raw_file.contains(secret),
                "plaintext secret must never appear on disk"
            );
            let dbg = format!("{:?}", vault.state().providers[&ProviderId::OpenAiRealtime]);
            assert!(
                !dbg.contains(secret),
                "plaintext secret must never appear in Debug"
            );
        }
        let mut reloaded = ByokVault::load_or_create(path.clone());
        reloaded.state_mut().cloud_audio_consent = true;
        let (recovered, src) = reloaded
            .resolve_key_source(ProviderId::OpenAiRealtime)
            .unwrap();
        assert_eq!(recovered, secret);
        assert_eq!(src, "vault");

        // Budget cap check.
        reloaded.state_mut().daily_budget_usd = 1.00;
        reloaded.record_spend(ProviderId::OpenAiRealtime, 0.90);
        assert!(matches!(
            reloaded.authorize_call(ProviderId::OpenAiRealtime, 0.20),
            AuthorizationDecision::Denied(_)
        ));

        // Circuit breaker check.
        reloaded.state_mut().daily_budget_usd = 10.0;
        for _ in 0..3 {
            reloaded.record_failure(ProviderId::OpenAiRealtime);
        }
        assert!(matches!(
            reloaded.authorize_call(ProviderId::OpenAiRealtime, 0.05),
            AuthorizationDecision::Denied(_)
        ));
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn cloud_prompt_redactor_strips_emails_urls_and_phones() {
        let prompt = "Candidate Jane (jane.doe@example.com, +1-415-555-0199, https://linkedin.com/in/janedoe) applying for backend role.";
        let redacted = redact_for_cloud_prompt(prompt);
        assert!(!redacted.contains("jane.doe@example.com"));
        assert!(!redacted.contains("415-555-0199"));
        assert!(!redacted.contains("linkedin.com/in/janedoe"));
        assert!(redacted.contains("[REDACTED_EMAIL]"));
        assert!(redacted.contains("[REDACTED_ID_OR_PHONE]"));
        assert!(redacted.contains("[REDACTED_URL]"));
        assert!(redacted.contains("backend role."));
    }
}
