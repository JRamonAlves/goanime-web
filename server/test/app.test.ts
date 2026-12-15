import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";

const fake = fileURLToPath(new URL("./fake-bridge.mjs", import.meta.url));
const publicDir = mkdtempSync(join(tmpdir(), "gaw-public-"));
writeFileSync(join(publicDir, "index.html"), "<h1>olá</h1>");

describe("app", () => {
  it("healthz = ok com o bridge respondendo", async () => {
    const res = await createApp({ port: 0, publicDir, bridge: fake }).request("/healthz");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
  });

  it("healthz = 503 sem bridge", async () => {
    const res = await createApp({ port: 0, publicDir, bridge: "/nao/existe" }).request("/healthz");
    expect(res.status).toBe(503);
  });

  it("serve o front em /", async () => {
    const res = await createApp({ port: 0, publicDir, bridge: fake }).request("/");
    expect(await res.text()).toContain("olá");
  });

  it("rota /api desconhecida devolve JSON", async () => {
    const res = await createApp({ port: 0, publicDir, bridge: fake }).request("/api/nada");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "rota não encontrada" });
  });
});
