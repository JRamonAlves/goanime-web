import { spawn } from "node:child_process";
import { Hono } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";
import { apiRoutes, type ApiDeps } from "./routes/api.ts";

// Confere que o bridge existe e responde `--version` (stdin fechado, timeout curto).
export function bridgeAlive(bridge: string, timeoutMs = 5000): Promise<boolean> {
  return new Promise((resolve) => {
    const p = spawn(bridge, ["--version"], { stdio: ["ignore", "ignore", "ignore"], timeout: timeoutMs });
    p.on("error", () => resolve(false));
    p.on("exit", (code) => resolve(code === 0));
  });
}

export interface AppDeps extends ApiDeps {
  bridge: string;
  publicDir: string;
}

export function createApp(deps: AppDeps) {
  const app = new Hono();
  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: `Erro interno: ${err.message}` }, 500);
  });
  app.get("/healthz", async (c) => ((await bridgeAlive(deps.bridge)) ? c.text("ok") : c.text("bridge indisponível", 503)));
  app.route("/api", apiRoutes(deps));
  app.use("/*", serveStatic({ root: deps.publicDir }));
  app.get("/*", serveStatic({ root: deps.publicDir, path: "index.html" }));
  return app;
}
