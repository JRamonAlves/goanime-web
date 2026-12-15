// Store persistente dos jobs: um JSON gravado de forma atômica (tmp + rename).
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Job } from "@goanime-web/shared";

/** Job como fica no disco: guarda o `ref` do bridge, que não sai na API. */
export interface StoredJob extends Job {
  ref: string;
  /** Algum item foi baixado agora e o Jellyfin ainda não foi avisado. */
  pendingRefresh?: boolean;
}

export class JobStore {
  private writing: Promise<void> = Promise.resolve();
  private seq = 0;

  constructor(readonly file: string) {}

  async load(): Promise<StoredJob[]> {
    try {
      const data = JSON.parse(await readFile(this.file, "utf8")) as unknown;
      return Array.isArray(data) ? (data as StoredJob[]) : [];
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
  }

  /** Grava em ordem; cada gravação é um arquivo novo + rename (atômico). */
  save(jobs: StoredJob[]): Promise<void> {
    const body = JSON.stringify(jobs, null, 1);
    const tmp = `${this.file}.${process.pid}.${++this.seq}.tmp`;
    this.writing = this.writing
      .catch(() => undefined)
      .then(async () => {
        await mkdir(dirname(this.file), { recursive: true });
        await writeFile(tmp, body);
        await rename(tmp, this.file);
      });
    return this.writing;
  }
}
