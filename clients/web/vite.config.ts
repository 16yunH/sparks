import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const rootDir = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root: rootDir,
  server: {
    fs: {
      allow: [resolve(rootDir, "../..")]
    }
  },
  build: {
    outDir: resolve(rootDir, "../../dist-web"),
    emptyOutDir: true
  }
});