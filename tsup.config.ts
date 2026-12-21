import { defineConfig } from "tsup";

export default defineConfig([
  {
    entry: {
      index: "src/index.ts",
    },
    format: ["esm", "cjs"],
    dts: true,
    clean: false,
    sourcemap: true,
    shims: true,
    removeNodeProtocol: false,
    target: "node22",
    platform: "node",
    outExtension({ format }) {
      return {
        js: format === "esm" ? ".js" : ".cjs",
      };
    },
  },
  {
    entry: {
      cli: "src/cli.ts",
    },
    format: ["esm"],
    dts: false,
    clean: false,
    sourcemap: true,
    shims: true,
    removeNodeProtocol: false,
    target: "node22",
    platform: "node",
    banner: {
      js: "#!/usr/bin/env node",
    },
    outExtension() {
      return {
        js: ".mjs",
      };
    },
  },
]);
