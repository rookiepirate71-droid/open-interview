import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";
import { resolve } from "node:path";

const root = process.cwd();

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        input: {
          index: resolve(root, "apps/desktop/main/index.ts"),
        },
      },
    },
  },
  preload: {
    build: {
      rollupOptions: {
        input: {
          index: resolve(root, "apps/desktop/preload/index.ts"),
        },
        /* CommonJS, with a .js name — deliberately, not by accident.
           The root package.json is "type": "module", so electron-vite would
           otherwise emit `preload/index.mjs`. Electron cannot load an ESM
           preload in a sandboxed renderer at all ("Sandboxed preload scripts
           can't use ESM imports"), so the .mjs build silently failed to load,
           window.openChakra never appeared, and resolveApi() threw during
           render — which shows up as a completely blank window in a packaged
           build and nowhere in dev, because dev falls back to the browser
           test API instead of throwing. Turning sandbox off would have hidden
           it too, at the cost of the sandbox. CJS is the fix that keeps both. */
        output: {
          format: "cjs",
          entryFileNames: "[name].js",
        },
      },
    },
  },
  renderer: {
    root: resolve(root, "apps/desktop/renderer"),
    plugins: [react()],
    server: {
      host: "127.0.0.1",
      port: 5173,
      strictPort: true,
      proxy: {
        "/__test_api": {
          target: "http://127.0.0.1:4174",
          rewrite: (path) => path.replace(/^\/__test_api/, ""),
        },
      },
    },
    build: {
      rollupOptions: {
        input: resolve(root, "apps/desktop/renderer/index.html"),
      },
    },
  },
});
