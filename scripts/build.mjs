import { build } from "esbuild";
import { cp, rm, access } from "node:fs/promises";

await build({
  entryPoints: ["src/cli.ts"],
  outfile: "dist/cli.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  sourcemap: true,
  banner: {
    js: "import { createRequire as createNodeRequire } from 'module'; const require = createNodeRequire(import.meta.url);",
  },
});
console.log("built dist/cli.js");

// Copy the built SPA into dist/web when it exists (built separately via build:web).
try {
  await access("web/dist");
  await rm("dist/web", { recursive: true, force: true });
  await cp("web/dist", "dist/web", { recursive: true });
  console.log("copied web/dist -> dist/web");
} catch {
  console.log("web/dist not present — run `npm run build:web` to build the UI");
}
