#![forbid(unsafe_code)]
//! 1-button recommended model and runtime stack installer with mandatory SHA-256 verification,
//! HTTPS-only remote transport (with `file://` allowed for local mirrors/tests),
//! streaming progress callbacks, atomic `.part` staging swaps, and automatic rollback on mismatch.

use oi_hardware::{HardwareProfile, ModelRecommendation};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::Command;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum AssetKind {
    DirectFile,
    OllamaModel,
    PythonPackage,
    HfWeights,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileArtifactSpec {
    pub relative_path: String,
    pub source_url: String,
    pub sha256: Option<String>,
    pub size_bytes: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModelAssetSpec {
    pub id: String,
    pub label: String,
    pub kind: AssetKind,
    pub license: String,
    pub total_size_bytes: u64,
    pub ollama_tag: Option<String>,
    pub files: Vec<FileArtifactSpec>,
    pub note: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum ItemInstallStatus {
    Pending,
    AlreadyInstalledVerified,
    Downloading { bytes_done: u64, bytes_total: u64 },
    Installed,
    RequiresTool(String),
    Failed(String),
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct InstallPlanItem {
    pub spec: ModelAssetSpec,
    pub status: ItemInstallStatus,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct InstallPlan {
    pub install_root: PathBuf,
    pub tier_label: String,
    pub items: Vec<InstallPlanItem>,
    pub total_download_bytes: u64,
    pub pending_download_bytes: u64,
    pub disk_space_ok: bool,
}

/// Fail-closed integrity and transport security policy for `oi-installer`.
///
/// Both opt-in development overrides default to `false`:
/// - `allow_unverified_dev_override`: permits `DirectFile` downloads without a 64-hex SHA-256.
/// - `allow_insecure_http_dev_override`: permits plain `http://` remote URLs.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct InstallSecurityPolicy {
    pub allow_unverified_dev_override: bool,
    pub allow_insecure_http_dev_override: bool,
}

impl InstallSecurityPolicy {
    pub const fn strict() -> Self {
        Self {
            allow_unverified_dev_override: false,
            allow_insecure_http_dev_override: false,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DownloadScheme {
    Https,
    LocalFile,
    InsecureHttp,
}

/// Returns `true` iff `s` is a valid 64-character hexadecimal SHA-256 digest.
pub fn is_valid_sha256_hex(s: &str) -> bool {
    let trimmed = s.trim();
    trimmed.len() == 64 && trimmed.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Enforces mandatory 64-hex SHA-256 verification unless `allow_unverified_dev_override` is `true`.
pub fn validate_sha256_requirement(
    expected_sha256: Option<&str>,
    allow_unverified_dev_override: bool,
) -> Result<Option<String>, String> {
    match expected_sha256.map(str::trim).filter(|s| !s.is_empty()) {
        Some(hex) if is_valid_sha256_hex(hex) => Ok(Some(hex.to_ascii_lowercase())),
        Some(bad) => Err(format!(
            "Invalid SHA-256 checksum '{bad}': expected a 64-character hexadecimal digest"
        )),
        None if allow_unverified_dev_override => Ok(None),
        None => Err(
            "Refusing DirectFile download without mandatory 64-hex SHA-256 checksum (fail-closed default)"
                .to_string(),
        ),
    }
}

/// Enforces `https://` for remote downloads and allows `file://` for local mirrors/tests.
/// Rejects plain `http://` unless `allow_insecure_http_dev_override` is explicitly enabled.
pub fn validate_download_url(
    url: &str,
    allow_insecure_http_dev_override: bool,
) -> Result<DownloadScheme, String> {
    let trimmed = url.trim();
    let lower = trimmed.to_ascii_lowercase();
    if let Some(rest) = lower.strip_prefix("https://") {
        if rest.is_empty() || rest.starts_with('/') {
            return Err(format!("Malformed https:// download URL '{trimmed}'"));
        }
        return Ok(DownloadScheme::Https);
    }
    if let Some(rest) = lower.strip_prefix("file://") {
        if rest.is_empty() {
            return Err(format!("Malformed file:// mirror URL '{trimmed}'"));
        }
        return Ok(DownloadScheme::LocalFile);
    }
    if let Some(rest) = lower.strip_prefix("http://") {
        if rest.is_empty() || rest.starts_with('/') {
            return Err(format!("Malformed http:// download URL '{trimmed}'"));
        }
        if allow_insecure_http_dev_override {
            return Ok(DownloadScheme::InsecureHttp);
        }
        return Err(format!(
            "Refusing insecure plain http:// download URL '{trimmed}': https:// is required (file:// allowed only for local mirrors)"
        ));
    }
    Err(format!(
        "Refusing unsupported download URL scheme '{trimmed}': only https:// (or file:// for local mirrors) is allowed"
    ))
}

fn validate_relative_path(relative_path: &str) -> Result<&Path, String> {
    let path = Path::new(relative_path);
    if relative_path.trim().is_empty() || path.is_absolute() {
        return Err(format!(
            "Invalid artifact relative_path '{relative_path}': must be a non-empty relative path"
        ));
    }
    for comp in path.components() {
        match comp {
            Component::Normal(_) | Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(format!(
                    "Refusing unsafe artifact relative_path '{relative_path}': path traversal is forbidden"
                ));
            }
        }
    }
    Ok(path)
}

/// Curated voice2voice model & asset catalog.
/// Exact Piper ONNX URLs and SHA-256 checksums mirror `voice2voice/models.json`.
pub fn curated_catalog() -> Vec<ModelAssetSpec> {
    vec![
        ModelAssetSpec {
            id: "piper-en_US-ljspeech-medium".to_string(),
            label: "Piper TTS Voice · en_US ljspeech medium".to_string(),
            kind: AssetKind::DirectFile,
            license: "MIT / Public Domain (LJ Speech)".to_string(),
            total_size_bytes: 63_536_351,
            ollama_tag: None,
            files: vec![
                FileArtifactSpec {
                    relative_path: "piper/en_US-ljspeech-medium.onnx".to_string(),
                    source_url: "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ljspeech/medium/en_US-ljspeech-medium.onnx".to_string(),
                    sha256: Some("6f52a751e2349abe7a76735eb09dc1875298c77ea2342ffd2fef79ff81b87f22".to_string()),
                    size_bytes: 63_531_379,
                },
                FileArtifactSpec {
                    relative_path: "piper/en_US-ljspeech-medium.onnx.json".to_string(),
                    source_url: "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ljspeech/medium/en_US-ljspeech-medium.onnx.json".to_string(),
                    sha256: Some("141d612cc0a95ed7efc1ca936b845c2364967f2e9217c5dbfcf69fc4d6c65860".to_string()),
                    size_bytes: 4_972,
                },
            ],
            note: "Local neural TTS verified via SHA-256 (exact match to models.json).".to_string(),
        },
        ModelAssetSpec {
            id: "faster-whisper-tiny-en-int8".to_string(),
            label: "faster-whisper-tiny.en (INT8 CTranslate2)".to_string(),
            kind: AssetKind::PythonPackage,
            license: "MIT".to_string(),
            total_size_bytes: 78_000_000,
            ollama_tag: None,
            files: vec![],
            note: "CPU INT8 ASR (~700 MiB RSS; 310 ms p95 on 4 cores) for local transcription & spoken verification.".to_string(),
        },
        ModelAssetSpec {
            id: "ollama-qwen2.5-1.5b".to_string(),
            label: "Ollama · qwen2.5:1.5b-instruct-q4_K_M".to_string(),
            kind: AssetKind::OllamaModel,
            license: "Apache-2.0".to_string(),
            total_size_bytes: 1_100_000_000,
            ollama_tag: Some("qwen2.5:1.5b-instruct-q4_K_M".to_string()),
            files: vec![],
            note: "Compact local LLM tuned for 8-12 GB RAM CPU-only laptops (0 GiB VRAM allowed).".to_string(),
        },
        ModelAssetSpec {
            id: "ollama-qwen2.5-3b".to_string(),
            label: "Ollama · qwen2.5:3b-instruct-q4_K_M".to_string(),
            kind: AssetKind::OllamaModel,
            license: "Apache-2.0".to_string(),
            total_size_bytes: 2_000_000_000,
            ollama_tag: Some("qwen2.5:3b-instruct-q4_K_M".to_string()),
            files: vec![],
            note: "Balanced local LLM for 16 GB CPU or entry-GPU systems.".to_string(),
        },
        ModelAssetSpec {
            id: "ollama-qwen2.5-7b".to_string(),
            label: "Ollama · qwen2.5:7b-instruct-q4_K_M".to_string(),
            kind: AssetKind::OllamaModel,
            license: "Apache-2.0".to_string(),
            total_size_bytes: 4_700_000_000,
            ollama_tag: Some("qwen2.5:7b-instruct-q4_K_M".to_string()),
            files: vec![],
            note: "Strong local reasoning & rubric generation on GPU/workstation tiers.".to_string(),
        },
        ModelAssetSpec {
            id: "duetaspan-7b-nf4".to_string(),
            label: "DuetaSpan-7B NF4 Full-Duplex Voice Engine".to_string(),
            kind: AssetKind::HfWeights,
            license: "Upstream PersonaPlex / DuetaSpan license (requires HF_TOKEN)".to_string(),
            total_size_bytes: 8_200_000_000,
            ollama_tag: None,
            files: vec![],
            note: "Full-duplex local voice model quantized to NF4 (9.84 GiB NVML peak, 59.38 ms p95 on L4 24 GB).".to_string(),
        },
    ]
}

pub fn default_models_dir() -> PathBuf {
    let base = if cfg!(windows) {
        std::env::var_os("LOCALAPPDATA")
    } else {
        None
    }
    .or_else(|| std::env::var_os("XDG_DATA_HOME"))
    .map(PathBuf::from)
    .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local").join("share")))
    .unwrap_or_else(|| PathBuf::from("."));
    models_under(&base)
}

fn models_under(base: &std::path::Path) -> PathBuf {
    let current = base.join("voice2voice-rune").join("models");
    let previous = base.join("open-interview-rune").join("models");
    if !current.exists() && previous.is_dir() {
        previous
    } else {
        current
    }
}

/// Builds a deterministic 1-button install plan for the hardware recommendation,
/// checking which artifacts are already present and SHA-256 verified on disk.
pub fn build_install_plan(
    hw: &HardwareProfile,
    rec: &ModelRecommendation,
    install_root: PathBuf,
) -> InstallPlan {
    let catalog = curated_catalog();
    let mut items = Vec::new();
    let mut total_download_bytes = 0u64;
    let mut pending_download_bytes = 0u64;

    for wanted_id in &rec.install_asset_ids {
        if let Some(spec) = catalog.iter().find(|a| &a.id == wanted_id).cloned() {
            total_download_bytes = total_download_bytes.saturating_add(spec.total_size_bytes);
            let status = inspect_item_status(&spec, &install_root, hw);
            if !matches!(status, ItemInstallStatus::AlreadyInstalledVerified) {
                pending_download_bytes =
                    pending_download_bytes.saturating_add(spec.total_size_bytes);
            }
            items.push(InstallPlanItem { spec, status });
        }
    }

    let required_gib = (pending_download_bytes / (1024 * 1024 * 1024)).saturating_add(2);
    let disk_space_ok = hw.disk_free_gib >= required_gib;

    InstallPlan {
        install_root,
        tier_label: rec.tier.label().to_string(),
        items,
        total_download_bytes,
        pending_download_bytes,
        disk_space_ok,
    }
}

fn inspect_item_status(
    spec: &ModelAssetSpec,
    install_root: &Path,
    hw: &HardwareProfile,
) -> ItemInstallStatus {
    match spec.kind {
        AssetKind::DirectFile => {
            if spec.files.is_empty() {
                return ItemInstallStatus::Pending;
            }
            let all_ok = spec.files.iter().all(|f| {
                if validate_relative_path(&f.relative_path).is_err() {
                    return false;
                }
                let p = install_root.join(&f.relative_path);
                if !p.is_file() {
                    return false;
                }
                match f.sha256.as_deref() {
                    Some(expected) if is_valid_sha256_hex(expected) => {
                        verify_file_sha256(&p, expected).unwrap_or(false)
                    }
                    _ => false,
                }
            });
            if all_ok {
                ItemInstallStatus::AlreadyInstalledVerified
            } else {
                ItemInstallStatus::Pending
            }
        }
        AssetKind::OllamaModel => {
            if !hw.tools.ollama {
                ItemInstallStatus::RequiresTool(
                    "Install Ollama first (https://ollama.com)".to_string(),
                )
            } else {
                ItemInstallStatus::Pending
            }
        }
        AssetKind::PythonPackage => {
            if !hw.tools.python3 {
                ItemInstallStatus::RequiresTool("Python 3 required for faster-whisper".to_string())
            } else {
                ItemInstallStatus::Pending
            }
        }
        AssetKind::HfWeights => {
            if !hw.tools.python3 {
                ItemInstallStatus::RequiresTool(
                    "Python 3 + HF_TOKEN required for DuetaSpan weights".to_string(),
                )
            } else if std::env::var("HF_TOKEN")
                .map(|v| v.trim().is_empty())
                .unwrap_or(true)
            {
                ItemInstallStatus::RequiresTool(
                    "Set HF_TOKEN env var to pull gated PersonaPlex/DuetaSpan weights".to_string(),
                )
            } else {
                ItemInstallStatus::Pending
            }
        }
    }
}

pub fn sha256_file(path: &Path) -> io::Result<String> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex_encode(&hasher.finalize()))
}

pub fn verify_file_sha256(path: &Path, expected_hex: &str) -> io::Result<bool> {
    if !is_valid_sha256_hex(expected_hex) {
        return Ok(false);
    }
    let actual = sha256_file(path)?;
    Ok(actual.eq_ignore_ascii_case(expected_hex.trim()))
}

/// Streams a payload from `reader` to `<dest>.part`, enforces mandatory 64-hex SHA-256
/// verification (fail-closed default), and atomically renames into `dest`.
/// Removes `.part` on any error or checksum mismatch.
pub fn write_verified_stream<R: Read, F: FnMut(u64, u64)>(
    reader: R,
    dest: &Path,
    expected_sha256: Option<&str>,
    expected_bytes: u64,
    on_progress: F,
) -> Result<String, String> {
    write_verified_stream_with_policy(
        reader,
        dest,
        expected_sha256,
        expected_bytes,
        InstallSecurityPolicy::strict(),
        on_progress,
    )
}

/// Policy-parameterized variant of `write_verified_stream`.
/// Allows skipping SHA-256 only when `policy.allow_unverified_dev_override` is explicitly `true`.
pub fn write_verified_stream_with_policy<R: Read, F: FnMut(u64, u64)>(
    mut reader: R,
    dest: &Path,
    expected_sha256: Option<&str>,
    expected_bytes: u64,
    policy: InstallSecurityPolicy,
    mut on_progress: F,
) -> Result<String, String> {
    let required_sha256 =
        validate_sha256_requirement(expected_sha256, policy.allow_unverified_dev_override)?;

    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("create parent dir failed: {e}"))?;
    }
    let part = dest.with_extension("part");
    let mut out = File::create(&part).map_err(|e| format!("create staging file failed: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    let mut total = 0u64;

    loop {
        let n = match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) => {
                let _ = fs::remove_file(&part);
                return Err(format!("stream read error: {e}"));
            }
        };
        if let Err(e) = out.write_all(&buf[..n]) {
            let _ = fs::remove_file(&part);
            return Err(format!("write staging file error: {e}"));
        }
        hasher.update(&buf[..n]);
        total = total.saturating_add(n as u64);
        on_progress(total, expected_bytes.max(total));
    }

    if let Err(e) = out.flush() {
        let _ = fs::remove_file(&part);
        return Err(format!("flush staging file failed: {e}"));
    }
    drop(out);

    let digest = hex_encode(&hasher.finalize());
    if let Some(expected) = required_sha256
        && !digest.eq_ignore_ascii_case(&expected)
    {
        let _ = fs::remove_file(&part);
        return Err(format!(
            "SHA-256 mismatch for {}: expected {}, got {}",
            dest.display(),
            expected,
            digest
        ));
    }

    fs::rename(&part, dest).map_err(|e| {
        let _ = fs::remove_file(&part);
        format!("atomic swap failed: {e}")
    })?;
    Ok(digest)
}

/// Executes a single `FileArtifactSpec` download under strict fail-closed policy:
/// mandatory valid 64-hex SHA-256 and `https://` transport (`file://` allowed for local mirrors).
pub fn install_file_artifact<F: FnMut(u64, u64)>(
    spec: &FileArtifactSpec,
    install_root: &Path,
    on_progress: F,
) -> Result<String, String> {
    install_file_artifact_with_policy(
        spec,
        install_root,
        InstallSecurityPolicy::strict(),
        on_progress,
    )
}

/// Policy-parameterized variant of `install_file_artifact`.
pub fn install_file_artifact_with_policy<F: FnMut(u64, u64)>(
    spec: &FileArtifactSpec,
    install_root: &Path,
    policy: InstallSecurityPolicy,
    on_progress: F,
) -> Result<String, String> {
    let rel_path = validate_relative_path(&spec.relative_path)?;
    let scheme = validate_download_url(&spec.source_url, policy.allow_insecure_http_dev_override)?;
    let required_sha256 =
        validate_sha256_requirement(spec.sha256.as_deref(), policy.allow_unverified_dev_override)?;

    let dest = install_root.join(rel_path);
    if dest.is_file()
        && let Some(expected) = required_sha256.as_deref()
        && verify_file_sha256(&dest, expected).unwrap_or(false)
    {
        return Ok(expected.to_string());
    }

    match scheme {
        DownloadScheme::LocalFile => {
            let trimmed = spec.source_url.trim();
            let local_path = &trimmed["file://".len()..];
            let src = File::open(local_path)
                .map_err(|e| format!("open local source {local_path}: {e}"))?;
            write_verified_stream_with_policy(
                src,
                &dest,
                required_sha256.as_deref(),
                spec.size_bytes,
                policy,
                on_progress,
            )
        }
        DownloadScheme::Https | DownloadScheme::InsecureHttp => {
            let config = ureq::Agent::config_builder()
                .https_only(!policy.allow_insecure_http_dev_override)
                .build();
            let agent: ureq::Agent = config.into();
            let response = agent
                .get(spec.source_url.trim())
                .call()
                .map_err(|e| format!("HTTPS GET {} failed: {e}", spec.source_url))?;
            let reader = response.into_body().into_reader();
            write_verified_stream_with_policy(
                reader,
                &dest,
                required_sha256.as_deref(),
                spec.size_bytes,
                policy,
                on_progress,
            )
        }
    }
}

/// Installs one catalog asset under strict fail-closed integrity and HTTPS policy.
pub fn execute_install_item<F: FnMut(u64, u64)>(
    spec: &ModelAssetSpec,
    install_root: &Path,
    on_progress: F,
) -> Result<String, String> {
    execute_install_item_with_policy(
        spec,
        install_root,
        InstallSecurityPolicy::strict(),
        on_progress,
    )
}

/// Policy-parameterized variant of `execute_install_item`.
pub fn execute_install_item_with_policy<F: FnMut(u64, u64)>(
    spec: &ModelAssetSpec,
    install_root: &Path,
    policy: InstallSecurityPolicy,
    mut on_progress: F,
) -> Result<String, String> {
    match spec.kind {
        AssetKind::DirectFile => {
            if spec.files.is_empty() {
                return Err(format!(
                    "DirectFile asset '{}' declares no file artifacts",
                    spec.id
                ));
            }
            let mut last_digest = String::new();
            for f in &spec.files {
                last_digest =
                    install_file_artifact_with_policy(f, install_root, policy, &mut on_progress)?;
            }
            Ok(format!("Verified SHA-256 ({last_digest})"))
        }
        AssetKind::OllamaModel => {
            let tag = spec
                .ollama_tag
                .as_deref()
                .ok_or_else(|| "Missing ollama tag".to_string())?;
            let out = Command::new("ollama")
                .args(["pull", tag])
                .output()
                .map_err(|e| format!("Could not run `ollama pull {tag}`: {e}"))?;
            if out.status.success() {
                on_progress(spec.total_size_bytes, spec.total_size_bytes);
                Ok(format!("Pulled Ollama model {tag}"))
            } else {
                Err(format!(
                    "ollama pull {tag} failed: {}",
                    String::from_utf8_lossy(&out.stderr).trim()
                ))
            }
        }
        AssetKind::PythonPackage => {
            let out = Command::new("python3")
                .args([
                    "-c",
                    "import faster_whisper; print(faster_whisper.__file__)",
                ])
                .output()
                .map_err(|e| format!("python3 check failed: {e}"))?;
            if out.status.success() {
                on_progress(spec.total_size_bytes, spec.total_size_bytes);
                Ok("faster-whisper already installed in active Python runtime".to_string())
            } else {
                Err("Run `pip install faster-whisper` in your voice2voice Python venv.".to_string())
            }
        }
        AssetKind::HfWeights => {
            if std::env::var("HF_TOKEN")
                .map(|v| v.trim().is_empty())
                .unwrap_or(true)
            {
                return Err(
                    "HF_TOKEN is not set; export HF_TOKEN to download gated weights.".to_string(),
                );
            }
            Ok(
                "HF_TOKEN present; DuetaSpan-7B NF4 weights will stream on first GPU launch."
                    .to_string(),
            )
        }
    }
}

pub fn format_bytes(bytes: u64) -> String {
    const GIB: f64 = 1024.0 * 1024.0 * 1024.0;
    const MIB: f64 = 1024.0 * 1024.0;
    const KIB: f64 = 1024.0;
    let b = bytes as f64;
    if b >= GIB {
        format!("{:.2} GiB", b / GIB)
    } else if b >= MIB {
        format!("{:.1} MiB", b / MIB)
    } else if b >= KIB {
        format!("{:.1} KiB", b / KIB)
    } else {
        format!("{bytes} B")
    }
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
    use oi_hardware::{GpuInfo, ToolAvailability, recommend_config};

    #[test]
    fn prefer_current_models_but_reuse_prior_installs() -> std::io::Result<()> {
        let base = std::env::temp_dir().join(format!("voice2voice-models-{}", std::process::id()));
        std::fs::create_dir(&base)?;
        let old = base.join("open-interview-rune/models");
        let current = base.join("voice2voice-rune/models");
        assert_eq!(models_under(&base), current);
        std::fs::create_dir_all(&old)?;
        assert_eq!(models_under(&base), old);
        std::fs::create_dir_all(&current)?;
        assert_eq!(models_under(&base), current);
        std::fs::remove_dir_all(base)
    }

    fn test_hw() -> HardwareProfile {
        HardwareProfile {
            os: "linux".to_string(),
            arch: "x86_64".to_string(),
            cpu_model: "Test CPU".to_string(),
            cpu_cores: 4,
            ram_total_mib: 8_192,
            ram_available_mib: 4_096,
            disk_free_gib: 50,
            gpu: GpuInfo::none(),
            tools: ToolAvailability {
                ollama: true,
                python3: true,
                piper: false,
                ffmpeg: false,
                git: true,
                voice_server_reachable: false,
                ollama_server_reachable: false,
            },
        }
    }

    #[test]
    fn atomic_verified_stream_installs_valid_and_rejects_tampered_sha256() {
        let dir = std::env::temp_dir().join(format!("oi_inst_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let payload = b"voice2voice-verified-model-payload";
        let expected = hex_encode(&Sha256::digest(payload));
        let dest = dir.join("piper/test.onnx");

        let mut progress_ticks = 0usize;
        let got = write_verified_stream(
            &payload[..],
            &dest,
            Some(&expected),
            payload.len() as u64,
            |_, _| {
                progress_ticks += 1;
            },
        )
        .unwrap();
        assert_eq!(got, expected);
        assert!(progress_ticks >= 1);
        assert!(dest.is_file());
        assert!(verify_file_sha256(&dest, &expected).unwrap());

        // Tampered hash must fail closed and leave no partial or final file.
        let bad_dest = dir.join("piper/tampered.onnx");
        let err = write_verified_stream(
            &payload[..],
            &bad_dest,
            Some("0000000000000000000000000000000000000000000000000000000000000000"),
            payload.len() as u64,
            |_, _| {},
        )
        .unwrap_err();
        assert!(err.contains("SHA-256 mismatch"));
        assert!(!bad_dest.exists());
        assert!(!bad_dest.with_extension("part").exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn install_plan_marks_verified_local_file_as_cached() {
        let dir = std::env::temp_dir().join(format!("oi_plan_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let src_file = dir.join("source.bin");
        fs::write(&src_file, b"synthetic-artifact-data").unwrap();
        let digest = sha256_file(&src_file).unwrap();
        let art = FileArtifactSpec {
            relative_path: "sub/out.bin".to_string(),
            source_url: format!("file://{}", src_file.display()),
            sha256: Some(digest.clone()),
            size_bytes: 23,
        };
        let installed = install_file_artifact(&art, &dir, |_, _| {}).unwrap();
        assert_eq!(installed, digest);

        let hw = test_hw();
        let rec = recommend_config(&hw);
        let plan = build_install_plan(&hw, &rec, dir.clone());
        assert!(plan.disk_space_ok);
        assert_eq!(plan.items.len(), rec.install_asset_ids.len());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_and_malformed_sha256_fail_closed_unless_dev_override_enabled() {
        let dir = std::env::temp_dir().join(format!("oi_nohash_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let src_file = dir.join("unhashed.bin");
        fs::write(&src_file, b"payload-without-digest").unwrap();
        let expected_digest = sha256_file(&src_file).unwrap();

        // Missing SHA-256 fails closed by default in stream, artifact, and execute_install_item.
        let stream_dest = dir.join("out/nohash_stream.bin");
        let stream_err =
            write_verified_stream(&b"payload"[..], &stream_dest, None, 7, |_, _| {}).unwrap_err();
        assert!(stream_err.contains("mandatory 64-hex SHA-256"));
        assert!(!stream_dest.exists());
        assert!(!stream_dest.with_extension("part").exists());

        let missing_spec = FileArtifactSpec {
            relative_path: "out/unhashed.bin".to_string(),
            source_url: format!("file://{}", src_file.display()),
            sha256: None,
            size_bytes: 22,
        };
        let err = install_file_artifact(&missing_spec, &dir, |_, _| {}).unwrap_err();
        assert!(err.contains("mandatory 64-hex SHA-256"));
        assert!(!dir.join("out/unhashed.bin").exists());

        let bad_hex_spec = FileArtifactSpec {
            relative_path: "out/badhex.bin".to_string(),
            source_url: format!("file://{}", src_file.display()),
            sha256: Some("deadbeef".to_string()),
            size_bytes: 22,
        };
        let bad_err = install_file_artifact(&bad_hex_spec, &dir, |_, _| {}).unwrap_err();
        assert!(bad_err.contains("64-character hexadecimal"));
        assert!(!dir.join("out/badhex.bin").exists());

        let asset = ModelAssetSpec {
            id: "test-unhashed-direct".to_string(),
            label: "Test Unhashed".to_string(),
            kind: AssetKind::DirectFile,
            license: "MIT".to_string(),
            total_size_bytes: 22,
            ollama_tag: None,
            files: vec![missing_spec.clone()],
            note: "test".to_string(),
        };
        assert!(execute_install_item(&asset, &dir, |_, _| {}).is_err());

        // Default policy has overrides disabled.
        assert_eq!(
            InstallSecurityPolicy::default(),
            InstallSecurityPolicy::strict()
        );
        assert!(!InstallSecurityPolicy::default().allow_unverified_dev_override);
        assert!(!InstallSecurityPolicy::default().allow_insecure_http_dev_override);

        // Explicit opt-in dev override permits unhashed local file mirror.
        let dev_policy = InstallSecurityPolicy {
            allow_unverified_dev_override: true,
            allow_insecure_http_dev_override: false,
        };
        let got =
            install_file_artifact_with_policy(&missing_spec, &dir, dev_policy, |_, _| {}).unwrap();
        assert_eq!(got, expected_digest);
        assert!(dir.join("out/unhashed.bin").is_file());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn plain_http_and_unsupported_schemes_fail_closed_by_default() {
        let dir = std::env::temp_dir().join(format!("oi_http_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let valid_sha = "a".repeat(64);
        let http_spec = FileArtifactSpec {
            relative_path: "models/insecure.onnx".to_string(),
            source_url: "http://example.invalid/models/insecure.onnx".to_string(),
            sha256: Some(valid_sha.clone()),
            size_bytes: 128,
        };
        let err = install_file_artifact(&http_spec, &dir, |_, _| {}).unwrap_err();
        assert!(err.contains("insecure plain http://"));
        assert!(!dir.join("models/insecure.onnx").exists());

        // Loopback plain http:// is also rejected by default; local mirrors must use file://.
        let loopback_http = FileArtifactSpec {
            relative_path: "models/local_http.onnx".to_string(),
            source_url: "http://127.0.0.1:9999/model.onnx".to_string(),
            sha256: Some(valid_sha.clone()),
            size_bytes: 128,
        };
        assert!(install_file_artifact(&loopback_http, &dir, |_, _| {}).is_err());

        // Scheme validation matrix.
        assert_eq!(
            validate_download_url("https://huggingface.co/model.onnx", false).unwrap(),
            DownloadScheme::Https
        );
        assert_eq!(
            validate_download_url("file:///tmp/model.onnx", false).unwrap(),
            DownloadScheme::LocalFile
        );
        assert!(validate_download_url("http://example.com/model.onnx", false).is_err());
        assert_eq!(
            validate_download_url("http://example.com/model.onnx", true).unwrap(),
            DownloadScheme::InsecureHttp
        );
        assert!(validate_download_url("ftp://example.com/model.onnx", true).is_err());
        assert!(validate_download_url("relative/path.onnx", true).is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn inspect_status_never_marks_missing_hash_file_as_verified() {
        let dir = std::env::temp_dir().join(format!("oi_inspect_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("piper")).unwrap();
        fs::write(dir.join("piper/nohash.onnx"), b"existing-unverified-bytes").unwrap();

        let spec = ModelAssetSpec {
            id: "nohash-asset".to_string(),
            label: "Unhashed Asset".to_string(),
            kind: AssetKind::DirectFile,
            license: "MIT".to_string(),
            total_size_bytes: 23,
            ollama_tag: None,
            files: vec![FileArtifactSpec {
                relative_path: "piper/nohash.onnx".to_string(),
                source_url: "https://example.invalid/nohash.onnx".to_string(),
                sha256: None,
                size_bytes: 23,
            }],
            note: "test".to_string(),
        };
        let status = inspect_item_status(&spec, &dir, &test_hw());
        assert_eq!(status, ItemInstallStatus::Pending);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn path_traversal_relative_path_is_rejected() {
        let dir = std::env::temp_dir().join(format!("oi_trav_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let src_file = dir.join("safe.bin");
        fs::write(&src_file, b"payload").unwrap();
        let digest = sha256_file(&src_file).unwrap();
        let evil = FileArtifactSpec {
            relative_path: "../escaped.bin".to_string(),
            source_url: format!("file://{}", src_file.display()),
            sha256: Some(digest),
            size_bytes: 7,
        };
        let err = install_file_artifact(&evil, &dir, |_, _| {}).unwrap_err();
        assert!(err.contains("path traversal"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn curated_catalog_direct_files_enforce_https_and_valid_sha256() {
        for asset in curated_catalog() {
            if asset.kind == AssetKind::DirectFile {
                assert!(!asset.files.is_empty());
                for file in &asset.files {
                    assert_eq!(
                        validate_download_url(&file.source_url, false).unwrap(),
                        DownloadScheme::Https
                    );
                    assert!(
                        validate_sha256_requirement(file.sha256.as_deref(), false)
                            .unwrap()
                            .is_some()
                    );
                    assert!(validate_relative_path(&file.relative_path).is_ok());
                }
            }
        }
    }
}
