import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { refreshLibrary } from "../src/jellyfin/index.ts";

let requests: IncomingMessage[] = [];
let status = 204;
const server = createServer((req, res) => {
  requests.push(req);
  res.writeHead(status).end();
});
let url = "";

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const quiet = () => undefined;

describe("refreshLibrary", () => {
  it("POST /Library/Refresh com o header MediaBrowser Token", async () => {
    requests = [];
    status = 204;
    expect(await refreshLibrary({ url, apiKey: "abc123", log: quiet })).toEqual({ ok: true });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.method).toBe("POST");
    expect(requests[0]!.url).toBe("/Library/Refresh");
    expect(requests[0]!.headers.authorization).toBe('MediaBrowser Token="abc123"');
  });

  it("sem API key não faz request", async () => {
    requests = [];
    expect(await refreshLibrary({ url, apiKey: "", log: quiet })).toMatchObject({ ok: false, skipped: true });
    expect(requests).toHaveLength(0);
  });

  it("HTTP de erro vira resultado, não exceção", async () => {
    status = 401;
    expect(await refreshLibrary({ url, apiKey: "x", log: quiet })).toEqual({
      ok: false,
      skipped: false,
      error: "refresh do Jellyfin falhou (HTTP 401)",
    });
  });

  it("servidor fora do ar vira resultado, não exceção", async () => {
    const r = await refreshLibrary({ url: "http://127.0.0.1:1", apiKey: "x", timeoutMs: 1000, log: quiet });
    expect(r).toMatchObject({ ok: false, skipped: false });
  });
});
