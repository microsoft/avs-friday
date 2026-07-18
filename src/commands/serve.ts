import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "../serve/server.js";

export interface ServeCommandOptions {
  port: number;
  host: string;
  open: boolean;
}

/** Locate the built SPA: packaged dist/web, else the dev web/dist. */
export function resolveWebDir(baseDir: string): string | null {
  const candidates = [join(baseDir, "web"), join(baseDir, "..", "web", "dist")];
  return candidates.find((c) => existsSync(join(c, "index.html"))) ?? null;
}

function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  execFile(cmd, args, { windowsHide: true }, () => {});
}

export async function runServe(
  options: ServeCommandOptions,
  log: (msg: string) => void = (m) => process.stderr.write(`${m}\n`),
): Promise<{ url: string; close: () => void } | null> {
  const baseDir = dirname(fileURLToPath(import.meta.url));
  const webDir = resolveWebDir(baseDir);
  if (!webDir) {
    log("error: web assets not found. Run `npm run build` first (builds the SPA into dist/web).");
    return null;
  }

  let server;
  try {
    server = await startServer({ port: options.port, host: options.host, webDir });
  } catch (e) {
    const error = e as NodeJS.ErrnoException;
    if (error.code === "EADDRINUSE") {
      log(`error: port ${options.port} is already in use. Try: friday serve --port ${options.port + 1}`);
    } else {
      log(`error: could not start server: ${error.message}`);
    }
    return null;
  }
  const url = `http://${options.host}:${options.port}`;
  log(`FRIDAY simulate UI running at ${url}`);
  log("Press Ctrl+C to stop.");
  if (options.open) openBrowser(url);

  return { url, close: () => server.close() };
}
