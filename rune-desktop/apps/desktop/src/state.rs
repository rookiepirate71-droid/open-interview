//! Reactive application state for the Voice2Voice Rune desktop application.

use oi_hardware::{HardwareProfile, ModelRecommendation, probe_local_hardware, recommend_config};
use oi_installer::{
    InstallPlan, ItemInstallStatus, build_install_plan, default_models_dir, execute_install_item,
};
use oi_updater::{
    DEFAULT_RELEASE_FEED_URL, ReleaseChannel, UpdateDecision, UpdaterState, check_remote_feed,
    download_and_stage_update, extract_binary_from_archive, swap_binary_with_rollback,
};
use oi_vault::{ByokVault, ProviderId, redact_for_cloud_prompt};
use oi_voice_core::{
    DeliveryTelemetry, GatewayStatus, SessionLifecycle, SessionState, VoiceMode, poll_local_gateway,
};
use rune::AppHandle;
use std::path::PathBuf;

pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Screen {
    Studio,
    Profiles,
    Models,
    Settings,
    Byok,
    Privacy,
    Terms,
    Hardware,
    Installer,
    Monitor,
    Updates,
}
impl Screen {
    pub const ALL: [Self; 11] = [
        Self::Studio,
        Self::Profiles,
        Self::Models,
        Self::Settings,
        Self::Byok,
        Self::Privacy,
        Self::Terms,
        Self::Hardware,
        Self::Installer,
        Self::Monitor,
        Self::Updates,
    ];
    pub fn key(self) -> &'static str {
        match self {
            Self::Studio => "nav-studio",
            Self::Profiles => "nav-profiles",
            Self::Models => "nav-models",
            Self::Settings => "nav-settings",
            Self::Byok => "nav-byok",
            Self::Privacy => "nav-privacy",
            Self::Terms => "nav-terms",
            Self::Hardware => "nav-hardware",
            Self::Installer => "nav-installer",
            Self::Monitor => "nav-monitor",
            Self::Updates => "nav-updates",
        }
    }
    pub fn label(self) -> &'static str {
        match self {
            Self::Studio => "Studio",
            Self::Profiles => "Profiles",
            Self::Models => "Models",
            Self::Settings => "General",
            Self::Byok => "API keys",
            Self::Privacy => "Privacy & security",
            Self::Terms => "Terms of use",
            Self::Hardware => "Hardware",
            Self::Installer => "Downloads",
            Self::Monitor => "Diagnostics",
            Self::Updates => "Updates",
        }
    }
}
pub struct AppState {
    pub library: crate::library::Library,
    pub search: Option<rune::TextEdit>,
    pub compact: bool,
    pub confirm_new: bool,
    pub account: crate::account::Account,
    pub orb: crate::orb::Orb,
    pub opening: Option<crate::opening::Opening>,
    #[cfg(windows)]
    pub practice: crate::windows_voice::Practice,
    pub app_handle: Option<AppHandle<AppState>>,
    pub screen: Screen,
    pub dark_mode: bool,
    pub hardware: HardwareProfile,
    // The L4 preview changes the displayed hardware, never the physical launch limit.
    pub(crate) detected_ram_mib: u64,
    pub recommendation: ModelRecommendation,
    pub install_plan: InstallPlan,
    pub installer_running: bool,
    pub installer_banner: String,
    pub vault: ByokVault,
    pub selected_provider: ProviderId,
    pub key_draft_input: rune::TextEdit,
    pub key_draft_preview_banner: String,
    pub redaction_demo_output: String,
    pub session: SessionState,
    pub telemetry: DeliveryTelemetry,
    pub gateway: GatewayStatus,
    pub release_channel: ReleaseChannel,
    pub auto_check_updates: bool,
    pub feed_url: String,
    pub updater_state: UpdaterState,
    pub status_toast: String,
}

impl AppState {
    pub fn isolated<T>(run: impl FnOnce(Self) -> std::io::Result<T>) -> std::io::Result<T> {
        // Never open a previous run's vault, even after an interrupted capture.
        let root = std::env::temp_dir().join(format!("oi-agent-{}", std::process::id()));
        std::fs::create_dir(&root)?;
        let state = Self::with_vault_path(None, root.join("vault.json"), root.join("models"));
        let outcome = run(state);
        std::fs::remove_dir_all(root)?;
        outcome
    }

    pub fn new(app_handle: Option<AppHandle<AppState>>) -> Self {
        Self::with_vault_path(
            app_handle,
            ByokVault::default_vault_path(),
            default_models_dir(),
        )
    }

    pub fn with_vault_path(
        app_handle: Option<AppHandle<AppState>>,
        vault_path: PathBuf,
        models_dir: PathBuf,
    ) -> Self {
        let hardware = probe_local_hardware(&models_dir);
        let recommendation = recommend_config(&hardware);
        let install_plan = build_install_plan(&hardware, &recommendation, models_dir);
        let account = crate::account::Account::load(&vault_path);
        let vault = ByokVault::load_or_create(vault_path);
        let sample_prompt = "Candidate alex.rivera@example.com (+1-415-555-0142, https://github.com/arivera) solving Raft leader election.";
        let redaction_demo_output = redact_for_cloud_prompt(sample_prompt);

        Self {
            #[cfg(windows)]
            practice:Default::default(),
            opening: (app_handle.is_some() && !account.saved.still).then(crate::opening::Opening::new),
            app_handle,
            screen: Screen::Studio,
            dark_mode: account.saved.dark,
            orb:Default::default(),
            detected_ram_mib: hardware.ram_total_mib,
            hardware,
            recommendation,
            install_plan,
            installer_running: false,
            installer_banner: "Ready — click Install Recommended Stack to fetch and SHA-256 verify your tier bundle.".to_string(),
            selected_provider: vault.state().active_provider,
            vault,
            key_draft_input: rune::TextEdit::new(""),
            key_draft_preview_banner: "Shared by all profiles. On Windows, re-save older keys to add Windows account protection.".to_string(),
            redaction_demo_output,
            session: {let mut s=SessionState::default();s.mode=account.profile().mode;s},
            telemetry: DeliveryTelemetry::default(),
            gateway: GatewayStatus::default(),
            release_channel: account.saved.channel,
            auto_check_updates: account.saved.check_updates,
            library:Default::default(),compact:false,search:None,confirm_new:false,
            account,
            feed_url: DEFAULT_RELEASE_FEED_URL.to_string(),
            updater_state: UpdaterState::Idle,
            status_toast:String::new(),
        }
    }

    pub fn refresh_hardware_sync(&mut self) {
        let root = self.install_plan.install_root.clone();
        self.hardware = probe_local_hardware(&root);
        self.detected_ram_mib = self.hardware.ram_total_mib;
        self.recommendation = recommend_config(&self.hardware);
        self.install_plan = build_install_plan(&self.hardware, &self.recommendation, root);
        self.status_toast = format!(
            "Hardware re-scanned: {}",
            self.recommendation.tier.short_badge()
        );
    }

    pub fn spawn_hardware_rescan(&mut self) {
        let Some(handle) = self.app_handle.clone() else {
            self.refresh_hardware_sync();
            return;
        };
        let root = self.install_plan.install_root.clone();
        self.status_toast = "Probing CPU, RAM, GPU, disk, and local binaries...".to_string();
        let _ = rune::task::spawn("oi-hardware-probe", move || {
            let hw = probe_local_hardware(&root);
            let rec = recommend_config(&hw);
            let plan = build_install_plan(&hw, &rec, root);
            handle.update(move |s, _| {
                s.detected_ram_mib = hw.ram_total_mib;
                s.hardware = hw;
                s.recommendation = rec;
                s.install_plan = plan;
                s.status_toast = format!(
                    "Hardware probe complete: {}",
                    s.recommendation.tier.short_badge()
                );
            });
        });
    }

    pub fn spawn_one_button_install(&mut self) {
        if self.installer_running {
            return;
        }
        if !self.install_plan.disk_space_ok {
            self.installer_banner =
                "Blocked: insufficient free disk space for recommended bundle.".to_string();
            return;
        }
        let Some(handle) = self.app_handle.clone() else {
            self.installer_banner =
                "Headless test mode: 1-button installer plan validated.".to_string();
            return;
        };
        self.installer_running = true;
        self.installer_banner = "Running 1-button install with SHA-256 verification...".to_string();
        let specs: Vec<_> = self
            .install_plan
            .items
            .iter()
            .enumerate()
            .map(|(i, item)| (i, item.spec.clone(), item.status.clone()))
            .collect();
        let root = self.install_plan.install_root.clone();

        let _ = rune::task::spawn("oi-one-button-install", move || {
            let mut installed_count = 0usize;
            let mut issue_count = 0usize;
            for (idx, spec, prev_status) in specs {
                if matches!(prev_status, ItemInstallStatus::AlreadyInstalledVerified) {
                    installed_count += 1;
                    continue;
                }
                let h_prog = handle.clone();
                let res = execute_install_item(&spec, &root, |done, total| {
                    h_prog.update(move |s, _| {
                        if let Some(item) = s.install_plan.items.get_mut(idx) {
                            item.status = ItemInstallStatus::Downloading {
                                bytes_done: done,
                                bytes_total: total,
                            };
                        }
                    });
                });
                let final_status = match res {
                    Ok(_) => {
                        installed_count += 1;
                        ItemInstallStatus::Installed
                    }
                    Err(msg) => {
                        issue_count += 1;
                        ItemInstallStatus::Failed(msg)
                    }
                };
                handle.update(move |s, _| {
                    if let Some(item) = s.install_plan.items.get_mut(idx) {
                        item.status = final_status;
                    }
                });
            }
            handle.update(move |s, _| {
                s.installer_running = false;
                s.installer_banner = if issue_count == 0 {
                    format!("1-button install complete: {installed_count} asset(s) verified and ready.")
                } else {
                    format!(
                        "Completed with {installed_count} ready and {issue_count} item(s) requiring local runtime setup."
                    )
                };
                s.status_toast = s.installer_banner.clone();
            });
        });
    }

    pub fn spawn_update_check(&mut self) {
        let Some(handle) = self.app_handle.clone() else {
            self.updater_state = UpdaterState::UpToDate {
                checked_version: APP_VERSION.to_string(),
            };
            return;
        };
        self.updater_state = UpdaterState::Checking;
        self.status_toast = format!("Checking {} release feed...", self.release_channel.label());
        let feed = self.feed_url.clone();
        let chan = self.release_channel;
        let _ = rune::task::spawn("oi-updater-check", move || {
            let result = check_remote_feed(&feed, APP_VERSION, chan);
            handle.update(move |s, _| match result {
                Ok(UpdateDecision::UpToDate { latest, .. }) => {
                    s.updater_state = UpdaterState::UpToDate {
                        checked_version: latest,
                    };
                    s.status_toast = format!("Up to date (v{APP_VERSION}).");
                }
                Ok(UpdateDecision::Available(offer)) => {
                    s.status_toast = format!("Update available: v{}", offer.version);
                    s.updater_state = UpdaterState::Available(offer);
                }
                Ok(UpdateDecision::ChannelFiltered { manifest, .. }) => {
                    s.updater_state = UpdaterState::UpToDate {
                        checked_version: APP_VERSION.to_string(),
                    };
                    s.status_toast = format!(
                        "Latest feed is {} channel; staying on {}.",
                        manifest.label(),
                        s.release_channel.label()
                    );
                }
                Ok(UpdateDecision::UnsupportedTarget { target }) => {
                    s.updater_state =
                        UpdaterState::Error(format!("No binary published yet for {target}."));
                }
                Ok(UpdateDecision::UpdaterTooOld { required, .. }) => {
                    s.updater_state = UpdaterState::Error(format!(
                        "Manual upgrade needed: manifest requires updater >= v{required}."
                    ));
                }
                Ok(UpdateDecision::InvalidManifest(msg)) | Err(msg) => {
                    s.updater_state = UpdaterState::Error(msg);
                }
            });
        });
    }

    pub fn spawn_install_available_update(&mut self) {
        let offer = match &self.updater_state {
            UpdaterState::Available(offer) => offer.clone(),
            _ => return,
        };
        let Some(handle) = self.app_handle.clone() else {
            return;
        };
        let ver = offer.version.clone();
        self.updater_state = UpdaterState::Downloading {
            version: ver.clone(),
            bytes_done: 0,
            bytes_total: offer.artifact.size_bytes,
        };
        self.status_toast = format!("Downloading & SHA-256 verifying v{ver}...");
        let staging_dir = std::env::temp_dir().join("open-interview-rune-updates");
        let _ = rune::task::spawn("oi-updater-install", move || {
            let h_prog = handle.clone();
            let v_prog = ver.clone();
            let staged = download_and_stage_update(&offer, &staging_dir, move |done, total| {
                let v = v_prog.clone();
                h_prog.update(move |s, _| {
                    s.updater_state = UpdaterState::Downloading {
                        version: v,
                        bytes_done: done,
                        bytes_total: total,
                    };
                });
            });
            let result = staged.and_then(|archive| {
                let extract_dir = staging_dir.join(format!("extract-{ver}"));
                let bin_name = if cfg!(windows) {
                    "open-interview-rune.exe"
                } else {
                    "open-interview-rune"
                };
                let extracted = extract_binary_from_archive(
                    &archive,
                    &offer.artifact.archive_kind,
                    &extract_dir,
                    bin_name,
                )?;
                let current_exe = std::env::current_exe()
                    .map_err(|e| format!("resolve current_exe failed: {e}"))?;
                let _backup = swap_binary_with_rollback(&current_exe, &extracted)?;
                Ok(current_exe)
            });
            handle.update(move |s, _| match result {
                Ok(path) => {
                    s.updater_state = UpdaterState::ReadyToRestart {
                        version: ver.clone(),
                        staged_path: path,
                    };
                    s.status_toast =
                        format!("Update v{ver} verified & swapped; restart to launch.");
                }
                Err(msg) => {
                    s.updater_state = UpdaterState::Error(msg.clone());
                    s.status_toast = msg;
                }
            });
        });
    }

    pub fn spawn_gateway_poll(&mut self) {
        let Some(handle) = self.app_handle.clone() else {
            return;
        };
        let base_url = self.gateway.base_url.clone();
        let _ = rune::task::spawn("oi-gateway-poll", move || {
            let status = poll_local_gateway(&base_url);
            handle.update(move |s, _| {
                s.gateway = status;
            });
        });
    }

    pub fn select_mode(&mut self, mode: VoiceMode) {
        if self.session.session_active && self.session.mode == mode {
            return;
        }
        match self.session.request_mode_switch(mode) {
            Ok(()) => {
                self.forget();
                self.account.current().mode = mode;
                self.persist();
            }
            Err(msg) => {
                self.status_toast = msg;
            }
        }
    }

    pub fn toggle_session(&mut self) {
        self.run_session(false);
    }

    pub fn can_start_live_interview(&self) -> bool {
        cfg!(windows)
            && !self.session.session_active
            && self.session.mode == VoiceMode::Interview
            && self.detected_ram_mib > oi_hardware::TURN_BASED_MAX_RAM_MIB
    }

    #[cfg(windows)]
    pub fn start_live_interview(&mut self) {
        if self.can_start_live_interview() {
            self.run_session(true);
        }
    }

    fn run_session(&mut self, _live: bool) {
        if self.session.session_active {
            #[cfg(windows)]
            {
                self.practice.stop();
                self.orb.reset();
                self.practice.status = "Stopped. Microphone released.".into();
            }
            self.session.stop_session();
            self.status_toast = "Voice session ended; mode lock released.".to_string();
        } else {
            // Windows practice calls the local speech engine without a configured provider.
            #[cfg(not(windows))]
            if let oi_vault::AuthorizationDecision::Denied(reason) = self
                .vault
                .authorize_call(self.vault.state().active_provider, 0.05)
            {
                self.status_toast = reason;
                return;
            }
            if self.session.lifecycle == SessionLifecycle::Closed {
                let _ = self.session.reset_to_idle();
            }
            match self.session.start_session(self.session.mode) {
                Ok(()) => {
                    self.status_toast = format!(
                        "Session started in {} (mode-locked, scoring disabled until verified).",
                        self.session.mode.title()
                    );
                    #[cfg(windows)]
                    if let Err(e) = self.start_practice(_live) {
                        self.practice.status = format!("Error: {e}");
                        self.session.stop_session();
                        self.status_toast = e;
                    }
                }
                Err(e) => self.status_toast = e,
            }
        }
    }

    pub fn toggle_cloud_consent(&mut self) {
        let next = !self.vault.state().cloud_audio_consent;
        self.vault.state_mut().cloud_audio_consent = next;
        if let Err(e) = self.vault.save() {
            self.vault.state_mut().cloud_audio_consent = !next;
            self.status_toast = e;
            return;
        }
        self.status_toast = if next {
            "Cloud permissions enabled for this device.".to_string()
        } else {
            "Cloud permissions revoked.".to_string()
        };
    }

    pub fn toggle_prompt_redaction(&mut self) {
        let next = !self.vault.state().redact_cloud_prompts;
        self.vault.state_mut().redact_cloud_prompts = next;
        if let Err(e) = self.vault.save() {
            self.vault.state_mut().redact_cloud_prompts = !next;
            self.status_toast = e
        }
    }

    pub fn adjust_daily_budget(&mut self, delta: f64) {
        let old = self.vault.state().daily_budget_usd;
        let next = (old + delta).clamp(0.5, 100.0);
        self.vault.state_mut().daily_budget_usd = (next * 100.0).round() / 100.0;
        if let Err(e) = self.vault.save() {
            self.vault.state_mut().daily_budget_usd = old;
            self.status_toast = e
        }
    }

    pub fn apply_demo_l4_hardware(&mut self) {
        self.hardware.gpu = oi_hardware::GpuInfo {
            present: true,
            vendor: "NVIDIA".to_string(),
            name: "NVIDIA L4 (24 GB)".to_string(),
            vram_total_mib: 24_576,
            vram_free_mib: 23_900,
            unified_memory: false,
            driver_version: Some("550.54.15".to_string()),
        };
        self.hardware.ram_total_mib = 32_768;
        self.hardware.ram_available_mib = 24_100;
        self.hardware.cpu_cores = 8;
        self.recommendation = recommend_config(&self.hardware);
        let root = self.install_plan.install_root.clone();
        self.install_plan = build_install_plan(&self.hardware, &self.recommendation, root);
        self.telemetry = DeliveryTelemetry {
            rms_dbfs: -30.5,
            speaking_wpm: 138.0,
            pause_ms: 420,
            frame_p50_ms: 57.2,
            frame_p95_ms: 59.4,
            deadline_miss_pct: 0.0,
            acoustic_proxy_only_not_emotion_or_score: true,
        };
    }
}
