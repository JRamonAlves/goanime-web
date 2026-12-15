import { fileURLToPath } from "node:url";

export const fakeBridge = fileURLToPath(new URL("./fake-bridge.mjs", import.meta.url));

/** Espera uma condição (polling curto) — para estados assíncronos do worker. */
export async function waitFor(cond: () => boolean, timeoutMs = 5000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) throw new Error("waitFor: tempo esgotado");
    await new Promise((r) => setTimeout(r, 10));
  }
}
