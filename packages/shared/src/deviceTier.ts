export type DeviceTier = {
  id: "high" | "balanced" | "lean" | "unsupported";
  label: string;
  reason: string;
};

export type DeviceProfileFacts = {
  cpuCores: number;
  totalMemoryBytes: number;
  avx: "avx2" | "avx" | "none" | "unknown";
  gpu: { status: "detected" | "unknown"; device?: string };
};

/** 8 GB machines usually report about 7.7 GiB after firmware reservations. */
const minimumMemoryGb = 7.5;

/** A conservative tier from measured facts, with the reason shown to the user. */
export function suggestTier(device: DeviceProfileFacts): DeviceTier {
  const memoryGb = device.totalMemoryBytes / 1024 ** 3;
  if (device.cpuCores < 4 || memoryGb < minimumMemoryGb) {
    return {
      id: "unsupported",
      label: "Below the minimum",
      reason: `This device has ${device.cpuCores} CPU core(s) and ${memoryGb.toFixed(1)} GB RAM. The minimum is 4 cores and 8 GB.`,
    };
  }
  if (
    memoryGb >= 32 &&
    device.avx === "avx2" &&
    device.gpu.status === "detected"
  ) {
    return {
      id: "high",
      label: "High",
      reason: `32 GB or more RAM, AVX2, and a detected GPU (${device.gpu.device ?? "adapter"}).`,
    };
  }
  if (memoryGb >= 16) {
    return {
      id: "balanced",
      label: "Balanced",
      reason: `${memoryGb.toFixed(1)} GB RAM. Enough for a mid-size local model; the benchmark decides the final fit.`,
    };
  }
  return {
    id: "lean",
    label: "Lean",
    reason: `${memoryGb.toFixed(1)} GB RAM. Use a small local model; the benchmark decides the final fit.`,
  };
}
