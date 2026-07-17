import { build } from "esbuild";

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
