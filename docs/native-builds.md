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
