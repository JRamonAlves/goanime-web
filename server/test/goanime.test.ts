import { existsSync, mkdtempSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BridgeError, BridgeGoAnime, type BridgeEvent } from "../src/goanime/index.ts";
import { fakeBridge } from "./helpers.ts";

const quiet = () => undefined;
const bridge = (over: Partial<ConstructorParameters<typeof BridgeGoAnime>[0]> = {}) =>
  new BridgeGoAnime({ bridge: fakeBridge, timeoutMs: 5000, idleMs: 5000, log: quiet, ...over });
const dir = mkdtempSync(join(tmpdir(), "gaw-bridge-"));

async function rejection(p: Promise<unknown>): Promise<BridgeError> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BridgeError);
  return err as BridgeError;
}

describe("BridgeGoAnime com o bridge falso", () => {
  it("search devolve títulos validados", async () => {
    const res = await bridge().search("frieren", "all");
    expect(res.length).toBeGreaterThan(2);
    expect(res[0]).toMatchObject({ name: expect.any(String), kind: "anime", language: "ptbr" });
    expect(res[0]!.ref).toBeTruthy();
  });

  it("seasons e episodes usam o ref num processo novo", async () => {
    const [, naruto] = await bridge().search("naruto", "all");
    expect(await bridge().seasons(naruto!.ref)).toEqual([
      { number: 1, audios: ["Dublado", "Legendado"] },
      { number: 2, audios: ["Dublado", "Legendado"] },
    ]);
    const eps = await bridge().episodes(naruto!.ref, 1, "Dublado");
    expect(eps).toHaveLength(12);
    expect(eps[0]).toEqual({ number: "1", num: 1, title: "Episódio 1", durationSec: 1420 });
  });

  it("JSON inválido vira invalid-output", async () => {
    expect((await rejection(bridge().search("json-invalido", "all"))).kind).toBe("invalid-output");
  });

  it("JSON com formato errado vira invalid-output (zod)", async () => {
    expect((await rejection(bridge().search("formato", "all"))).kind).toBe("invalid-output");
  });

  it("código de saída ≠ 0 traz a mensagem do bridge", async () => {
    const err = await rejection(bridge().search("falha", "all"));
    expect(err).toMatchObject({ kind: "exit", exitCode: 4, retryable: true });
    expect(err.message).toContain("fonte fora do ar");
  });

  it("timeout mata o processo", async () => {
    const t0 = Date.now();
    const err = await rejection(bridge({ timeoutMs: 300 }).search("lento", "all"));
    expect(err.kind).toBe("timeout");
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it("bridge inexistente vira spawn", async () => {
    expect((await rejection(bridge({ bridge: "/nao/existe" }).search("x", "all"))).kind).toBe("spawn");
  });

  it("download lê o NDJSON até o done", async () => {
    const [frieren] = await bridge().search("frieren", "all");
    const out = join(dir, "ok.mp4.part");
    const events: BridgeEvent[] = [];
    const done = await bridge({ env: { ...process.env, FAKE_BRIDGE_DELAY_MS: "10" } }).download(
      { ref: frieren!.ref, episode: "1", out },
      (e) => events.push(e),
    );
    expect(done).toEqual({ type: "done", durationSec: 4, bytes: 43834 });
    expect(events.map((e) => e.type)).toEqual(["resolving", "progress", "progress", "progress", "progress", "done"]);
    expect(existsSync(out)).toBe(true);
  });

  it("download com erro da fonte é retryable", async () => {
    const [frieren] = await bridge().search("frieren", "all");
    const err = await rejection(
      bridge({ env: { ...process.env, FAKE_BRIDGE_DELAY_MS: "10" } }).download(
        { ref: frieren!.ref, episode: "falha", out: join(dir, "f.part") },
        quiet,
      ),
    );
    expect(err).toMatchObject({ kind: "exit", exitCode: 4, retryable: true, message: "GET: HTTP 502" });
  });

  it("download com lixo no stdout vira invalid-output", async () => {
    const [frieren] = await bridge().search("frieren", "all");
    const err = await rejection(bridge().download({ ref: frieren!.ref, episode: "lixo", out: join(dir, "l") }, quiet));
    expect(err.kind).toBe("invalid-output");
  });

  it("cancelamento manda SIGTERM e o bridge apaga o parcial", async () => {
    const [frieren] = await bridge().search("frieren", "all");
    const out = join(dir, "cancel.mp4.part");
    writeFileSync(out, "parcial");
    const ac = new AbortController();
    const p = bridge().download({ ref: frieren!.ref, episode: "trava", out }, (e) => {
      if (e.type === "resolving") setTimeout(() => ac.abort(), 50);
    }, ac.signal);
    expect((await rejection(p)).kind).toBe("canceled");
    expect(existsSync(out)).toBe(false);
  });

  it("watchdog: sem eventos por idleMs mata o processo", async () => {
    const [frieren] = await bridge().search("frieren", "all");
    const err = await rejection(
      bridge({ idleMs: 300 }).download({ ref: frieren!.ref, episode: "trava", out: join(dir, "w") }, quiet),
    );
    expect(err).toMatchObject({ kind: "timeout", retryable: true });
  });

  it("args: --season e --audio só vão quando informados", async () => {
    const spy = join(dir, "spy.sh");
    writeFileSync(spy, `#!/bin/sh\necho "[]"\necho "$@" >> ${join(dir, "args.txt")}\n`);
    chmodSync(spy, 0o755);
    await bridge({ bridge: spy }).episodes("REF");
    await bridge({ bridge: spy }).episodes("REF", 2, "Dublado");
    const { readFileSync } = await import("node:fs");
    expect(readFileSync(join(dir, "args.txt"), "utf8").trim().split("\n")).toEqual([
      "episodes --ref REF",
      "episodes --ref REF --season 2 --audio Dublado",
    ]);
  });
});
