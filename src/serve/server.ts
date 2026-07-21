import { createServer, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { join, normalize, extname } from "node:path";
import {
  handleHealth,
  handleBranches,
  handleResync,
  handleMonitors,
  handleSimulate,
  handleCompare,
  type ApiDeps,
} from "./api.js";
import { isErr } from "../util/result.js";

/**
 * Local simulate server. Binds 127.0.0.1 only, serves the built SPA, and routes
 * /api/* to the pure handlers. A same-origin guard rejects cross-origin calls;
 * no CORS headers are ever added.
 */

export interface ServeOptions {
  port: number;
  host: string;
  webDir: string;
  apiDeps?: ApiDeps;
}

export interface ApiResponse {
  status: number;
  body: unknown;
}

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".map": "application/json; charset=utf-8",
};

export function contentTypeFor(path: string): string {
  return CONTENT_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream";
}

/** True when the request has no cross-origin Origin header (localhost UI only). */
export function isSameOrigin(host: string | undefined, origin: string | undefined): boolean {
  if (!origin) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** Route an /api/* request to a handler. Pure over ApiDeps. */
export async function routeApi(
  method: string,
  pathname: string,
  query: URLSearchParams,
  body: unknown,
  deps: ApiDeps,
): Promise<ApiResponse> {
  if (method === "GET" && pathname === "/api/health") {
    return { status: 200, body: await handleHealth(deps) };
  }
  if (method === "GET" && pathname === "/api/branches") {
    return unwrap(await handleBranches(deps));
  }
  if (method === "GET" && pathname === "/api/monitors") {
    return unwrap(await handleMonitors(query.get("ref") ?? undefined, deps));
  }
  if (method === "POST" && pathname === "/api/simulate") {
    return unwrap(await handleSimulate(asObject(body), deps));
  }
  if (method === "POST" && pathname === "/api/compare") {
    return unwrap(await handleCompare(asObject(body) as never, deps));
  }
  if (method === "POST" && pathname === "/api/resync") {
    return unwrap(await handleResync(deps));
  }
  return { status: 404, body: { error: `no route for ${method} ${pathname}` } };
}

function unwrap<T>(r: { ok: true; value: T } | { ok: false; error: string }): ApiResponse {
  return isErr(r) ? { status: 400, body: { error: r.error } } : { status: 200, body: r.value };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asObject(body: unknown): any {
  return typeof body === "object" && body !== null ? body : {};
}

export function startServer(options: ServeOptions): Promise<Server> {
  const server = createServer((req, res) => void handleRequest(req, res, options));
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.host, () => {
      server.removeListener("error", reject);
      resolve(server);
    });
  });
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  options: ServeOptions,
): Promise<void> {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);

  if (url.pathname.startsWith("/api/")) {
    if (!isSameOrigin(req.headers.host, req.headers.origin)) {
      return sendJson(res, 403, { error: "cross-origin request rejected" });
    }
    let body: unknown = {};
    if (req.method === "POST") {
      const parsed = await readJsonBody(req);
      if (isErr(parsed)) return sendJson(res, 400, { error: parsed.error });
      body = parsed.value;
    }
    const result = await routeApi(
      req.method ?? "GET",
      url.pathname,
      url.searchParams,
      body,
      options.apiDeps ?? {},
    );
    return sendJson(res, result.status, result.body);
  }

  return serveStatic(url.pathname, res, options.webDir);
}

async function serveStatic(pathname: string, res: ServerResponse, webDir: string): Promise<void> {
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const full = normalize(join(webDir, rel));
  if (!full.startsWith(normalize(webDir))) {
    return sendJson(res, 403, { error: "path traversal rejected" });
  }
  try {
    const info = await stat(full);
    const target = info.isDirectory() ? join(full, "index.html") : full;
    const data = await readFile(target);
    const type = contentTypeFor(target);
    const headers: Record<string, string> = { "Content-Type": type };
    // Never cache the HTML shell, so a rebuilt SPA is always picked up.
    if (type.startsWith("text/html")) headers["Cache-Control"] = "no-store";
    res.writeHead(200, headers);
    res.end(data);
  } catch {
    // SPA fallback: serve index.html for unknown non-file routes.
    try {
      const data = await readFile(join(webDir, "index.html"));
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(data);
    } catch {
      sendJson(res, 404, { error: "not found" });
    }
  }
}

function readJsonBody(req: IncomingMessage): Promise<{ ok: true; value: unknown } | { ok: false; error: string }> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > 5_000_000) {
        resolve({ ok: false, error: "request body too large" });
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) return resolve({ ok: true, value: {} });
      try {
        resolve({ ok: true, value: JSON.parse(raw) });
      } catch {
        resolve({ ok: false, error: "invalid JSON body" });
      }
    });
    req.on("error", () => resolve({ ok: false, error: "request stream error" }));
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(data);
}
