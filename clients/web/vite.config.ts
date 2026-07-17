import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const rootDir = fileURLToPath(new URL(".", import.meta.url));
const sourceDir = resolve(rootDir, "../../src");

export default defineConfig({
  root: rootDir,
  server: {
    fs: {
      allow: [rootDir, sourceDir]
    }
  },
  build: {
    outDir: resolve(rootDir, "../../dist-web"),
    emptyOutDir: true,
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/three")) {
            return "three-vendor";
          }
          if (id.includes("node_modules")) {
            return "vendor";
          }
          return undefined;
        }
      }
    }
  }
});
