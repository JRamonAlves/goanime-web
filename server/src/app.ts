import { spawn } from "node:child_process";
import { Hono } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Config } from "./config.ts";

// Confere que o bridge existe e responde `--version` (stdin fechado, timeout curto).
export function bridgeAlive(bridge: string, timeoutMs = 5000): Promise<boolean> {
  return new Promise((resolve) => {
    const p = spawn(bridge, ["--version"], { stdio: ["ignore", "ignore", "ignore"], timeout: timeoutMs });
    p.on("error", () => resolve(false));
    p.on("exit", (code) => resolve(code === 0));
  });
}

export function createApp(cfg: Config) {
  const app = new Hono();
  app.get("/healthz", async (c) => ((await bridgeAlive(cfg.bridge)) ? c.text("ok") : c.text("bridge indisponível", 503)));
  app.all("/api/*", (c) => c.json({ error: "rota não encontrada" }, 404));
  app.use("/*", serveStatic({ root: cfg.publicDir }));
  app.get("/*", serveStatic({ root: cfg.publicDir, path: "index.html" }));
  return app;
}
