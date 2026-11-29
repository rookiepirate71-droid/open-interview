import { describe, expect, it } from "vitest";
import { suggestTier, type DeviceProfileFacts } from "./deviceTier";

const gigabyte = 1024 ** 3;

function device(overrides: Partial<DeviceProfileFacts> = {}): DeviceProfileFacts {
  return {
    cpuCores: 8,
    totalMemoryBytes: 16 * gigabyte,
    avx: "avx2",
    gpu: { status: "unknown" },
    ...overrides,
  };
}

describe("suggestTier", () => {
  it("calls a 32 GB AVX2 machine with a GPU high", () => {
    expect(
      suggestTier(
        device({
          totalMemoryBytes: 32 * gigabyte,
          gpu: { status: "detected", device: "Test GPU" },
        }),
      ),
    ).toMatchObject({ id: "high", label: "High" });
  });

  it("calls 16 GB balanced and 8 GB lean", () => {
    expect(suggestTier(device())).toMatchObject({ id: "balanced" });
    expect(
      suggestTier(device({ totalMemoryBytes: 8 * gigabyte })),
    ).toMatchObject({ id: "lean" });
    // An 8 GB machine reports about 7.7 GiB after firmware reservations.
    expect(
      suggestTier(device({ totalMemoryBytes: 7.7 * gigabyte })),
    ).toMatchObject({ id: "lean" });
  });

  it("marks a machine below 4 cores or 8 GB unsupported", () => {
    expect(suggestTier(device({ cpuCores: 2 }))).toMatchObject({
      id: "unsupported",
    });
    expect(
      suggestTier(device({ totalMemoryBytes: 4 * gigabyte })),
    ).toMatchObject({ id: "unsupported" });
  });
});
