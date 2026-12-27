//! Local hardware probing and empirically calibrated Open Interview model recommendations.
//!
//! Recommendations and admission limits are anchored to measured workspace benchmarks:
//! - L4 24 GB NF4 DuetaSpan-7B: 9.84 GiB NVML peak, 57.22 ms p50 / 59.38 ms p95 (<80 ms frame),
//!   shared-weight B=2 fits at 11.37 GiB / 66.49 ms p95; B>=4 misses 100% of 80 ms deadlines.
//! - Low-RAM CPU (4/8/12/16 GB, i5/i7): faster-whisper-tiny.en INT8 p95 767/412/310 ms at 1/2/4 CPUs
//!   (~695-735 MiB RSS); Ollama local inference is explicitly allowed with 0 GiB VRAM.

use serde::{Deserialize, Serialize};
use std::path::Path;
use std::process::Command;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct GpuInfo {
    pub present: bool,
    pub vendor: String,
    pub name: String,
    pub vram_total_mib: u64,
    pub vram_free_mib: u64,
    pub unified_memory: bool,
    pub driver_version: Option<String>,
}

impl GpuInfo {
    pub fn none() -> Self {
        Self {
            present: false,
            vendor: "none".to_string(),
            name: "No dedicated GPU detected".to_string(),
            vram_total_mib: 0,
            vram_free_mib: 0,
            unified_memory: false,
            driver_version: None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ToolAvailability {
    pub ollama: bool,
    pub python3: bool,
    pub piper: bool,
    pub ffmpeg: bool,
    pub git: bool,
    pub voice_server_reachable: bool,
    pub ollama_server_reachable: bool,
}

pub const TURN_BASED_MAX_RAM_MIB: u64 = 12 * 1024;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct HardwareProfile {
    pub os: String,
    pub arch: String,
    pub cpu_model: String,
    pub cpu_cores: usize,
    pub ram_total_mib: u64,
    pub ram_available_mib: u64,
    pub disk_free_gib: u64,
    pub gpu: GpuInfo,
    pub tools: ToolAvailability,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum HardwareTier {
    /// >= 40 GiB VRAM (A100 / H100 / RTX PRO 6000)
    WorkstationGpu,
    /// 12..40 GiB VRAM (L4 24 GB / RTX 4070-4090 / Apple Silicon >=24 GB unified)
    SmallGpuDuplex,
    /// 6..12 GiB VRAM or >= 16 GiB RAM CPU-only
    StandardCpuOrEntryGpu,
    /// 8..16 GiB RAM CPU-only (i5/i7 thin-and-light)
    ConstrainedLaptopCpu,
    /// < 8 GiB RAM CPU-only (4 GB edge laptops)
    UltraLowRamHybrid,
}

impl HardwareTier {
    pub fn label(self) -> &'static str {
        match self {
            Self::WorkstationGpu => "Tier S · Workstation GPU (Full Duplex BF16/NF4)",
            Self::SmallGpuDuplex => "Tier A · Small GPU (DuetaSpan-7B NF4 + CUDA Graphs)",
            Self::StandardCpuOrEntryGpu => {
                "Tier B · Standard CPU / Entry GPU (Local Sequential + Hybrid)"
            }
            Self::ConstrainedLaptopCpu => {
                "Tier C · Constrained Laptop (8-12 GB RAM Lightweight Local)"
            }
            Self::UltraLowRamHybrid => "Tier D · Ultra-Low RAM (<=7 GB Study + Consented BYOK)",
        }
    }

    pub fn short_badge(self) -> &'static str {
        match self {
            Self::WorkstationGpu => "TIER S · GPU 40G+",
            Self::SmallGpuDuplex => "TIER A · NF4 GPU",
            Self::StandardCpuOrEntryGpu => "TIER B · CPU/GPU",
            Self::ConstrainedLaptopCpu => "TIER C · LOW RAM",
            Self::UltraLowRamHybrid => "TIER D · HYBRID",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AdmissionLimits {
    pub max_audio_workers_per_process: usize,
    pub capture_queue_ms: u32,
    pub max_concurrent_duplex_streams: usize,
    pub min_injection_cooldown_frames: u32,
    pub ollama_allowed_without_vram: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModelRecommendation {
    pub tier: HardwareTier,
    pub primary_voice_engine: String,
    pub local_llm_model: String,
    pub local_stt_model: String,
    pub local_tts_model: String,
    pub fallback_cloud_path: String,
    pub supports_local_full_duplex: bool,
    pub estimated_ram_usage_mib: u64,
    pub estimated_vram_usage_mib: u64,
    pub expected_latency_note: String,
    pub rationale: Vec<String>,
    pub warnings: Vec<String>,
    pub install_asset_ids: Vec<String>,
    pub admission: AdmissionLimits,
}

fn probe_tools() -> ToolAvailability {
    ToolAvailability {
        ollama: command_exists("ollama"),
        python3: command_exists("python3"),
        piper: command_exists("piper"),
        ffmpeg: command_exists("ffmpeg"),
        git: command_exists("git"),
        voice_server_reachable: tcp_port_open("127.0.0.1:8765"),
        ollama_server_reachable: tcp_port_open("127.0.0.1:11434"),
    }
}

/// Probes the current local machine without requiring elevated privileges.
pub fn probe_local_hardware(install_dir: &Path) -> HardwareProfile {
    // Overlap the loopback timeouts with Windows' PowerShell capacity query.
    #[cfg(windows)]
    let worker = std::thread::Builder::new().spawn(probe_tools);
    let os = std::env::consts::OS.to_string();
    let arch = std::env::consts::ARCH.to_string();
    let cpu_cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(2);
    let cpu_model = detect_cpu_model(&os);
    #[cfg(windows)]
    let (ram_total_mib, ram_available_mib, disk_free_gib) =
        windows_capacity(install_dir).unwrap_or((0, 0, 0));
    #[cfg(not(windows))]
    let (ram_total_mib, ram_available_mib) = detect_memory_mib(&os);
    #[cfg(not(windows))]
    let disk_free_gib = detect_disk_free_gib(install_dir);
    let gpu = detect_gpu(&os, &arch, ram_total_mib);

    #[cfg(windows)]
    let tools = match worker {
        Ok(job) => job
            .join()
            .unwrap_or_else(|err| std::panic::resume_unwind(err)),
        Err(_) => probe_tools(),
    };
    #[cfg(not(windows))]
    let tools = probe_tools();

    HardwareProfile {
        os,
        arch,
        cpu_model,
        cpu_cores,
        ram_total_mib,
        ram_available_mib,
        disk_free_gib,
        gpu,
        tools,
    }
}

/// Computes the empirically calibrated Open Interview stack recommendation for `hw`.
pub fn recommend_config(hw: &HardwareProfile) -> ModelRecommendation {
    let vram = hw.gpu.vram_total_mib;
    let ram = hw.ram_total_mib;
    let cores = hw.cpu_cores;
    let duplex_candidate = ram > TURN_BASED_MAX_RAM_MIB && hw.gpu.present && vram >= 12_000;

    let mut rationale = Vec::new();
    let mut warnings = Vec::new();

    if hw.disk_free_gib < 10 {
        warnings.push(format!(
            "Only {} GiB free disk detected; at least 10 GiB is recommended before downloading local weights.",
            hw.disk_free_gib
        ));
    }

    if duplex_candidate && !hw.gpu.unified_memory && vram >= 40_000 {
        rationale.push(format!(
            "Detected {} ({} MiB VRAM): exceeds 15 GiB NF4 cap and 19.54 GiB BF16 peak.",
            hw.gpu.name, vram
        ));
        rationale.push("Enables CUDA-graphed DuetaSpan-7B NF4 or BF16 full-duplex streaming with headroom for local Ollama.".to_string());
        ModelRecommendation {
            tier: HardwareTier::WorkstationGpu,
            primary_voice_engine: "DuetaSpan-7B (NF4 or BF16 + CUDA Graphs)".to_string(),
            local_llm_model: "qwen2.5:14b-instruct-q4_K_M".to_string(),
            local_stt_model: "faster-whisper-small.en (INT8)".to_string(),
            local_tts_model: "piper-en_US-ljspeech-medium".to_string(),
            fallback_cloud_path: "BYOK OpenAI Realtime / Gemini Live (explicit consent)"
                .to_string(),
            supports_local_full_duplex: true,
            estimated_ram_usage_mib: 6_144,
            estimated_vram_usage_mib: 14_500,
            expected_latency_note: "p95 ~57-60 ms/frame (<80 ms real-time frame budget)"
                .to_string(),
            rationale,
            warnings,
            install_asset_ids: vec![
                "piper-en_US-ljspeech-medium".to_string(),
                "faster-whisper-tiny-en-int8".to_string(),
                "ollama-qwen2.5-7b".to_string(),
                "duetaspan-7b-nf4".to_string(),
            ],
            admission: AdmissionLimits {
                max_audio_workers_per_process: cores.clamp(1, 8),
                capture_queue_ms: 160,
                max_concurrent_duplex_streams: 2,
                min_injection_cooldown_frames: 20,
                ollama_allowed_without_vram: true,
            },
        }
    } else if duplex_candidate {
        let max_streams = if vram >= 22_000 && !hw.gpu.unified_memory {
            2
        } else {
            1
        };
        rationale.push(format!(
            "Detected {} ({} MiB {}): fits DuetaSpan-7B NF4 main-transformer quantization (9.84 GiB measured NVML peak on L4).",
            hw.gpu.name,
            vram,
            if hw.gpu.unified_memory { "unified GPU budget" } else { "VRAM" }
        ));
        rationale.push(
            "CUDA graphs are required for real-time cadence (~5.3x speedup: 56.08 ms vs 296.97 ms p95 on L4)."
                .to_string(),
        );
        warnings.push(
            "Do not exceed 2 batched NF4 streams on 24 GB GPUs (B=4/8 fit VRAM but miss 100% of 80 ms frame deadlines)."
                .to_string(),
        );
        ModelRecommendation {
            tier: HardwareTier::SmallGpuDuplex,
            primary_voice_engine: "DuetaSpan-7B NF4 Main-Transformer + CUDA Graphs".to_string(),
            local_llm_model: "qwen2.5:7b-instruct-q4_K_M".to_string(),
            local_stt_model: "faster-whisper-tiny.en (INT8)".to_string(),
            local_tts_model: "piper-en_US-ljspeech-medium".to_string(),
            fallback_cloud_path:
                "BYOK OpenAI Realtime / ElevenLabs / Gemini Live (explicit consent)".to_string(),
            supports_local_full_duplex: true,
            estimated_ram_usage_mib: 4_096,
            estimated_vram_usage_mib: 10_080,
            expected_latency_note:
                "L4 measured: 57.22 ms p50 / 59.38 ms p95 (B=1), 66.49 ms p95 (B=2)".to_string(),
            rationale,
            warnings,
            install_asset_ids: vec![
                "piper-en_US-ljspeech-medium".to_string(),
                "faster-whisper-tiny-en-int8".to_string(),
                "ollama-qwen2.5-7b".to_string(),
                "duetaspan-7b-nf4".to_string(),
            ],
            admission: AdmissionLimits {
                max_audio_workers_per_process: cores.clamp(1, 8),
                capture_queue_ms: 160,
                max_concurrent_duplex_streams: max_streams,
                min_injection_cooldown_frames: 20,
                ollama_allowed_without_vram: true,
            },
        }
    } else if ram >= 15_000 || (hw.gpu.present && vram >= 6_000) {
        rationale.push(format!(
            "Detected {} MiB RAM and {} CPU cores: recommending local turn-based voice.",
            ram, cores
        ));
        rationale.push(
            "Local Ollama CPU inference is explicitly enabled (0 GiB VRAM allowed); faster-whisper-tiny.en INT8 measures ~310 ms p95 on 4 CPUs (~735 MiB RSS)."
                .to_string(),
        );
        warnings.push(
            "Local duplex requires more than 12 GiB of system RAM and a suitable GPU. VRAM alone does not establish readiness."
                .to_string(),
        );
        ModelRecommendation {
            tier: HardwareTier::StandardCpuOrEntryGpu,
            primary_voice_engine: "Local Whisper-tiny INT8 + Ollama + Piper (or Consented BYOK Realtime)".to_string(),
            local_llm_model: "qwen2.5:3b-instruct-q4_K_M".to_string(),
            local_stt_model: "faster-whisper-tiny.en (INT8)".to_string(),
            local_tts_model: "piper-en_US-ljspeech-medium".to_string(),
            fallback_cloud_path: "BYOK OpenAI Realtime / Gemini Live / Sarvam AI (explicit consent)".to_string(),
            supports_local_full_duplex: false,
            estimated_ram_usage_mib: 3_400,
            estimated_vram_usage_mib: 0,
            expected_latency_note: "Local STT ~310-412 ms p95 (2-4 CPUs) + Piper TTS; Rune native shell saves ~1.5-2.5 GB vs Electron".to_string(),
            rationale,
            warnings,
            install_asset_ids: vec![
                "piper-en_US-ljspeech-medium".to_string(),
                "faster-whisper-tiny-en-int8".to_string(),
                "ollama-qwen2.5-3b".to_string(),
            ],
            admission: AdmissionLimits {
                max_audio_workers_per_process: cores.clamp(1, 8),
                capture_queue_ms: 160,
                max_concurrent_duplex_streams: 0,
                min_injection_cooldown_frames: 20,
                ollama_allowed_without_vram: true,
            },
        }
    } else if ram >= 7_500 {
        rationale.push(format!(
            "Detected {} MiB RAM ({} cores) CPU-only laptop: tuned for 8-12 GB low-RAM operation without Electron overhead.",
            ram, cores
        ));
        rationale.push(
            "Uses compact 1.5B Q4 Ollama + faster-whisper-tiny.en INT8 (~700 MiB RSS) + Piper (63.5 MB) to stay comfortably under 8 GB RAM."
                .to_string(),
        );
        warnings.push(
            "Avoid loading 7B local models simultaneously with browser tabs on 8 GB systems; switch to consented BYOK Realtime for fastest duplex."
                .to_string(),
        );
        ModelRecommendation {
            tier: HardwareTier::ConstrainedLaptopCpu,
            primary_voice_engine:
                "Lightweight Local CPU (Ollama 1.5B + Whisper-tiny INT8 + Piper) / BYOK".to_string(),
            local_llm_model: "qwen2.5:1.5b-instruct-q4_K_M".to_string(),
            local_stt_model: "faster-whisper-tiny.en (INT8)".to_string(),
            local_tts_model: "piper-en_US-ljspeech-medium".to_string(),
            fallback_cloud_path:
                "BYOK OpenAI Realtime / Gemini Live / Sarvam AI (explicit consent)".to_string(),
            supports_local_full_duplex: false,
            estimated_ram_usage_mib: 2_100,
            estimated_vram_usage_mib: 0,
            expected_latency_note:
                "Local STT ~412-767 ms p95 (1-2 CPUs); Study loop p95 <0.01 ms/frame".to_string(),
            rationale,
            warnings,
            install_asset_ids: vec![
                "piper-en_US-ljspeech-medium".to_string(),
                "faster-whisper-tiny-en-int8".to_string(),
                "ollama-qwen2.5-1.5b".to_string(),
            ],
            admission: AdmissionLimits {
                max_audio_workers_per_process: cores.clamp(1, 4),
                capture_queue_ms: 160,
                max_concurrent_duplex_streams: 0,
                min_injection_cooldown_frames: 20,
                ollama_allowed_without_vram: true,
            },
        }
    } else {
        rationale.push(format!(
            "Detected {} MiB RAM (<8 GiB): recommending minimal-footprint Study Mode + consented BYOK cloud voice.",
            ram
        ));
        rationale.push(
            "Native Rune binary avoids ~1.5-2.5 GB Electron memory overhead so 4 GB laptops stay responsive."
                .to_string(),
        );
        warnings.push(
            "Local LLM + Whisper simultaneously can trigger OS swapping on 4 GB machines; keep local install to Piper TTS + Study Mode and use BYOK Realtime with consent."
                .to_string(),
        );
        ModelRecommendation {
            tier: HardwareTier::UltraLowRamHybrid,
            primary_voice_engine: "Consented BYOK Realtime Cloud + Local Piper TTS & Study Mode"
                .to_string(),
            local_llm_model: "none (use BYOK or remote Ollama endpoint)".to_string(),
            local_stt_model: "faster-whisper-tiny.en (INT8, on-demand only)".to_string(),
            local_tts_model: "piper-en_US-ljspeech-medium".to_string(),
            fallback_cloud_path: "BYOK OpenAI Realtime / Gemini Live / ElevenLabs / Sarvam AI"
                .to_string(),
            supports_local_full_duplex: false,
            estimated_ram_usage_mib: 450,
            estimated_vram_usage_mib: 0,
            expected_latency_note:
                "Study loop ~90-98 MiB RSS; voice latency governed by BYOK provider".to_string(),
            rationale,
            warnings,
            install_asset_ids: vec!["piper-en_US-ljspeech-medium".to_string()],
            admission: AdmissionLimits {
                max_audio_workers_per_process: cores.clamp(1, 2),
                capture_queue_ms: 160,
                max_concurrent_duplex_streams: 0,
                min_injection_cooldown_frames: 20,
                ollama_allowed_without_vram: true,
            },
        }
    }
}

fn detect_cpu_model(os: &str) -> String {
    if os == "linux"
        && let Ok(text) = std::fs::read_to_string("/proc/cpuinfo")
    {
        for line in text.lines() {
            if let Some(rest) = line.strip_prefix("model name")
                && let Some((_, val)) = rest.split_once(':')
            {
                let trimmed = val.trim();
                if !trimmed.is_empty() {
                    return trimmed.to_string();
                }
            }
        }
    } else if os == "macos"
        && let Ok(out) = Command::new("sysctl")
            .args(["-n", "machdep.cpu.brand_string"])
            .output()
        && out.status.success()
    {
        let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if !s.is_empty() {
            return s;
        }
    } else if os == "windows"
        && let Ok(val) = std::env::var("PROCESSOR_IDENTIFIER")
        && !val.trim().is_empty()
    {
        return val.trim().to_string();
    }
    format!("{} CPU", std::env::consts::ARCH)
}

#[cfg(windows)]
fn windows_capacity(dir: &Path) -> Option<(u64, u64, u64)> {
    use std::os::windows::process::CommandExt;
    let system = std::path::PathBuf::from(std::env::var_os("SystemRoot")?);
    let output=Command::new(system.join(r"System32\WindowsPowerShell\v1.0\powershell.exe"))
        .creation_flags(0x08000000)
        .env("OI_MODELS_ROOT",dir)
        .args(["-NoProfile","-NonInteractive","-Command",r#"
            $ErrorActionPreference='Stop'
            Add-Type -AssemblyName Microsoft.VisualBasic
            $pc=[Microsoft.VisualBasic.Devices.ComputerInfo]::new()
            $pc.TotalPhysicalMemory
            $pc.AvailablePhysicalMemory
            [IO.DriveInfo]::new([IO.Path]::GetPathRoot([IO.Path]::GetFullPath($env:OI_MODELS_ROOT))).AvailableFreeSpace
        "#]).output().ok()?;
    let data = String::from_utf8(output.stdout).ok()?;
    let mut values = data.split_whitespace().map(str::parse::<u64>);
    Some((
        values.next()?.ok()? >> 20,
        values.next()?.ok()? >> 20,
        values.next()?.ok()? >> 30,
    ))
}

#[cfg(not(windows))]
fn detect_memory_mib(os: &str) -> (u64, u64) {
    if os == "linux"
        && let Ok(text) = std::fs::read_to_string("/proc/meminfo")
    {
        let mut total_kib = 0u64;
        let mut avail_kib = 0u64;
        for line in text.lines() {
            if let Some(rest) = line.strip_prefix("MemTotal:") {
                total_kib = parse_first_u64(rest).unwrap_or(0);
            } else if let Some(rest) = line.strip_prefix("MemAvailable:") {
                avail_kib = parse_first_u64(rest).unwrap_or(0);
            }
        }
        if total_kib > 0 {
            let total_mib = total_kib / 1024;
            let avail_mib = if avail_kib > 0 {
                avail_kib / 1024
            } else {
                total_mib / 2
            };
            return (total_mib, avail_mib);
        }
    } else if os == "macos"
        && let Ok(out) = Command::new("sysctl").args(["-n", "hw.memsize"]).output()
        && out.status.success()
        && let Ok(bytes) = String::from_utf8_lossy(&out.stdout).trim().parse::<u64>()
    {
        let total_mib = bytes / (1024 * 1024);
        return (total_mib, total_mib / 2);
    }
    (8_192, 4_096)
}

#[cfg(not(windows))]
fn detect_disk_free_gib(path: &Path) -> u64 {
    let target = if path.exists() { path } else { Path::new(".") };
    if let Ok(out) = Command::new("df")
        .args(["-k", &target.to_string_lossy()])
        .output()
        && out.status.success()
    {
        let stdout = String::from_utf8_lossy(&out.stdout);
        if let Some(data_line) = stdout.lines().nth(1) {
            let cols: Vec<&str> = data_line.split_whitespace().collect();
            if cols.len() >= 4
                && let Ok(avail_kib) = cols[3].parse::<u64>()
            {
                return avail_kib / (1024 * 1024);
            }
        }
    }
    20
}

fn detect_gpu(os: &str, arch: &str, ram_total_mib: u64) -> GpuInfo {
    #[cfg(not(windows))]
    let mut smi = Command::new("nvidia-smi");
    #[cfg(windows)]
    let mut smi;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        smi = Command::new(
            std::path::PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_default())
                .join(r"System32\nvidia-smi.exe"),
        );
        smi.creation_flags(0x08000000);
    }
    if let Ok(out) = smi
        .args([
            "--query-gpu=name,memory.total,memory.free,driver_version",
            "--format=csv,noheader,nounits",
        ])
        .output()
        && out.status.success()
    {
        let stdout = String::from_utf8_lossy(&out.stdout);
        if let Some(first) = stdout.lines().next() {
            let parts: Vec<&str> = first.split(',').map(str::trim).collect();
            if parts.len() >= 4 {
                let total = parts[1].parse::<u64>().unwrap_or(0);
                let free = parts[2].parse::<u64>().unwrap_or(0);
                if total > 0 {
                    return GpuInfo {
                        present: true,
                        vendor: "NVIDIA".to_string(),
                        name: parts[0].to_string(),
                        vram_total_mib: total,
                        vram_free_mib: free,
                        unified_memory: false,
                        driver_version: Some(parts[3].to_string()),
                    };
                }
            }
        }
    }

    if os == "macos" && arch == "aarch64" && ram_total_mib >= 8_192 {
        let gpu_budget = (ram_total_mib * 65) / 100;
        return GpuInfo {
            present: true,
            vendor: "Apple".to_string(),
            name: "Apple Silicon Unified GPU (Metal)".to_string(),
            vram_total_mib: gpu_budget,
            vram_free_mib: gpu_budget / 2,
            unified_memory: true,
            driver_version: Some("Metal".to_string()),
        };
    }

    GpuInfo::none()
}

#[cfg(not(windows))]
fn parse_first_u64(s: &str) -> Option<u64> {
    s.split_whitespace().next()?.parse::<u64>().ok()
}

fn command_exists(bin: &str) -> bool {
    let Some(path_var) = std::env::var_os("PATH") else {
        return false;
    };
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(bin);
        if candidate.is_file() {
            return true;
        }
        #[cfg(windows)]
        if dir.join(format!("{bin}.exe")).is_file() {
            return true;
        }
    }
    false
}

fn tcp_port_open(addr: &str) -> bool {
    use std::net::{SocketAddr, TcpStream};
    use std::time::Duration;
    let Ok(sock) = addr.parse::<SocketAddr>() else {
        return false;
    };
    TcpStream::connect_timeout(&sock, Duration::from_millis(80)).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn synthetic_hw(ram_mib: u64, cores: usize, vram_mib: u64, gpu_name: &str) -> HardwareProfile {
        HardwareProfile {
            os: "linux".to_string(),
            arch: "x86_64".to_string(),
            cpu_model: "Intel Core i5".to_string(),
            cpu_cores: cores,
            ram_total_mib: ram_mib,
            ram_available_mib: ram_mib / 2,
            disk_free_gib: 64,
            gpu: if vram_mib > 0 {
                GpuInfo {
                    present: true,
                    vendor: "NVIDIA".to_string(),
                    name: gpu_name.to_string(),
                    vram_total_mib: vram_mib,
                    vram_free_mib: vram_mib - 512,
                    unified_memory: false,
                    driver_version: Some("550.54".to_string()),
                }
            } else {
                GpuInfo::none()
            },
            tools: ToolAvailability {
                ollama: true,
                python3: true,
                piper: false,
                ffmpeg: true,
                git: true,
                voice_server_reachable: false,
                ollama_server_reachable: false,
            },
        }
    }

    #[test]
    fn high_vram_cannot_enable_duplex_through_12_gib_system_ram() {
        for ram_mib in [12_288, 8_192, 4_096, 0] {
            for (gpu, vram_mib) in [("NVIDIA L4", 24_576), ("NVIDIA A100", 81_920)] {
                let rec = recommend_config(&synthetic_hw(ram_mib, 8, vram_mib, gpu));
                assert_eq!(
                    rec.admission.max_concurrent_duplex_streams, 0,
                    "{gpu} with {ram_mib} MiB system RAM"
                );
                assert!(!rec.supports_local_full_duplex);
                assert!(rec.primary_voice_engine.starts_with("Local"));
                assert!(
                    !rec.install_asset_ids
                        .iter()
                        .any(|id| id == "duetaspan-7b-nf4")
                );
            }
        }
    }

    #[test]
    fn recommends_nf4_duetaspan_on_l4_24gb() {
        let hw = synthetic_hw(32_768, 8, 24_576, "NVIDIA L4");
        let rec = recommend_config(&hw);
        assert_eq!(rec.tier, HardwareTier::SmallGpuDuplex);
        assert!(rec.supports_local_full_duplex);
        assert_eq!(rec.admission.max_concurrent_duplex_streams, 2);
        assert!(rec.primary_voice_engine.contains("NF4"));
        assert!(
            rec.install_asset_ids
                .iter()
                .any(|id| id == "duetaspan-7b-nf4")
        );
    }

    #[test]
    fn recommends_workstation_tier_on_a100_80gb() {
        let hw = synthetic_hw(65_536, 16, 81_920, "NVIDIA A100-SXM4-80GB");
        let rec = recommend_config(&hw);
        assert_eq!(rec.tier, HardwareTier::WorkstationGpu);
        assert!(rec.supports_local_full_duplex);
        assert!(rec.admission.max_audio_workers_per_process <= 8);
    }

    #[test]
    fn recommends_lightweight_cpu_and_allows_zero_vram_ollama_on_8gb_laptop() {
        let hw = synthetic_hw(8_192, 4, 0, "");
        let rec = recommend_config(&hw);
        assert_eq!(rec.tier, HardwareTier::ConstrainedLaptopCpu);
        assert!(!rec.supports_local_full_duplex);
        assert!(rec.admission.ollama_allowed_without_vram);
        assert!(rec.local_llm_model.contains("1.5b"));
        assert!(rec.admission.capture_queue_ms >= 80);
    }

    #[test]
    fn recommends_hybrid_byok_on_4gb_ultra_low_ram() {
        let hw = synthetic_hw(4_096, 2, 0, "");
        let rec = recommend_config(&hw);
        assert_eq!(rec.tier, HardwareTier::UltraLowRamHybrid);
        assert!(!rec.supports_local_full_duplex);
        assert_eq!(
            rec.install_asset_ids,
            vec!["piper-en_US-ljspeech-medium".to_string()]
        );
    }

    #[test]
    fn live_probe_returns_sane_host_metrics() {
        let hw = probe_local_hardware(Path::new("."));
        assert!(hw.cpu_cores >= 1);
        assert!(hw.ram_total_mib >= 512);
        assert!(!hw.os.is_empty());
        assert!(!hw.arch.is_empty());
        let rec = recommend_config(&hw);
        assert!(rec.admission.max_audio_workers_per_process <= 8);
        assert!(rec.admission.min_injection_cooldown_frames >= 20);
    }
}
