//! Auto-updater state machine, GitHub Releases `latest.json` manifest parser,
//! semver & channel policy, SHA-256 verification, and atomic rollback-safe binary swap.
//!
//! Modeled after `anomalyco/opencode-rune/features/updater`.

use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;

pub const DEFAULT_RELEASE_FEED_URL: &str =
    "https://github.com/rookiepirate71-droid/open-interview/releases/latest/download/latest.json";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ReleaseChannel {
    Stable,
    Beta,
    Nightly,
}

impl ReleaseChannel {
    pub const ALL: [ReleaseChannel; 3] = [Self::Stable, Self::Beta, Self::Nightly];

    pub fn label(self) -> &'static str {
        match self {
            Self::Stable => "Stable",
            Self::Beta => "Beta",
            Self::Nightly => "Nightly",
        }
    }

    pub fn accepts_manifest_channel(self, incoming: ReleaseChannel) -> bool {
        match self {
            Self::Stable => matches!(incoming, ReleaseChannel::Stable),
            Self::Beta => matches!(incoming, ReleaseChannel::Stable | ReleaseChannel::Beta),
            Self::Nightly => true,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TargetArtifact {
    pub url: String,
    pub sha256: String,
    pub size_bytes: u64,
    pub archive_kind: String,
    pub file_name: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReleaseManifest {
    pub schema_version: u32,
    pub version: String,
    pub channel: ReleaseChannel,
    pub published_at: String,
    pub release_notes: String,
    pub min_updater_version: String,
    pub targets: BTreeMap<String, TargetArtifact>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UpdateOffer {
    pub version: String,
    pub channel: ReleaseChannel,
    pub published_at: String,
    pub release_notes: String,
    pub target: String,
    pub artifact: TargetArtifact,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum UpdateDecision {
    UpToDate {
        current: String,
        latest: String,
    },
    Available(UpdateOffer),
    UnsupportedTarget {
        target: String,
    },
    ChannelFiltered {
        subscribed: ReleaseChannel,
        manifest: ReleaseChannel,
    },
    UpdaterTooOld {
        current: String,
        required: String,
    },
    InvalidManifest(String),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum UpdaterState {
    Idle,
    Checking,
    UpToDate {
        checked_version: String,
    },
    Available(UpdateOffer),
    Downloading {
        version: String,
        bytes_done: u64,
        bytes_total: u64,
    },
    ReadyToRestart {
        version: String,
        staged_path: PathBuf,
    },
    Error(String),
}

pub fn current_target_triple() -> &'static str {
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    {
        "x86_64-unknown-linux-gnu"
    }
    #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
    {
        "aarch64-unknown-linux-gnu"
    }
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        "aarch64-apple-darwin"
    }
    #[cfg(all(target_os = "macos", target_arch = "x86_64"))]
    {
        "x86_64-apple-darwin"
    }
    #[cfg(all(target_os = "windows", target_arch = "x86_64"))]
    {
        if cfg!(target_env = "gnu") {
            "x86_64-pc-windows-gnu"
        } else {
            "x86_64-pc-windows-msvc"
        }
    }
    #[cfg(not(any(
        all(target_os = "linux", target_arch = "x86_64"),
        all(target_os = "linux", target_arch = "aarch64"),
        all(target_os = "macos", target_arch = "aarch64"),
        all(target_os = "macos", target_arch = "x86_64"),
        all(target_os = "windows", target_arch = "x86_64"),
    )))]
    {
        "unknown-target"
    }
}

pub fn parse_manifest_json(raw: &str) -> Result<ReleaseManifest, String> {
    let manifest: ReleaseManifest =
        serde_json::from_str(raw).map_err(|e| format!("Invalid release manifest JSON: {e}"))?;
    if manifest.schema_version != 1 {
        return Err(format!(
            "Unsupported manifest schema_version {}",
            manifest.schema_version
        ));
    }
    Ok(manifest)
}

/// Evaluates whether a parsed `ReleaseManifest` offers a valid update for `current_version`.
pub fn evaluate_manifest(
    current_version: &str,
    subscribed_channel: ReleaseChannel,
    target_triple: &str,
    manifest: &ReleaseManifest,
) -> UpdateDecision {
    let Ok(cur) = Version::parse(current_version.trim_start_matches('v')) else {
        return UpdateDecision::InvalidManifest(format!(
            "Invalid current version {current_version}"
        ));
    };
    let Ok(latest) = Version::parse(manifest.version.trim_start_matches('v')) else {
        return UpdateDecision::InvalidManifest(format!(
            "Invalid manifest version {}",
            manifest.version
        ));
    };
    let Ok(min_updater) = Version::parse(manifest.min_updater_version.trim_start_matches('v'))
    else {
        return UpdateDecision::InvalidManifest(format!(
            "Invalid min_updater_version {}",
            manifest.min_updater_version
        ));
    };

    if cur < min_updater {
        return UpdateDecision::UpdaterTooOld {
            current: cur.to_string(),
            required: min_updater.to_string(),
        };
    }
    if !subscribed_channel.accepts_manifest_channel(manifest.channel) {
        return UpdateDecision::ChannelFiltered {
            subscribed: subscribed_channel,
            manifest: manifest.channel,
        };
    }
    if latest <= cur {
        return UpdateDecision::UpToDate {
            current: cur.to_string(),
            latest: latest.to_string(),
        };
    }

    let Some(artifact) = manifest.targets.get(target_triple).cloned() else {
        return UpdateDecision::UnsupportedTarget {
            target: target_triple.to_string(),
        };
    };
    if !is_valid_sha256_hex(&artifact.sha256) {
        return UpdateDecision::InvalidManifest(format!(
            "Artifact for {target_triple} missing valid 64-hex SHA-256 digest"
        ));
    }

    UpdateDecision::Available(UpdateOffer {
        version: latest.to_string(),
        channel: manifest.channel,
        published_at: manifest.published_at.clone(),
        release_notes: manifest.release_notes.clone(),
        target: target_triple.to_string(),
        artifact,
    })
}

/// Fetches the live release manifest over HTTPS (rustls) and evaluates it against current version.
pub fn check_remote_feed(
    feed_url: &str,
    current_version: &str,
    channel: ReleaseChannel,
) -> Result<UpdateDecision, String> {
    let resp = ureq::get(feed_url)
        .call()
        .map_err(|e| format!("Update check failed ({feed_url}): {e}"))?;
    let body = resp
        .into_body()
        .read_to_string()
        .map_err(|e| format!("Failed reading update manifest: {e}"))?;
    let manifest = parse_manifest_json(&body)?;
    Ok(evaluate_manifest(
        current_version,
        channel,
        current_target_triple(),
        &manifest,
    ))
}

/// Streams an update payload into `staging_dir`, verifies its SHA-256 against `artifact.sha256`,
/// and returns the verified staged file path (or deletes it on mismatch).
pub fn stage_verified_payload<R: Read, F: FnMut(u64, u64)>(
    mut reader: R,
    artifact: &TargetArtifact,
    staging_dir: &Path,
    mut on_progress: F,
) -> Result<PathBuf, String> {
    if !is_valid_sha256_hex(&artifact.sha256) {
        return Err("Refusing to stage update without valid SHA-256 digest".to_string());
    }
    fs::create_dir_all(staging_dir).map_err(|e| format!("create staging dir failed: {e}"))?;
    let part = staging_dir.join(format!("{}.part", artifact.file_name));
    let final_path = staging_dir.join(&artifact.file_name);

    let mut out = File::create(&part).map_err(|e| format!("create staged file failed: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    let mut done = 0u64;

    loop {
        let n = match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) => {
                let _ = fs::remove_file(&part);
                return Err(format!("read update payload failed: {e}"));
            }
        };
        if let Err(e) = out.write_all(&buf[..n]) {
            let _ = fs::remove_file(&part);
            return Err(format!("write update payload failed: {e}"));
        }
        hasher.update(&buf[..n]);
        done = done.saturating_add(n as u64);
        on_progress(done, artifact.size_bytes.max(done));
    }
    drop(out);

    let actual_hex = hex_encode(&hasher.finalize());
    if !actual_hex.eq_ignore_ascii_case(&artifact.sha256) {
        let _ = fs::remove_file(&part);
        return Err(format!(
            "Update SHA-256 verification failed: expected {}, got {}",
            artifact.sha256, actual_hex
        ));
    }
    fs::rename(&part, &final_path).map_err(|e| {
        let _ = fs::remove_file(&part);
        format!("finalize staged update failed: {e}")
    })?;
    Ok(final_path)
}

/// Atomically swaps `staged_binary` over `target_exe`, keeping `<target_exe>.bak` for rollback.
pub fn swap_binary_with_rollback(
    target_exe: &Path,
    staged_binary: &Path,
) -> Result<PathBuf, String> {
    if !staged_binary.is_file() {
        return Err(format!(
            "Staged binary missing: {}",
            staged_binary.display()
        ));
    }
    let backup = target_exe.with_extension("bak");
    if backup.exists() {
        let _ = fs::remove_file(&backup);
    }
    if target_exe.exists() {
        fs::rename(target_exe, &backup)
            .map_err(|e| format!("Failed creating rollback backup {}: {e}", backup.display()))?;
    }
    if let Err(e) = fs::copy(staged_binary, target_exe) {
        if backup.exists() {
            let _ = fs::rename(&backup, target_exe);
        }
        return Err(format!(
            "Failed installing replacement binary (rolled back): {e}"
        ));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(target_exe, fs::Permissions::from_mode(0o755));
    }
    Ok(backup)
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AppliedUpdate {
    pub version: String,
    pub target: String,
    pub sha256: String,
    pub staged_archive: PathBuf,
    pub replaced_exe: PathBuf,
    pub backup_exe: PathBuf,
}

/// Downloads an offered update archive over HTTP(S) and verifies its SHA-256 digest before staging.
pub fn download_and_stage_update<F: FnMut(u64, u64)>(
    offer: &UpdateOffer,
    staging_dir: &Path,
    on_progress: F,
) -> Result<PathBuf, String> {
    let resp = ureq::get(&offer.artifact.url)
        .call()
        .map_err(|e| format!("Download update {} failed: {e}", offer.artifact.url))?;
    let reader = resp.into_body().into_reader();
    stage_verified_payload(reader, &offer.artifact, staging_dir, on_progress)
}

/// Extracts `binary_name` from a verified `tar.gz`, `zip`, or `raw` update archive.
pub fn extract_binary_from_archive(
    archive_path: &Path,
    archive_kind: &str,
    extract_dir: &Path,
    binary_name: &str,
) -> Result<PathBuf, String> {
    if archive_kind == "raw" {
        return Ok(archive_path.to_path_buf());
    }
    if extract_dir.exists() {
        let _ = fs::remove_dir_all(extract_dir);
    }
    fs::create_dir_all(extract_dir).map_err(|e| format!("create extract dir failed: {e}"))?;

    match archive_kind {
        "tar.gz" => {
            let out = Command::new("tar")
                .args([
                    "-xzf",
                    &archive_path.to_string_lossy(),
                    "-C",
                    &extract_dir.to_string_lossy(),
                ])
                .output()
                .map_err(|e| format!("failed invoking tar: {e}"))?;
            if !out.status.success() {
                return Err(format!(
                    "tar extraction failed: {}",
                    String::from_utf8_lossy(&out.stderr).trim()
                ));
            }
        }
        "zip" => {
            #[cfg(windows)]
            let out = Command::new("powershell")
                .args([
                    "-NoProfile",
                    "-Command",
                    &format!(
                        "Expand-Archive -Force -Path '{}' -DestinationPath '{}'",
                        archive_path.display(),
                        extract_dir.display()
                    ),
                ])
                .output()
                .map_err(|e| format!("failed invoking Expand-Archive: {e}"))?;
            #[cfg(not(windows))]
            let out = Command::new("unzip")
                .args([
                    "-o",
                    &archive_path.to_string_lossy(),
                    "-d",
                    &extract_dir.to_string_lossy(),
                ])
                .output()
                .map_err(|e| format!("failed invoking unzip: {e}"))?;
            if !out.status.success() {
                return Err(format!(
                    "zip extraction failed: {}",
                    String::from_utf8_lossy(&out.stderr).trim()
                ));
            }
        }
        other => return Err(format!("Unsupported archive kind: {other}")),
    }

    find_file_recursive(extract_dir, binary_name).ok_or_else(|| {
        format!(
            "Extracted archive {} did not contain expected binary '{binary_name}'",
            archive_path.display()
        )
    })
}

fn find_file_recursive(dir: &Path, filename: &str) -> Option<PathBuf> {
    let entries = fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_file() && p.file_name().and_then(|n| n.to_str()) == Some(filename) {
            return Some(p);
        }
        if p.is_dir()
            && let Some(found) = find_file_recursive(&p, filename)
        {
            return Some(found);
        }
    }
    None
}

/// Complete end-to-end self-update: fetch manifest, verify semver/channel, download archive,
/// verify SHA-256, extract binary, and atomically swap `target_exe` keeping `<target_exe>.bak`.
pub fn apply_update_from_feed<F: FnMut(u64, u64)>(
    feed_url: &str,
    current_version: &str,
    channel: ReleaseChannel,
    target_exe: &Path,
    staging_dir: &Path,
    on_progress: F,
) -> Result<AppliedUpdate, String> {
    let decision = check_remote_feed(feed_url, current_version, channel)?;
    let offer = match decision {
        UpdateDecision::Available(offer) => offer,
        UpdateDecision::UpToDate { current, latest } => {
            return Err(format!(
                "Already up to date (current {current}, latest {latest})"
            ));
        }
        UpdateDecision::ChannelFiltered {
            subscribed,
            manifest,
        } => {
            return Err(format!(
                "Update filtered by channel (subscribed {}, feed {})",
                subscribed.label(),
                manifest.label()
            ));
        }
        UpdateDecision::UnsupportedTarget { target } => {
            return Err(format!("No target artifact in manifest for {target}"));
        }
        UpdateDecision::UpdaterTooOld { current, required } => {
            return Err(format!(
                "Updater {current} older than minimum required {required}"
            ));
        }
        UpdateDecision::InvalidManifest(msg) => return Err(msg),
    };

    let staged_archive = download_and_stage_update(&offer, staging_dir, on_progress)?;
    let extract_dir = staging_dir.join(format!("extract-{}", offer.version));
    let bin_name = if cfg!(windows) {
        "open-interview-rune.exe"
    } else {
        "open-interview-rune"
    };
    let extracted_bin = extract_binary_from_archive(
        &staged_archive,
        &offer.artifact.archive_kind,
        &extract_dir,
        bin_name,
    )?;
    let backup_exe = swap_binary_with_rollback(target_exe, &extracted_bin)?;
    Ok(AppliedUpdate {
        version: offer.version,
        target: offer.target,
        sha256: offer.artifact.sha256,
        staged_archive,
        replaced_exe: target_exe.to_path_buf(),
        backup_exe,
    })
}

fn is_valid_sha256_hex(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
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

    fn sample_manifest(version: &str, channel: ReleaseChannel, sha: &str) -> ReleaseManifest {
        let mut targets = BTreeMap::new();
        targets.insert(
            "x86_64-unknown-linux-gnu".to_string(),
            TargetArtifact {
                url: "https://example.invalid/open-interview-rune.tar.gz".to_string(),
                sha256: sha.to_string(),
                size_bytes: 128,
                archive_kind: "tar.gz".to_string(),
                file_name: "open-interview-rune.tar.gz".to_string(),
            },
        );
        ReleaseManifest {
            schema_version: 1,
            version: version.to_string(),
            channel,
            published_at: "2026-12-06T16:00:00Z".to_string(),
            release_notes: "Performance and voice mode improvements.".to_string(),
            min_updater_version: "0.1.0".to_string(),
            targets,
        }
    }

    #[test]
    fn evaluates_semver_and_channel_rules_strictly() {
        let good_sha = "a".repeat(64);
        let stable_new = sample_manifest("0.2.0", ReleaseChannel::Stable, &good_sha);
        let decision = evaluate_manifest(
            "0.1.0",
            ReleaseChannel::Stable,
            "x86_64-unknown-linux-gnu",
            &stable_new,
        );
        assert!(matches!(decision, UpdateDecision::Available(ref o) if o.version == "0.2.0"));

        let same = evaluate_manifest(
            "0.2.0",
            ReleaseChannel::Stable,
            "x86_64-unknown-linux-gnu",
            &stable_new,
        );
        assert!(matches!(same, UpdateDecision::UpToDate { .. }));

        // Stable channel refuses beta manifest.
        let beta = sample_manifest("0.3.0-beta.1", ReleaseChannel::Beta, &good_sha);
        let filtered = evaluate_manifest(
            "0.1.0",
            ReleaseChannel::Stable,
            "x86_64-unknown-linux-gnu",
            &beta,
        );
        assert!(matches!(filtered, UpdateDecision::ChannelFiltered { .. }));

        // Beta channel accepts beta manifest.
        let beta_ok = evaluate_manifest(
            "0.1.0",
            ReleaseChannel::Beta,
            "x86_64-unknown-linux-gnu",
            &beta,
        );
        assert!(matches!(beta_ok, UpdateDecision::Available(_)));
    }

    #[test]
    fn staging_verifies_sha256_and_binary_swap_keeps_rollback_backup() {
        let dir = std::env::temp_dir().join(format!("oi_upd_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let new_bytes = b"new-open-interview-rune-binary-v0.2.0";
        let sha = hex_encode(&Sha256::digest(new_bytes));
        let artifact = TargetArtifact {
            url: "https://example.invalid/bin".to_string(),
            sha256: sha,
            size_bytes: new_bytes.len() as u64,
            archive_kind: "raw".to_string(),
            file_name: "open-interview-rune-new".to_string(),
        };

        let staged = stage_verified_payload(&new_bytes[..], &artifact, &dir, |_, _| {}).unwrap();
        assert!(staged.is_file());

        // Tampered payload rejected before staging.
        let bad = stage_verified_payload(&b"tampered"[..], &artifact, &dir, |_, _| {});
        assert!(bad.is_err());

        // Atomic swap with rollback backup.
        let target_exe = dir.join("open-interview-rune");
        fs::write(&target_exe, b"old-binary-v0.1.0").unwrap();
        let backup = swap_binary_with_rollback(&target_exe, &staged).unwrap();
        assert_eq!(fs::read(&target_exe).unwrap(), new_bytes);
        assert_eq!(fs::read(&backup).unwrap(), b"old-binary-v0.1.0");

        let _ = fs::remove_dir_all(&dir);
    }
}
