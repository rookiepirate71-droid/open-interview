"""Measure the portable BLAKE3 C example, never the Rust application's build time."""

import argparse
import hashlib
import os
from pathlib import Path
import statistics
import subprocess
import tarfile
import tempfile
import time
import tomllib

FLAGS = [
    "-O3", "-std=c11", "-DBLAKE3_NO_SSE2", "-DBLAKE3_NO_SSE41",
    "-DBLAKE3_NO_AVX2", "-DBLAKE3_NO_AVX512",
]
SOURCES = ["example.c", "blake3.c", "blake3_dispatch.c", "blake3_portable.c"]
# Expected digests for the empty string, "abc", and 32 MiB of repeating bytes 0..250.
CASES = [
    (b"", "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262"),
    (b"abc", "6437b3ac38465133ffb63b75273a8db548c558465d79db03fd359c6cd5bd9d85"),
]
LARGE = "f00ab3d8d7c313192cfbaf2f771090ba15b2e6a8fad9e805a146fbb8acdf55ce"


def unpack(root):
    lock = Path(__file__).resolve().parents[1] / "Cargo.lock"
    package, = (p for p in tomllib.loads(lock.read_text())["package"] if p["name"] == "blake3")
    name = "blake3-" + package["version"]
    home = Path(os.environ.get("CARGO_HOME", Path.home() / ".cargo"))
    for archive in (home / "registry/cache").glob(f"*/{name}.crate"):
        if hashlib.sha256(archive.read_bytes()).hexdigest() != package["checksum"]:
            continue
        with tarfile.open(archive) as crate:
            for source in [*SOURCES, "blake3.h", "blake3_impl.h"]:
                member = crate.getmember(f"{name}/c/{source}")
                if not member.isfile():
                    raise SystemExit(f"Expected a regular file for {source}")
                with crate.extractfile(member) as stream:
                    (root / source).write_bytes(stream.read())
        print(name, package["checksum"])
        return root
    raise SystemExit(f"No verified {name} archive in Cargo cache. Run cargo fetch --locked first.")


def measure(rounds, compilers, operation):
    samples = {label: [] for label in compilers}
    for i in range(rounds + 1):
        for label in (reversed(compilers) if i % 2 else compilers):
            elapsed = operation(label)
            if i:  # Discard one warm-up per compiler.
                samples[label].append(round(elapsed * 1000, 3))
    for label, values in samples.items():
        print(operation.__name__, label, "median ms", statistics.median(values), "samples", values)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--candidate", type=Path, help="Path to a trusted compiler in an isolated environment")
    parser.add_argument("--rounds", type=int, default=10)
    args = parser.parse_args()
    if args.rounds < 1:
        parser.error("rounds must be positive")
    compilers = {"baseline": "gcc"}
    if args.candidate:
        compilers["candidate"] = str(args.candidate.resolve(strict=True))
    for compiler in compilers.values():
        print(subprocess.check_output([compiler, "--version"], text=True).splitlines()[0])

    with tempfile.TemporaryDirectory() as tmp:
        work = unpack(Path(tmp))
        data = work / "input"
        data.write_bytes((bytes(range(251)) * 134000)[:32 * 1024 * 1024])
        # MinGW otherwise treats byte 0x1a in the binary fixture as end of input.
        sources = SOURCES
        if os.name == "nt":
            (work / "binary.c").write_text(
                '#include <io.h>\n#include <fcntl.h>\n#define main example_main\n'
                '#include "example.c"\n#undef main\n'
                'int main(void) { return _setmode(0, _O_BINARY) == -1 ? 1 : example_main(); }\n'
            )
            sources = ["binary.c", *SOURCES[1:]]
        binaries = {label: work / (label + (".exe" if os.name == "nt" else "")) for label in compilers}

        def build(label):
            exe = binaries[label]
            exe.unlink(missing_ok=True)
            start = time.perf_counter()
            subprocess.run([compilers[label], *FLAGS, *sources, "-o", exe], cwd=work, check=True)
            elapsed = time.perf_counter() - start
            for payload, digest in CASES:
                if subprocess.check_output([exe], input=payload).strip() != digest.encode():
                    raise SystemExit(f"{label} produced an incorrect digest for {payload!r}")
            return elapsed

        def runtime(label):
            with data.open("rb") as stream:
                start = time.perf_counter()
                output = subprocess.check_output([binaries[label]], stdin=stream)
                elapsed = time.perf_counter() - start
            if output.strip() != LARGE.encode():
                raise SystemExit(f"{label} produced an incorrect 32 MiB digest")
            return elapsed

        measure(args.rounds, compilers, build)
        measure(args.rounds, compilers, runtime)


if __name__ == "__main__":
    main()
