#![forbid(unsafe_code)]
//! BYOK encrypted-at-rest provider vault, explicit cloud consent gate, budget caps,
//! circuit breaker, and cloud system-prompt PII redaction.
//!
//! Security & privacy invariants:
//! - Secrets at rest are encrypted with ChaCha20-Poly1305 AEAD using a fresh random 96-bit
//!   per-secret nonce (`getrandom`), HKDF-SHA256 domain-separated per-provider keys bound to
//!   a per-vault random 256-bit salt, and authenticated associated data (AAD) binding the
//!   vault version, provider identity, and vault salt.
//! - Secret buffers (`SecretKey`, HKDF keys, machine key material, decrypted plaintext bytes)
//!   are wiped with `zeroize` on drop or scope exit.
//! - Secrets are never emitted by `Debug`, `Display`, or log messages.
//! - Vault files are written atomically with `0600` permissions on Unix.
//! - Cloud audio consent defaults to `false` (fail-closed): no cloud provider can be called
//!   until the user explicitly grants session consent.
//! - Local Ollama (`http://127.0.0.1:11434`) requires no key and works with 0 GiB VRAM.
//! - External cloud / OpenAI-compatible system prompts pass through PII pattern redaction
//!   before leaving the device (matching voice2voice BUG-03 fix).

use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{ChaCha20Poly1305, Key, Nonce};
use hkdf::Hkdf;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fmt;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

pub const VAULT_SCHEMA_VERSION: u32 = 2;
pub const VAULT_CIPHER_SUITE: &str = "chacha20poly1305-hkdf-sha256-v2";

const NONCE_LEN: usize = 12;
const SALT_LEN: usize = 32;
const KEY_LEN: usize = 32;
// These v2 domain labels are part of the on-disk format. Renaming them breaks existing vaults.
const MACHINE_IKM_DOMAIN: &[u8] = b"open-interview:oi-vault:v2:machine-ikm:";
const HKDF_INFO_PREFIX: &[u8] = b"open-interview:oi-vault:v2:chacha20poly1305:provider:";
const AAD_DOMAIN: &[u8] = b"open-interview:oi-vault:v2:aad";

/// Zeroized-on-drop secret string whose `Debug` and `Display` implementations
/// unconditionally redact the underlying value.
#[derive(Clone, PartialEq, Eq, Zeroize, ZeroizeOnDrop)]
pub struct SecretKey {
    inner: String,
}

impl SecretKey {
    pub fn new(secret: impl Into<String>) -> Self {
        Self {
            inner: secret.into(),
        }
    }

    pub fn expose_secret(&self) -> &str {
        &self.inner
    }

    pub fn is_empty(&self) -> bool {
        self.inner.is_empty()
    }
}

impl fmt::Debug for SecretKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SecretKey([REDACTED])")
    }
}

impl fmt::Display for SecretKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[REDACTED]")
    }
}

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

    /// Stable canonical identifier used for HKDF domain separation and AEAD AAD binding.
    pub fn canonical_id(self) -> &'static str {
        match self {
            Self::LocalOllama => "local_ollama",
            Self::OpenAiRealtime => "openai_realtime",
            Self::ElevenLabsRealtime => "elevenlabs_realtime",
            Self::GeminiLive => "gemini_live",
            Self::SarvamAi => "sarvam_ai",
            Self::CustomOpenAiCompat => "custom_openai_compat",
        }
    }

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
            Self::CustomOpenAiCompat => Some("VOICE2VOICE_CUSTOM_API_KEY"),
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
    /// Base64-encoded ChaCha20-Poly1305 ciphertext + 16-byte authentication tag (never raw key).
    #[serde(default)]
    encrypted_key: Option<String>,
    /// Base64-encoded random 96-bit (12-byte) per-secret nonce.
    #[serde(default)]
    key_nonce_b64: Option<String>,
    /// Authenticated cipher suite identifier (must match `VAULT_CIPHER_SUITE`).
    #[serde(default)]
    key_cipher: Option<String>,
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
            .field("key_cipher", &self.key_cipher)
            .field("consecutive_failures", &self.consecutive_failures)
            .finish()
    }
}

impl fmt::Display for ProviderConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let key_state = if self.encrypted_key.is_some() {
            "[REDACTED]"
        } else {
            "unset"
        };
        write!(
            f,
            "{} (model={}, enabled={}, key={})",
            self.provider.display_name(),
            self.model,
            self.enabled,
            key_state
        )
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

#[derive(Clone, Serialize, Deserialize)]
pub struct ByokVaultState {
    pub schema_version: u32,
    /// Base64-encoded random 256-bit per-vault HKDF salt.
    #[serde(default)]
    vault_salt_b64: String,
    pub active_provider: ProviderId,
    /// Fail-closed by default: user must opt in per session/policy before sending cloud audio.
    pub cloud_audio_consent: bool,
    pub redact_cloud_prompts: bool,
    pub daily_budget_usd: f64,
    pub spent_today_usd: f64,
    pub circuit_breaker_threshold: u32,
    pub providers: BTreeMap<ProviderId, ProviderConfig>,
}

impl fmt::Debug for ByokVaultState {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ByokVaultState")
            .field("schema_version", &self.schema_version)
            .field("has_vault_salt", &!self.vault_salt_b64.is_empty())
            .field("active_provider", &self.active_provider)
            .field("cloud_audio_consent", &self.cloud_audio_consent)
            .field("redact_cloud_prompts", &self.redact_cloud_prompts)
            .field("daily_budget_usd", &self.daily_budget_usd)
            .field("spent_today_usd", &self.spent_today_usd)
            .field("circuit_breaker_threshold", &self.circuit_breaker_threshold)
            .field("providers", &self.providers)
            .finish()
    }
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
                    key_nonce_b64: None,
                    key_cipher: None,
                    consecutive_failures: 0,
                },
            );
        }
        Self {
            schema_version: VAULT_SCHEMA_VERSION,
            vault_salt_b64: String::new(),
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

#[cfg(windows)]
mod dpapi;
pub struct ByokVault {
    #[cfg(windows)]
    protected: Option<Zeroizing<[u8; KEY_LEN]>>,
    path: PathBuf,
    machine_ikm: Zeroizing<[u8; KEY_LEN]>,
    state: ByokVaultState,
}

impl fmt::Debug for ByokVault {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ByokVault")
            .field("path", &self.path)
            .field("schema_version", &self.state.schema_version)
            .field("active_provider", &self.state.active_provider)
            .field("cloud_audio_consent", &self.state.cloud_audio_consent)
            .finish()
    }
}

impl fmt::Display for ByokVault {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "ByokVault(active={}, cloud_consent={}, keys=[REDACTED])",
            self.state.active_provider.display_name(),
            self.state.cloud_audio_consent
        )
    }
}

impl ByokVault {
    pub fn default_vault_path() -> PathBuf {
        let base = if cfg!(windows) {
            std::env::var_os("LOCALAPPDATA")
        } else {
            None
        }
        .or_else(|| std::env::var_os("XDG_CONFIG_HOME"))
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
        .unwrap_or_else(|| PathBuf::from("."));
        Self::vault_under(&base)
    }

    fn vault_under(base: &std::path::Path) -> PathBuf {
        let current = base.join("voice2voice-rune");
        let previous = base.join("open-interview-rune");
        if !current.join("vault.json").exists()
            && !current.join("studio.json").exists()
            && (previous.join("vault.json").exists() || previous.join("studio.json").exists())
        {
            return previous.join("vault.json");
        }
        current.join("vault.json")
    }

    pub fn load_or_create(path: PathBuf) -> Self {
        let machine_ikm = derive_machine_ikm(&path);
        let mut state = fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<ByokVaultState>(&raw).ok())
            .unwrap_or_default();
        if state.vault_salt_b64.is_empty()
            && let Ok(salt) = random_bytes::<SALT_LEN>()
        {
            state.vault_salt_b64 = B64.encode(salt);
        }
        Self {
            #[cfg(windows)]
            protected: dpapi::load(&path),
            path,
            machine_ikm,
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
        let previous = self.state.clone();
        let result = self.store_key(provider, plaintext_key);
        if result.is_err() {
            self.state = previous;
        }
        result
    }

    fn store_key(&mut self, provider: ProviderId, plaintext_key: &str) -> Result<(), String> {
        let secret_buf = Zeroizing::new(plaintext_key.trim().as_bytes().to_vec());
        if !self.state.providers.contains_key(&provider) {
            return Err(format!("Unknown provider {:?}", provider));
        }
        if secret_buf.is_empty() {
            if let Some(entry) = self.state.providers.get_mut(&provider) {
                entry.encrypted_key = None;
                entry.key_nonce_b64 = None;
                entry.key_cipher = None;
            }
            return self.save();
        }

        let vault_salt = self.ensure_vault_salt()?;
        #[cfg(windows)]
        let (master, suite) = (self.protected_seed()?, dpapi::SUITE);
        #[cfg(not(windows))]
        let (master, suite) = (&self.machine_ikm, VAULT_CIPHER_SUITE);
        let (cipher_b64, nonce_b64) = seal_secret_aead(master, &vault_salt, provider, &secret_buf)?;

        if let Some(entry) = self.state.providers.get_mut(&provider) {
            entry.encrypted_key = Some(cipher_b64);
            entry.key_nonce_b64 = Some(nonce_b64);
            entry.key_cipher = Some(suite.to_string());
            entry.enabled = true;
            entry.consecutive_failures = 0;
        }
        self.state.schema_version = VAULT_SCHEMA_VERSION;
        self.save()
    }

    pub fn clear_api_key(&mut self, provider: ProviderId) -> Result<(), String> {
        self.set_api_key(provider, "")
    }

    /// Decrypts a stored provider API key using ChaCha20-Poly1305 AEAD + HKDF-SHA256.
    /// Fails closed on legacy unauthenticated formats, missing nonces, tampered ciphertext,
    /// wrong nonce, tampered salt, or provider AAD mismatch.
    pub fn decrypt_stored_key(&self, provider: ProviderId) -> Result<Option<SecretKey>, String> {
        let Some(cfg) = self.state.providers.get(&provider) else {
            return Ok(None);
        };
        let Some(cipher_b64) = cfg.encrypted_key.as_deref() else {
            return Ok(None);
        };
        let cipher_suite = cfg.key_cipher.as_deref().ok_or_else(|| {
            "Vault key missing AEAD cipher suite metadata (refusing legacy or malformed entry)"
                .to_string()
        })?;
        let master = match cipher_suite {
            VAULT_CIPHER_SUITE => &self.machine_ikm,
            #[cfg(windows)]
            dpapi::SUITE => self
                .protected
                .as_ref()
                .ok_or("Windows account key unavailable")?,
            _ => return Err("Unsupported or legacy vault cipher suite".into()),
        };
        let nonce_b64 = cfg
            .key_nonce_b64
            .as_deref()
            .ok_or_else(|| "Vault key missing 96-bit AEAD nonce".to_string())?;
        let vault_salt = decode_vault_salt(&self.state.vault_salt_b64)?;

        let plain_bytes = open_secret_aead(master, &vault_salt, provider, cipher_b64, nonce_b64)?;
        let plain_str = std::str::from_utf8(&plain_bytes)
            .map_err(|_| "Decrypted vault secret is not valid UTF-8".to_string())?;
        let trimmed = plain_str.trim();
        if trimmed.is_empty() {
            return Err("Decrypted vault secret is empty".to_string());
        }
        Ok(Some(SecretKey::new(trimmed.to_string())))
    }

    pub fn resolve_key_source(&self, provider: ProviderId) -> Option<(SecretKey, &'static str)> {
        if let Some(cfg) = self.state.providers.get(&provider)
            && cfg.encrypted_key.is_some()
        {
            // Fail closed if a persisted encrypted key fails AEAD verification rather than
            // silently masking tampering.
            return match self.decrypt_stored_key(provider) {
                Ok(Some(secret)) => Some((secret, "vault")),
                Ok(None) | Err(_) => None,
            };
        }
        if let Some(env_name) = provider.env_var_name()
            && let Some(val) = std::env::var(env_name).ok().or_else(|| {
                if env_name == "VOICE2VOICE_CUSTOM_API_KEY" {
                    std::env::var("OPEN_INTERVIEW_CUSTOM_API_KEY").ok()
                } else {
                    None
                }
            })
        {
            let wrapped = SecretKey::new(val);
            if !wrapped.expose_secret().trim().is_empty() {
                return Some((wrapped, "env"));
            }
        }
        None
    }

    pub fn masked_key_status(&self, provider: ProviderId) -> String {
        #[cfg(windows)]
        if let Some(cfg) = self.state.providers.get(&provider)
            && cfg.encrypted_key.is_some()
        {
            return match cfg.key_cipher.as_deref() {
                Some(dpapi::SUITE) if self.protected.is_some() => "Windows protected".into(),
                Some(VAULT_CIPHER_SUITE) => "Legacy key · re-save to upgrade".into(),
                _ => "Key unavailable".into(),
            };
        }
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
            Some((secret, src)) => format!("{} ({src})", mask_secret(secret.expose_secret())),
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

        let mut opts = OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut file = opts
            .open(&tmp)
            .map_err(|e| format!("create temp vault failed: {e}"))?;
        if let Err(e) = file.write_all(serialized.as_bytes()) {
            let _ = fs::remove_file(&tmp);
            return Err(format!("write temp vault failed: {e}"));
        }
        if let Err(e) = file.sync_all() {
            let _ = fs::remove_file(&tmp);
            return Err(format!("sync temp vault failed: {e}"));
        }
        drop(file);

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if let Err(e) = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600)) {
                let _ = fs::remove_file(&tmp);
                return Err(format!("set 0600 permissions on temp vault failed: {e}"));
            }
        }
        fs::rename(&tmp, &self.path).map_err(|e| {
            let _ = fs::remove_file(&tmp);
            format!("atomic vault swap failed: {e}")
        })?;
        Ok(())
    }

    fn ensure_vault_salt(&mut self) -> Result<[u8; SALT_LEN], String> {
        if self.state.vault_salt_b64.is_empty() {
            let salt = random_bytes::<SALT_LEN>()?;
            self.state.vault_salt_b64 = B64.encode(salt);
            return Ok(salt);
        }
        decode_vault_salt(&self.state.vault_salt_b64)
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

fn random_bytes<const N: usize>() -> Result<[u8; N], String> {
    let mut buf = [0u8; N];
    getrandom::getrandom(&mut buf).map_err(|e| format!("CSPRNG entropy generation failed: {e}"))?;
    Ok(buf)
}

fn decode_vault_salt(salt_b64: &str) -> Result<[u8; SALT_LEN], String> {
    let bytes = B64
        .decode(salt_b64.trim())
        .map_err(|e| format!("vault salt base64 decode failed: {e}"))?;
    bytes.try_into().map_err(|v: Vec<u8>| {
        format!(
            "vault salt must be exactly {SALT_LEN} bytes, got {}",
            v.len()
        )
    })
}

fn derive_machine_ikm(path: &Path) -> Zeroizing<[u8; KEY_LEN]> {
    let mut h = Sha256::new();
    h.update(MACHINE_IKM_DOMAIN);
    h.update(std::env::consts::OS.as_bytes());
    h.update(b"\0");
    h.update(
        std::env::var("USER")
            .or_else(|_| std::env::var("USERNAME"))
            .unwrap_or_default()
            .as_bytes(),
    );
    h.update(b"\0");
    h.update(path.to_string_lossy().as_bytes());
    let digest: [u8; KEY_LEN] = h.finalize().into();
    Zeroizing::new(digest)
}

fn derive_provider_key(
    machine_ikm: &[u8; KEY_LEN],
    vault_salt: &[u8; SALT_LEN],
    provider: ProviderId,
) -> Result<Zeroizing<[u8; KEY_LEN]>, String> {
    let hk = Hkdf::<Sha256>::new(Some(vault_salt), machine_ikm);
    let mut info = Vec::with_capacity(HKDF_INFO_PREFIX.len() + provider.canonical_id().len());
    info.extend_from_slice(HKDF_INFO_PREFIX);
    info.extend_from_slice(provider.canonical_id().as_bytes());

    let mut okm = Zeroizing::new([0u8; KEY_LEN]);
    hk.expand(&info, &mut *okm)
        .map_err(|e| format!("HKDF-SHA256 key derivation failed: {e}"))?;
    Ok(okm)
}

fn build_aad(provider: ProviderId, vault_salt: &[u8; SALT_LEN]) -> Vec<u8> {
    let prov = provider.canonical_id().as_bytes();
    let mut aad = Vec::with_capacity(AAD_DOMAIN.len() + 2 + prov.len() + vault_salt.len());
    aad.extend_from_slice(AAD_DOMAIN);
    aad.push(0);
    aad.extend_from_slice(prov);
    aad.push(0);
    aad.extend_from_slice(vault_salt);
    aad
}

fn seal_secret_aead(
    machine_ikm: &[u8; KEY_LEN],
    vault_salt: &[u8; SALT_LEN],
    provider: ProviderId,
    plaintext: &[u8],
) -> Result<(String, String), String> {
    let key_bytes = derive_provider_key(machine_ikm, vault_salt, provider)?;
    let cipher = ChaCha20Poly1305::new(Key::from_slice(&*key_bytes));
    let nonce_bytes = random_bytes::<NONCE_LEN>()?;
    let aad = build_aad(provider, vault_salt);
    let ciphertext = cipher
        .encrypt(
            Nonce::from_slice(&nonce_bytes),
            Payload {
                msg: plaintext,
                aad: &aad,
            },
        )
        .map_err(|_| "AEAD encryption failed".to_string())?;
    Ok((B64.encode(ciphertext), B64.encode(nonce_bytes)))
}

fn open_secret_aead(
    machine_ikm: &[u8; KEY_LEN],
    vault_salt: &[u8; SALT_LEN],
    provider: ProviderId,
    cipher_b64: &str,
    nonce_b64: &str,
) -> Result<Zeroizing<Vec<u8>>, String> {
    let key_bytes = derive_provider_key(machine_ikm, vault_salt, provider)?;
    let aad = build_aad(provider, vault_salt);
    open_with_key_and_aad(&key_bytes, &aad, cipher_b64, nonce_b64)
}

fn open_with_key_and_aad(
    key_bytes: &[u8; KEY_LEN],
    aad: &[u8],
    cipher_b64: &str,
    nonce_b64: &str,
) -> Result<Zeroizing<Vec<u8>>, String> {
    let ciphertext = B64
        .decode(cipher_b64.trim())
        .map_err(|e| format!("ciphertext base64 decode failed: {e}"))?;
    let nonce_vec = B64
        .decode(nonce_b64.trim())
        .map_err(|e| format!("nonce base64 decode failed: {e}"))?;
    let nonce_arr: [u8; NONCE_LEN] = nonce_vec
        .try_into()
        .map_err(|v: Vec<u8>| format!("AEAD nonce must be {NONCE_LEN} bytes, got {}", v.len()))?;

    let cipher = ChaCha20Poly1305::new(Key::from_slice(key_bytes));
    let plaintext = cipher
        .decrypt(
            Nonce::from_slice(&nonce_arr),
            Payload {
                msg: &ciphertext,
                aad,
            },
        )
        .map_err(|_| {
            "AEAD authentication failed (tampered ciphertext, nonce, or AAD)".to_string()
        })?;
    Ok(Zeroizing::new(plaintext))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reuse_existing_account_until_a_new_account_exists() -> std::io::Result<()> {
        let base = temp_vault_path("brand");
        std::fs::create_dir(&base)?;
        let old = base.join("open-interview-rune");
        let current = base.join("voice2voice-rune");
        assert_eq!(ByokVault::vault_under(&base), current.join("vault.json"));
        std::fs::create_dir(&old)?;
        std::fs::write(old.join("studio.json"), b"{}")?;
        assert_eq!(ByokVault::vault_under(&base), old.join("vault.json"));
        std::fs::write(old.join("vault.json"), b"{}")?;
        std::fs::create_dir(&current)?;
        std::fs::write(current.join("studio.json"), b"{}")?;
        assert_eq!(ByokVault::vault_under(&base), current.join("vault.json"));
        std::fs::remove_dir_all(base)
    }

    #[test]
    #[cfg(windows)]
    fn legacy_upgrade_and_missing_windows_key_fail_closed() {
        let path = temp_vault_path("dpapi-upgrade");
        let provider = ProviderId::OpenAiRealtime;
        let mut vault = ByokVault::load_or_create(path.clone());
        let salt = vault.ensure_vault_salt().unwrap();
        let (cipher, nonce) =
            seal_secret_aead(&vault.machine_ikm, &salt, provider, b"test-legacy").unwrap();
        let e = vault.state.providers.get_mut(&provider).unwrap();
        e.key_cipher = Some(VAULT_CIPHER_SUITE.into());
        e.encrypted_key = Some(cipher);
        e.key_nonce_b64 = Some(nonce);
        assert_eq!(
            vault
                .decrypt_stored_key(provider)
                .unwrap()
                .unwrap()
                .expose_secret(),
            "test-legacy"
        );
        vault.set_api_key(provider, "test-new").unwrap();
        assert_eq!(
            ByokVault::load_or_create(path.clone())
                .decrypt_stored_key(provider)
                .unwrap()
                .unwrap()
                .expose_secret(),
            "test-new"
        );
        fs::remove_file(path.with_extension("dpapi")).unwrap();
        let mut locked = ByokVault::load_or_create(path.clone());
        assert!(locked.decrypt_stored_key(provider).is_err());
        assert!(locked.set_api_key(provider, "replacement").is_err());
        assert!(!path.with_extension("dpapi").exists());
        fs::remove_file(path).unwrap();
    }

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
            assert!(raw_file.contains(VAULT_CIPHER_SUITE));

            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
                assert_eq!(mode, 0o600, "vault file permissions must remain 0600");
            }

            let cfg = &vault.state().providers[&ProviderId::OpenAiRealtime];
            let dbg = format!("{cfg:?}");
            let disp = format!("{cfg}");
            let v_dbg = format!("{vault:?}");
            let v_disp = format!("{vault}");
            for rendered in [&dbg, &disp, &v_dbg, &v_disp] {
                assert!(
                    !rendered.contains(secret),
                    "plaintext secret must never appear in Debug or Display"
                );
            }
        }
        let mut reloaded = ByokVault::load_or_create(path.clone());
        reloaded.state_mut().cloud_audio_consent = true;
        let (recovered, src) = reloaded
            .resolve_key_source(ProviderId::OpenAiRealtime)
            .unwrap();
        assert_eq!(recovered.expose_secret(), secret);
        assert_eq!(src, "vault");
        assert_eq!(format!("{recovered:?}"), "SecretKey([REDACTED])");
        assert_eq!(format!("{recovered}"), "[REDACTED]");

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
    fn random_per_secret_nonce_produces_distinct_ciphertexts() {
        let path = temp_vault_path("nonce_unique");
        let _ = fs::remove_file(&path);
        let mut vault = ByokVault::load_or_create(path.clone());
        let secret = "sk-identical-secret-twice-123456";

        vault
            .set_api_key(ProviderId::OpenAiRealtime, secret)
            .unwrap();
        let first_ct = vault.state().providers[&ProviderId::OpenAiRealtime]
            .encrypted_key
            .clone()
            .unwrap();
        let first_nonce = vault.state().providers[&ProviderId::OpenAiRealtime]
            .key_nonce_b64
            .clone()
            .unwrap();

        vault
            .set_api_key(ProviderId::OpenAiRealtime, secret)
            .unwrap();
        let second_ct = vault.state().providers[&ProviderId::OpenAiRealtime]
            .encrypted_key
            .clone()
            .unwrap();
        let second_nonce = vault.state().providers[&ProviderId::OpenAiRealtime]
            .key_nonce_b64
            .clone()
            .unwrap();

        assert_ne!(
            first_nonce, second_nonce,
            "re-encrypting must use a fresh random 96-bit nonce"
        );
        assert_ne!(
            first_ct, second_ct,
            "fresh random nonce must produce distinct ciphertext"
        );
        assert_eq!(B64.decode(&second_nonce).unwrap().len(), NONCE_LEN);
        assert_eq!(
            vault
                .decrypt_stored_key(ProviderId::OpenAiRealtime)
                .unwrap()
                .unwrap()
                .expose_secret(),
            secret
        );
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn adversarial_wrong_nonce_fails_closed() {
        let path = temp_vault_path("wrong_nonce");
        let _ = fs::remove_file(&path);
        let mut vault = ByokVault::load_or_create(path.clone());
        vault
            .set_api_key(ProviderId::OpenAiRealtime, "sk-nonce-tamper-test-key")
            .unwrap();

        let mut json: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        let orig_nonce_b64 = json["providers"]["OpenAiRealtime"]["key_nonce_b64"]
            .as_str()
            .unwrap();
        let mut nonce_bytes = B64.decode(orig_nonce_b64).unwrap();
        nonce_bytes[0] ^= 0x01;
        json["providers"]["OpenAiRealtime"]["key_nonce_b64"] =
            serde_json::Value::String(B64.encode(&nonce_bytes));
        fs::write(&path, serde_json::to_string_pretty(&json).unwrap()).unwrap();

        let tampered = ByokVault::load_or_create(path.clone());
        let err = tampered
            .decrypt_stored_key(ProviderId::OpenAiRealtime)
            .unwrap_err();
        assert!(err.contains("AEAD authentication failed"));
        assert!(
            tampered
                .resolve_key_source(ProviderId::OpenAiRealtime)
                .is_none()
        );
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn adversarial_flipped_ciphertext_bit_fails_closed() {
        let path = temp_vault_path("flipped_bit");
        let _ = fs::remove_file(&path);
        let mut vault = ByokVault::load_or_create(path.clone());
        vault
            .set_api_key(ProviderId::OpenAiRealtime, "sk-ciphertext-bitflip-key")
            .unwrap();

        let mut json: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        let orig_ct_b64 = json["providers"]["OpenAiRealtime"]["encrypted_key"]
            .as_str()
            .unwrap();
        let mut ct_bytes = B64.decode(orig_ct_b64).unwrap();
        let mid = ct_bytes.len() / 2;
        ct_bytes[mid] ^= 0x80;
        json["providers"]["OpenAiRealtime"]["encrypted_key"] =
            serde_json::Value::String(B64.encode(&ct_bytes));
        fs::write(&path, serde_json::to_string_pretty(&json).unwrap()).unwrap();

        let tampered = ByokVault::load_or_create(path.clone());
        let err = tampered
            .decrypt_stored_key(ProviderId::OpenAiRealtime)
            .unwrap_err();
        assert!(err.contains("AEAD authentication failed"));
        assert!(
            tampered
                .resolve_key_source(ProviderId::OpenAiRealtime)
                .is_none()
        );
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn adversarial_wrong_provider_aad_swap_attack_fails_closed() {
        let path = temp_vault_path("aad_swap");
        let _ = fs::remove_file(&path);
        let mut vault = ByokVault::load_or_create(path.clone());
        let secret = "sk-provider-bound-secret-42";
        vault
            .set_api_key(ProviderId::OpenAiRealtime, secret)
            .unwrap();

        // Layer 1: direct AEAD AAD check holding the SAME derived key constant,
        // proving AAD itself rejects cross-provider substitution.
        let salt = decode_vault_salt(&vault.state().vault_salt_b64).unwrap();
        #[cfg(windows)]
        let test_key = vault.protected.as_ref().unwrap();
        #[cfg(not(windows))]
        let test_key = &vault.machine_ikm;
        let same_key = derive_provider_key(test_key, &salt, ProviderId::OpenAiRealtime).unwrap();
        let entry = &vault.state().providers[&ProviderId::OpenAiRealtime];
        let ct = entry.encrypted_key.as_deref().unwrap();
        let nonce = entry.key_nonce_b64.as_deref().unwrap();
        let wrong_aad = build_aad(ProviderId::ElevenLabsRealtime, &salt);
        let aad_err = open_with_key_and_aad(&same_key, &wrong_aad, ct, nonce).unwrap_err();
        assert!(aad_err.contains("AEAD authentication failed"));

        // Layer 2: full disk swap of ciphertext + nonce + cipher suite into another provider slot.
        let mut json: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        let src_entry = json["providers"]["OpenAiRealtime"].clone();
        json["providers"]["ElevenLabsRealtime"]["encrypted_key"] =
            src_entry["encrypted_key"].clone();
        json["providers"]["ElevenLabsRealtime"]["key_nonce_b64"] =
            src_entry["key_nonce_b64"].clone();
        json["providers"]["ElevenLabsRealtime"]["key_cipher"] = src_entry["key_cipher"].clone();
        fs::write(&path, serde_json::to_string_pretty(&json).unwrap()).unwrap();

        let reloaded = ByokVault::load_or_create(path.clone());
        let swap_err = reloaded
            .decrypt_stored_key(ProviderId::ElevenLabsRealtime)
            .unwrap_err();
        assert!(swap_err.contains("AEAD authentication failed"));
        assert!(
            reloaded
                .resolve_key_source(ProviderId::ElevenLabsRealtime)
                .is_none()
        );
        // Original provider slot remains intact.
        assert_eq!(
            reloaded
                .decrypt_stored_key(ProviderId::OpenAiRealtime)
                .unwrap()
                .unwrap()
                .expose_secret(),
            secret
        );
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn adversarial_tampered_salt_and_truncated_nonce_fail_closed() {
        let path = temp_vault_path("salt_and_nonce_len");
        let _ = fs::remove_file(&path);
        let mut vault = ByokVault::load_or_create(path.clone());
        vault
            .set_api_key(ProviderId::OpenAiRealtime, "sk-salt-tamper-key-777")
            .unwrap();

        let original_raw = fs::read_to_string(&path).unwrap();

        // Tamper vault_salt_b64 (HKDF salt + AAD binding).
        let mut json: serde_json::Value = serde_json::from_str(&original_raw).unwrap();
        let mut salt_bytes = B64
            .decode(json["vault_salt_b64"].as_str().unwrap())
            .unwrap();
        salt_bytes[0] ^= 0xFF;
        json["vault_salt_b64"] = serde_json::Value::String(B64.encode(&salt_bytes));
        fs::write(&path, serde_json::to_string_pretty(&json).unwrap()).unwrap();
        let salt_tampered = ByokVault::load_or_create(path.clone());
        assert!(
            salt_tampered
                .decrypt_stored_key(ProviderId::OpenAiRealtime)
                .is_err()
        );
        assert!(
            salt_tampered
                .resolve_key_source(ProviderId::OpenAiRealtime)
                .is_none()
        );

        // Truncate nonce to 8 bytes instead of 12 bytes.
        let mut json2: serde_json::Value = serde_json::from_str(&original_raw).unwrap();
        json2["providers"]["OpenAiRealtime"]["key_nonce_b64"] =
            serde_json::Value::String(B64.encode([0u8; 8]));
        fs::write(&path, serde_json::to_string_pretty(&json2).unwrap()).unwrap();
        let bad_nonce = ByokVault::load_or_create(path.clone());
        let err = bad_nonce
            .decrypt_stored_key(ProviderId::OpenAiRealtime)
            .unwrap_err();
        assert!(err.contains("must be 12 bytes"));

        let _ = fs::remove_file(&path);
    }

    #[test]
    fn legacy_unauthenticated_xor_entry_fails_closed() {
        let path = temp_vault_path("legacy_v1");
        let _ = fs::remove_file(&path);
        let vault = ByokVault::load_or_create(path.clone());
        vault.save().unwrap();

        let mut json: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        json["providers"]["OpenAiRealtime"]["encrypted_key"] =
            serde_json::Value::String(B64.encode(b"legacy-xor-bytes"));
        json["providers"]["OpenAiRealtime"]["key_nonce_b64"] = serde_json::Value::Null;
        json["providers"]["OpenAiRealtime"]["key_cipher"] = serde_json::Value::Null;
        fs::write(&path, serde_json::to_string_pretty(&json).unwrap()).unwrap();

        let reloaded = ByokVault::load_or_create(path.clone());
        let err = reloaded
            .decrypt_stored_key(ProviderId::OpenAiRealtime)
            .unwrap_err();
        assert!(err.contains("missing AEAD cipher suite"));
        assert!(
            reloaded
                .resolve_key_source(ProviderId::OpenAiRealtime)
                .is_none()
        );
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn zeroize_wipes_secret_key_and_key_buffers() {
        let mut key_buf = [0xA5u8; KEY_LEN];
        key_buf.zeroize();
        assert!(key_buf.iter().all(|&b| b == 0));

        let mut secret = SecretKey::new("sk-wipe-me-immediately-123456");
        assert_eq!(secret.expose_secret(), "sk-wipe-me-immediately-123456");
        secret.zeroize();
        assert!(secret.is_empty());
        assert_eq!(secret.expose_secret(), "");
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
