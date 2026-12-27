# Native compiler decisions for contributors and agents

Keep the platform toolchains. No FTLC installation or environment change is required.
This evaluation starts from `1c91340ce286` with [FTLC 0.4.25](https://github.com/rysana-os/ftlc/tree/0.4.25).
Only count an improvement when the final artifact links, passes its consumer tests and reduces build time.

## PipeWire XRDP on Debian Bookworm

[Dockerfile](../Dockerfile#L30-L36) builds a loadable module. On Linux x86-64 with PipeWire 0.3.65,
GCC 12.2 produced a shared object and PipeWire registered both `xrdp-sink` and `xrdp-source`.
FTLC passed configure and compiled the source, then rejected `-shared` at the libtool link.
A successful configure probe alone would choose a broken toolchain. Keep GCC for the whole step.

To repeat, use a disposable Bookworm environment with the Dockerfile build dependencies.
Pin the observed upstream `devel` revision for both runs. Use a fresh checkout per compiler,
set `compiler` to `gcc` or an absolute verified FTLC path and stage outside the system.

```sh
git clone https://github.com/neutrinolabs/pipewire-module-xrdp.git
cd pipewire-module-xrdp
git checkout --detach a6e268b17093f8aab4e0fed9dcb23eaf87f7101c
./bootstrap && CC="$compiler" ./configure && make -j2 &&
  make install DESTDIR="$PWD/stage" && make check
```

Check `ldd -r src/.libs/libpipewire-module-xrdp.so` for unresolved symbols.
Expose the staged module alongside the system modules in a private PipeWire session,
run the load command from `instfiles/load_pw_modules.sh`, and check `pw-cli ls Node`.
Registration alone does not verify audio through an RDP client.

## Rune desktop and Rust dependencies

The [root launcher](../scripts/run-rune-desktop.mjs#L51-L56) invokes Cargo. Keep rustc, its
platform linker and the existing native toolchain. In the [locked graph](../rune-desktop/Cargo.lock)
on x86-64 Linux, macOS (x64 and arm64) and Windows MSVC x64, `cc` reaches these dependencies.

| Path | Decision and check |
| --- | --- |
| Desktop and ureq → rustls → aws-lc-rs → aws-lc-sys 0.47.0 | Keep the native builder. FTLC rejected the assembly prefix header flag (`--include=…`) in the Linux workspace test build. Forcing CMake also failed on `RNDGETENTCNT`. Test provider setup, downloads, voice requests and update staging before changing TLS builds. |
| Rune and rune-image → blake3 1.8.9 | Keep target-specific assembly/intrinsics. FTLC failed on x64 SIMD assembly. Check image caching and headless scenes. ARM64 uses a NEON C path and still needs native objects. |
| Rune layout → rune-taffy → stacker → psm 0.1.32 | Keep the target assembler. FTLC produced an archive but the Linux Rust consumer lacked `rust_psm_stack_pointer`. Exercise nested layouts. Stacker also builds C on Windows. |
| Linux wayland-backend | The current graph excludes its `log` feature, so the C logging shims do not build. Recheck when features change. |

Run from `rune-desktop` on x86-64 Linux. Fetch before disconnecting the test environment.
Repeat each experiment in a fresh target directory. Run blocks separately so an expected failure
does not hide another result.

```sh
cargo fetch --locked
cargo tree --locked -i cc --depth 2
cargo tree --locked -e features -i wayland-backend
# Repeat the first tree with --target aarch64-apple-darwin, x86_64-apple-darwin
# and x86_64-pc-windows-msvc to audit the release matrix.

# Default benchmark requires only Python 3.11+, GCC and the cached locked crate.
python3 scripts/benchmark-native.py
# Only after verifying the candidate in an isolated environment
python3 scripts/benchmark-native.py --candidate "$compiler"

# Start a disposable shell for EACH compiler, then run the following there.
export CARGO_TARGET_DIR="$(mktemp -d)"
export CC_x86_64_unknown_linux_gnu="$compiler"
cargo build --locked --offline -p blake3
cargo build --locked --offline -p aws-lc-sys
AWS_LC_SYS_CMAKE_BUILDER=1 cargo build --locked --offline -p aws-lc-sys
cargo build --locked --offline -p psm
echo 'fn main() { assert!(!psm::stack_pointer().is_null()); }' > "$CARGO_TARGET_DIR/check.rs"
rustc "$CARGO_TARGET_DIR/check.rs" --extern psm="$CARGO_TARGET_DIR/debug/libpsm.rlib" \
  -o "$CARGO_TARGET_DIR/check" && "$CARGO_TARGET_DIR/check"
cargo test --locked --offline --workspace
```

The portable C example in the crate is a **control**. Neither Cargo nor packaging builds that
executable. On Bookworm, ten alternating warm-cache runs after warm-up gave median compile
and link times of 690 ms (GCC) and 19 ms (FTLC). Hashing 32 MiB took 42.5 and 41.0 ms respectively.
These figures exclude SIMD and cannot predict Rune performance. The script verifies the archive
against Cargo.lock, checks outputs, and reports raw wall times without a speed threshold.

## The voice studio's C++ component

The component worth testing is [the particle solver](../site/scripts/particles.cpp).
It advances 1,440 particles in 1/120-second steps. The [WebGL renderer](../site/src/voice/particles.js)
reads five floats per particle from one WebAssembly memory. JavaScript handles the rooms and the
audio worklet. A C++ compiler can change how the solver builds. It cannot replace the browser UI,
audio scheduler, Node server or Rust compiler.

[FTLC 0.4.25](https://github.com/rysana-os/ftlc/releases/tag/0.4.25)
drew [attention for compilation speed](https://news.ycombinator.com/item?id=51056627).
Its [target matrix](https://github.com/rysana-os/ftlc/blob/0.4.25/docs/targets.md)
requires separate, experimental source builds for Windows and WebAssembly.
The [driver](https://github.com/rysana-os/ftlc/blob/0.4.25/src/driver/main.cpp)
rejects `-nostdlib`, which [our Clang command](../site/scripts/build-particles.mjs) requires.
The [WASI target](https://github.com/rysana-os/ftlc/blob/0.4.25/docs/targets/wasm.md)
also has different runtime assumptions. A reactor build would need an independent check
for startup requirements and imports. No runtime or WASI shim is justified in the voice page.

On Windows x64, Clang 24.0.0git (LLVM `83ee0779`) produced the same 1,736 bytes
on a warm-up and ten successive builds. Median compile plus link time was 224 ms
(range 202–300 ms). The deterministic physics test passed. This is a baseline.
No FTLC Windows or WASM binary was timed here. On the same host, three measured
MinGW GCC 15.2 control builds took a median 1,174 ms, with 56 ms for the 32 MiB input.
The standalone Windows reader sets binary mode so Ctrl-Z in the fixture cannot truncate input.

### A safe component trial

With Node 24, run the same test against the shipped module and a trusted local build.
The second command reads the candidate without replacing the checked-in file.

```sh
node --test site/tests/voice-particles.test.mjs
OI_PARTICLE_CANDIDATE=/path/to/candidate.wasm node --test site/tests/voice-particles.test.mjs
```

The module may import only `math.sin`.
It must export `memory`, `reset()` and `step(dt, level, x, y)` with no extra startup call.
Require deterministic reset, finite bounded positions, a response to volume and stable memory.
Use the same frame trace, warm-up and alternating order for compile time, output bytes,
p95 frame time and audio dropouts. Check Chrome and a low-end device with audio running.
Keep Clang unless the complete trial improves a measured bottleneck without a regression.
A failed trial needs no deployment or rollback because the browser still loads the shipped module.

## Node, packaging and release impact

The application dependencies are React and React DOM. The locked development tools
include `node-gyp` through Electron rebuild and `node-pre-gyp` through Electronegativity.
No first-party Node add-on or binding.gyp is built by the voice path.
Do not override CC or CXX globally for these tools. The default launcher selects Cargo for
builds and a platform script for packaging. Verify the selection without building an installer.

```sh
node scripts/run-rune-desktop.mjs build --dry-run
node scripts/run-rune-desktop.mjs package --dry-run
cd rune-desktop
cargo test --locked --workspace
```

The dry runs selected Cargo and the Windows PowerShell packaging script. The Windows GNU
workspace and headless replay passed with the existing compiler. GitHub's Linux voice job
covers the voice and vault crates. The full Linux workspace, installers, physical devices and
cross-platform FTLC releases still need separate qualification before a switch. Keep release
toolchains unchanged.

## Verification and rollback

The Linux CI control builds the locked Rust dependency before reading its cached crate.
It uses GCC without a candidate and checks three inputs, including binary data. Times are
informational. The voice job exercises the shipped particle module. A candidate failure
must stay visible. Rerun without the candidate in a clean shell to confirm the baseline.

For the Linux x64 evaluation, compare the [release digest](https://github.com/rysana-os/ftlc/blob/0.4.25/checksums.txt)
before granting execute permission in a disposable environment.

```sh
curl -fsSL --proto '=https' https://rysana.com/ftlc/releases/0.4.25/ftlc-x64-linux -o ftlc &&
echo 'e25c9f0607bf5edcc5347b7ca9f64c051edff881c563bbd8755e0c52fa835160  ftlc' | sha256sum -c - &&
chmod 700 ftlc && compiler="$PWD/ftlc"
```

Keep the compiler outside the checkout. Use a network-disabled sandbox without credentials
for execution. The [MIT license and runtime exception](https://github.com/rysana-os/ftlc/blob/0.4.25/LICENSE)
cover this evaluation. Review notices before redistributing tooling. FTLC objects can embed
source and paths. Never upload them or share caches with normal builds.

Exit the disposable shell and discard its output directories. Rebuild from clean sources
with the original tools. Even GCC linking an FTLC XRDP object produced a file missing
`pipewire__module_init`. Never reuse partial outputs for fallback. A future adoption needs
a pinned per-target opt-in, a tested clean fallback and repeatable whole-build savings
on each supported host before changing any defaults.

## Reproducing the decision and rolling back

For Linux x64 with AVX2 and BMI2, use a disposable directory and verify the
[upstream hashes](https://github.com/rysana-os/ftlc/blob/9100b970363dee285913c3fffadda33a41986435/checksums.txt).
Avoid the installer’s moving latest version in CI.

```sh
curl -fsSL --proto '=https' https://rysana.com/ftlc/releases/0.4.25/ftlc-x64-linux -o ftlc &&
echo 'e25c9f0607bf5edcc5347b7ca9f64c051edff881c563bbd8755e0c52fa835160  ftlc' | sha256sum -c - &&
chmod +x ftlc && compiler="$PWD/ftlc"
```

Run experimental builds offline with no credentials. The [license](https://github.com/rysana-os/ftlc/blob/0.4.25/LICENSE)
includes an MIT runtime exception. Review bundled notices before distributing the compiler.
Keep objects private. FTLC can embed sources and absolute paths. In the XRDP test a GCC
link of the FTLC object produced a library without the required `pipewire__module_init` symbol.

For [#31](https://github.com/rookiepirate71-droid/open-interview/pull/31), the source at
`8f0e7e89` matches the solver now in `cde2bee`. Follow the [cross build instructions](https://github.com/rysana-os/ftlc/blob/0.4.25/docs/build.md)
using the verified binary for stage2 and target `wasm32-wasi`. In a scratch checkout,
run `CXX=/absolute/path/to/cross-wasm32-wasi node site/scripts/build-particles.mjs`.
The driver rejected `--target=wasm32`, then `-nostdlib` when the target option was removed.
Without both it ignored `--no-entry` and required main. Keep Clang.

The active voice workflow discovers the shipped physics test. Providing a candidate adds
a second test. A malformed candidate must fail while the shipped test passes. The Rune CI
template runs the GCC control after workspace tests, without a timing gate or FTLC download.
It requires Python 3.11+ and the Cargo crate cache. Discard the experiment directory and
shell, then rebuild with the normal toolchain and fresh caches. Never mix candidate objects
with release builds. Reconsider one target at a time after repeatable clean and incremental
end-to-end gains, consumer tests, size and runtime checks, and a tested compiler-absent path.
