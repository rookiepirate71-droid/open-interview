/* ============================================================================
   What this machine can actually run.
   ----------------------------------------------------------------------------
   Main process only: it reads `node:os`, runs a small Windows feature probe,
   and asks Electron for the GPU. Everything downstream takes the result as
   plain data.

   A wrong number here is worse than no number. AVX and GPU are reported as
   `unknown` when the platform cannot answer, never guessed from core count.
   ========================================================================== */

import { execFile } from "node:child_process";
import { arch, cpus, freemem, platform, totalmem } from "node:os";
import { promisify } from "node:util";
import { app } from "electron";
import type {
  DeviceProfile,
  GpuProfile,
} from "../../../packages/providers/src/detect";

const execFileAsync = promisify(execFile);

let cachedAvx: DeviceProfile["avx"] | undefined;

/**
 * Windows exposes AVX/AVX2 through IsProcessorFeaturePresent. This works on
 * Windows PowerShell 5.1, which ships with supported Windows versions. Other
 * platforms are honestly unknown.
 */
async function detectAvx(): Promise<DeviceProfile["avx"]> {
  if (cachedAvx) {
    return cachedAvx;
  }
  if (platform() !== "win32") {
    cachedAvx = "unknown";
    return cachedAvx;
  }

  const script = [
    "Add-Type -Namespace OI -Name Cpu -MemberDefinition '[System.Runtime.InteropServices.DllImport(\"kernel32.dll\")] public static extern bool IsProcessorFeaturePresent(uint feature);';",
    "if ([OI.Cpu]::IsProcessorFeaturePresent(40)) { 'avx2' }",
    "elseif ([OI.Cpu]::IsProcessorFeaturePresent(39)) { 'avx' }",
    "else { 'none' }",
  ].join(" ");

  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { timeout: 5_000, windowsHide: true },
    );
    const value = stdout.trim();
    cachedAvx =
      value === "avx2" || value === "avx" || value === "none"
        ? value
        : "unknown";
  } catch {
    cachedAvx = "unknown";
  }
  return cachedAvx;
}

type ElectronGpuDevice = {
  vendorId?: number;
  deviceId?: number;
  vendorString?: string;
  deviceString?: string;
  driverVersion?: string;
};

async function detectGpu(): Promise<GpuProfile> {
  try {
    const info = (await app.getGPUInfo("basic")) as {
      gpuDevice?: ElectronGpuDevice[];
    };
    const device = info.gpuDevice?.[0];
    if (!device) {
      return { status: "unknown" };
    }
    return {
      status: "detected",
      ...(device.vendorId !== undefined ? { vendorId: device.vendorId } : {}),
      ...(device.deviceId !== undefined ? { deviceId: device.deviceId } : {}),
      ...(device.vendorString ? { vendor: device.vendorString } : {}),
      ...(device.deviceString ? { device: device.deviceString } : {}),
      ...(device.driverVersion ? { driver: device.driverVersion } : {}),
    };
  } catch {
    return { status: "unknown" };
  }
}

export async function readDeviceProfile(): Promise<DeviceProfile> {
  const processors = cpus();
  const cpuModel = processors[0]?.model?.trim();
  return {
    platform: platform(),
    arch: arch(),
    cpuCores: processors.length,
    ...(cpuModel ? { cpuModel } : {}),
    totalMemoryBytes: totalmem(),
    freeMemoryBytes: freemem(),
    avx: await detectAvx(),
    gpu: await detectGpu(),
  };
}
