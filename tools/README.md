# Open Interview site

The site is static. From its root run `python -m http.server 8711 --bind 127.0.0.1` and open http://127.0.0.1:8711/. Serve over HTTP so browser modules, audio analysis and the curve data load. No package installation is needed to serve it.

- `python tools/prints.py` builds the stills, grain and curve buffer. `python tools/editions.py` builds the prints. Use Python 3.12 with Pillow, NumPy, FontTools and Brotli.
- `python tools/check.py` exercises the site with Playwright and Microsoft Edge. Supply a different base URL ending in a slash as its first argument if needed.
- The vendored ES module is Three.js 0.187.0 bundled by esbuild with exports for WebGLRenderer, Scene, OrthographicCamera, Points, BufferGeometry, Float32BufferAttribute and ShaderMaterial. Font and library licenses are beside their assets.
- The interview question is a synthetic Microsoft Zira sample. Scoring is illustrative. The desktop captures show the packaged Windows x64 Preview 3 in light and dark mode.

Run `python tools/docs.py` to rebuild the 14 separate guides and search index. `python tools/check_docs.py` tests links, search and responsive layouts against a running site.

The original artwork uses procedural print techniques inspired by [fofr](https://fofr.ai/posters-and-album-art-in-python) and directional strokes inspired by [Living ASCII](https://github.com/yusen-dev/living-ascii).