// Cliente da API (seção 3.4) e hooks do TanStack Query.
import { useRef } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  CreateJobRequest,
  CreateJobResponse,
  DeleteLibraryRequest,
  DeleteLibraryResponse,
  Disk,
  Episode,
  Job,
  JellyfinTestRequest,
  JellyfinTestResult,
  LibraryItem,
  LibraryMetaResponse,
  MetaResponse,
  Scope,
  Season,
  SettingsUpdate,
  SettingsView,
  Title,
} from "@goanime-web/shared";
import { needsPolling, nextMetaPoll, type MetaPoll } from "./lib/logic.ts";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new Error("Sem conexão com o servidor");
  }
  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }
  if (!res.ok) {
    const msg = (body as { error?: string } | undefined)?.error;
    throw new Error(msg ?? `Erro ${res.status}`);
  }
  return body as T;
}

const post = <T,>(path: string, body?: unknown) =>
  request<T>(path, {
    method: "POST",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const put = <T,>(path: string, body: unknown) =>
  request<T>(path, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// O servidor guarda id → ref por 1 h; refaça a busca antes disso.
const TITLE_STALE = 30 * 60 * 1000;

export function useSearch(q: string, scope: Scope) {
  return useQuery({
    queryKey: ["search", q, scope],
    queryFn: () => request<Title[]>(`/api/search?q=${encodeURIComponent(q)}&scope=${scope}`),
    enabled: q.length > 0,
    staleTime: TITLE_STALE,
    gcTime: TITLE_STALE,
    retry: false,
  });
}

/**
 * Ano, nota e sinopse dos títulos (AniList, pelo servidor). Não bloqueia a busca.
 * O AniList aceita poucos títulos por minuto: enquanto faltar algum na resposta,
 * pede de novo a cada 20 s enquanto chegam títulos novos (veja `nextMetaPoll`). Os ids vão na ordem da tela.
 */
const META_MAX_IDS = 200;

export function useMeta(ids: string[]) {
  const key = ids.join(",");
  const poll = useRef<MetaPoll>(undefined);
  return useQuery({
    queryKey: ["meta", key],
    // O servidor aceita até 200 ids por pedido: lotes juntados numa resposta só.
    queryFn: async () => {
      const parts = [];
      for (let i = 0; i < ids.length; i += META_MAX_IDS) {
        parts.push(post<MetaResponse>("/api/meta", { ids: ids.slice(i, i + META_MAX_IDS) }));
      }
      return Object.assign({}, ...(await Promise.all(parts))) as MetaResponse;
    },
    enabled: ids.length > 0,
    // Mudar o filtro muda a ordem dos ids: mantém as notas na tela enquanto atualiza.
    placeholderData: keepPreviousData,
    staleTime: TITLE_STALE,
    gcTime: TITLE_STALE,
    retry: false,
    refetchInterval: (q) => {
      if (!q.state.data) return false;
      const r = nextMetaPoll(poll.current, key, ids, q.state.data, q.state.dataUpdateCount);
      poll.current = r.poll;
      return r.delay;
    },
  });
}

export function useSeasons(id: string) {
  return useQuery({
    queryKey: ["seasons", id],
    queryFn: () => request<Season[]>(`/api/titles/${id}/seasons`),
    staleTime: TITLE_STALE,
    retry: false,
  });
}

export function useEpisodes(id: string, season: number | undefined, audio: string | undefined, enabled: boolean) {
  const qs = new URLSearchParams();
  if (season) qs.set("season", String(season));
  if (audio) qs.set("audio", audio);
  return useQuery({
    queryKey: ["episodes", id, season, audio],
    queryFn: () => request<Episode[]>(`/api/titles/${id}/episodes?${qs}`),
    enabled,
    staleTime: TITLE_STALE,
    retry: false,
  });
}

/** Jobs: atualiza a cada 2 s só enquanto houver job ativo. */
export function useJobs() {
  return useQuery({
    queryKey: ["jobs"],
    queryFn: () => request<Job[]>("/api/jobs"),
    refetchInterval: (q) => (q.state.data?.some(needsPolling) ? 2000 : false),
  });
}

export function useLibrary() {
  return useQuery({ queryKey: ["library"], queryFn: () => request<LibraryItem[]>("/api/library") });
}

/**
 * Capa, ano, nota e sinopse dos títulos da biblioteca (Jellyfin; AniList para
 * anime). As chaves (`tipo/pasta`) vão na ordem da tela; o que faltar na
 * resposta é pedido de novo, como em `useMeta`.
 */
export function useLibraryMeta(keys: string[]) {
  const key = keys.join("\n");
  const poll = useRef<MetaPoll>(undefined);
  return useQuery({
    queryKey: ["library-meta", key],
    // O servidor aceita até 1000 chaves por pedido.
    queryFn: async () => {
      const parts = [];
      for (let i = 0; i < keys.length; i += 500) {
        parts.push(post<LibraryMetaResponse>("/api/library/meta", { keys: keys.slice(i, i + 500) }));
      }
      return Object.assign({}, ...(await Promise.all(parts))) as LibraryMetaResponse;
    },
    enabled: keys.length > 0,
    placeholderData: keepPreviousData,
    staleTime: TITLE_STALE,
    retry: false,
    refetchInterval: (q) => {
      if (!q.state.data) return false;
      const r = nextMetaPoll(poll.current, key, keys, q.state.data, q.state.dataUpdateCount);
      poll.current = r.poll;
      return r.delay;
    },
  });
}

/** Apaga do disco um título ou alguns episódios. Não dá para desfazer. */
export function useDeleteMedia() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: DeleteLibraryRequest) => post<DeleteLibraryResponse>("/api/library/delete", req),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["library"] });
      void qc.invalidateQueries({ queryKey: ["disk"] });
    },
  });
}

export function useDisk() {
  return useQuery({ queryKey: ["disk"], queryFn: () => request<Disk>("/api/disk"), refetchInterval: 60_000 });
}

export function useCreateJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: CreateJobRequest) => post<CreateJobResponse>("/api/jobs", req),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["jobs"] }),
  });
}

export type JobAction = "cancel" | "retry" | "remove" | "pause" | "resume";

export function useJobAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, action }: { id: string; action: JobAction }): Promise<void> => {
      if (action === "remove") await request<void>(`/api/jobs/${id}`, { method: "DELETE" });
      else await post<Job>(`/api/jobs/${id}/${action}`);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["jobs"] }),
  });
}

export function useSettings() {
  return useQuery({ queryKey: ["settings"], queryFn: () => request<SettingsView>("/api/settings") });
}

export function useSaveSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (update: SettingsUpdate) => put<SettingsView>("/api/settings", update),
    onSuccess: (view) => {
      qc.setQueryData(["settings"], view);
      // Pastas e espaço mínimo mudam a biblioteca e o indicador de disco.
      void qc.invalidateQueries({ queryKey: ["library"] });
      void qc.invalidateQueries({ queryKey: ["disk"] });
    },
  });
}

/**
 * Bibliotecas do Jellyfin salvo (URL e chave salvas), para mostrar os nomes do
 * mapeamento sem precisar testar a conexão de novo. `maskedKey` muda a chave do
 * cache quando a chave salva muda.
 */
export function useSavedJellyfinLibraries(url: string, maskedKey: string, enabled: boolean) {
  return useQuery({
    queryKey: ["jellyfin-libraries", url, maskedKey],
    queryFn: () => post<JellyfinTestResult>("/api/settings/jellyfin/test", { url } satisfies JellyfinTestRequest),
    enabled,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
}

export function useTestJellyfin() {
  return useMutation({
    mutationFn: (req: JellyfinTestRequest) => post<JellyfinTestResult>("/api/settings/jellyfin/test", req),
  });
}
