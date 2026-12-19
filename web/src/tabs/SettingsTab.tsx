import { useId, useMemo, useState, type ReactNode } from "react";
import type { JellyfinLibrary, MediaType, SettingsView } from "@goanime-web/shared";
import { useSavedJellyfinLibraries, useSaveSettings, useSettings, useTestJellyfin } from "../api.ts";
import { buildUpdate, formFromView, type SettingsForm } from "../lib/settings.ts";
import { Button, Chip, cx, ErrorBox, inputClass, Notice, Spinner } from "../ui.tsx";

const TYPES: { value: MediaType; label: string }[] = [
  { value: "anime", label: "Anime" },
  { value: "series", label: "Séries" },
  { value: "movie", label: "Filmes" },
];

export function SettingsTab() {
  const settings = useSettings();
  // Fica aqui: o editor é recriado depois de salvar.
  const [saved, setSaved] = useState(false);
  return (
    <section aria-label="Configurações" className="mx-auto max-w-2xl space-y-6">
      <Notice tone="warn">
        <p className="font-semibold">Esta tela não tem senha</p>
        <p className="mt-0.5 text-muted">
          Qualquer pessoa que abre o GoAnime Web pode mudar estas configurações. Deixe a porta só na sua rede local ou
          atrás de um proxy com login.
        </p>
      </Notice>
      {settings.isLoading && <Spinner />}
      <ErrorBox error={settings.error} />
      {/* A key recria o formulário com os valores salvos depois de cada gravação. */}
      {settings.data && (
        <SettingsEditor key={JSON.stringify(settings.data)} view={settings.data} justSaved={saved} onSaved={setSaved} />
      )}
    </section>
  );
}

function SettingsEditor({
  view,
  justSaved,
  onSaved,
}: {
  view: SettingsView;
  justSaved: boolean;
  onSaved: (saved: boolean) => void;
}) {
  const [form, setForm] = useState<SettingsForm>(() => formFromView(view));
  const save = useSaveSettings();
  const test = useTestJellyfin();
  const set = (patch: Partial<SettingsForm>) => {
    onSaved(false);
    // O resultado do teste (e a lista de bibliotecas) é de outra URL ou chave.
    if ("url" in patch || "apiKey" in patch || "removeKey" in patch) test.reset();
    setForm((f) => ({ ...f, ...patch }));
  };

  const built = useMemo(() => buildUpdate(view, form), [view, form]);
  const dirty = !built.ok || Object.keys(built.update).length > 0;
  const urlChanged = form.url.trim() !== view.jellyfin.url;
  const needsKey = urlChanged && view.jellyfin.apiKeySet && !form.apiKey.trim() && !form.removeKey;
  // Com a URL e a chave salvas, os nomes das bibliotecas vêm sem clicar em "Testar conexão".
  const usesSaved = !urlChanged && !form.apiKey.trim() && !form.removeKey;
  const saved = useSavedJellyfinLibraries(
    view.jellyfin.url,
    view.jellyfin.apiKey,
    view.jellyfin.apiKeySet && form.refreshMode === "library" && usesSaved,
  );
  const libraries = test.data?.ok
    ? test.data.libraries
    : usesSaved && saved.data?.ok
      ? saved.data.libraries
      : undefined;
  const librariesHint = libraries
    ? "Escolha a biblioteca do Jellyfin de cada tipo. Sem biblioteca, o tipo atualiza todas."
    : usesSaved && saved.isFetching
      ? "Lendo as bibliotecas do Jellyfin…"
      : usesSaved && saved.data && !saved.data.ok
        ? `Não foi possível listar as bibliotecas (${saved.data.error}). Teste a conexão.`
        : "Teste a conexão para listar as bibliotecas do Jellyfin.";

  const onSave = () => {
    if (!built.ok) return;
    save.mutate(built.update, { onSuccess: () => onSaved(true) });
  };
  // Chave a remover: testa sem chave, e não com a salva.
  const onTest = () =>
    test.mutate({ url: form.url.trim(), apiKey: form.removeKey ? "" : form.apiKey.trim() || undefined });

  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
    >
      <Card title="Jellyfin">
        <label className="flex min-h-10 items-center gap-2.5 text-sm">
          <input
            type="checkbox"
            className="h-4.5 w-4.5 accent-[var(--c-accent)]"
            checked={form.enabled}
            onChange={(e) => set({ enabled: e.target.checked })}
          />
          Avisar o Jellyfin quando um download termina com algo novo
        </label>
        <Field label="URL do servidor" hint="Como o GoAnime Web enxerga o Jellyfin (ex.: http://jellyfin:8096).">
          {(control) => (
            <input
              {...control}
              className={`${inputClass} w-full`}
              value={form.url}
              onChange={(e) => set({ url: e.target.value })}
            />
          )}
        </Field>
        <Field
          label="API key"
          hint={
            needsKey
              ? "Ao trocar a URL, digite a API key de novo."
              : "Crie em Painel → Chaves de API no Jellyfin. A chave salva nunca volta inteira para o navegador."
          }
        >
          {(control) => (
            <div className="flex gap-2">
              <input
                {...control}
                type="password"
                autoComplete="off"
                className={`${inputClass} min-w-0 flex-1`}
                placeholder={
                  form.removeKey ? "Será removida ao salvar" : view.jellyfin.apiKeySet ? `Salva (${view.jellyfin.apiKey}): deixe vazio para manter` : "Cole a API key"
                }
                value={form.apiKey}
                disabled={form.removeKey}
                onChange={(e) => set({ apiKey: e.target.value })}
              />
              {view.jellyfin.apiKeySet && (
                <Button variant="ghost" onClick={() => set({ removeKey: !form.removeKey, apiKey: "" })}>
                  {form.removeKey ? "Manter chave" : "Remover chave"}
                </Button>
              )}
            </div>
          )}
        </Field>
        <div className="space-y-2">
          <Button onClick={onTest} disabled={test.isPending || !form.url.trim()}>
            {test.isPending ? "Testando…" : "Testar conexão"}
          </Button>
          <ErrorBox error={test.error} />
          {test.data && <TestResult result={test.data} />}
        </div>
        <FieldGroup label="Depois do download">
          <div className="flex flex-wrap gap-2">
            <Chip active={form.refreshMode === "all"} onClick={() => set({ refreshMode: "all" })}>
              Atualizar todas as bibliotecas
            </Chip>
            <Chip active={form.refreshMode === "library"} onClick={() => set({ refreshMode: "library" })}>
              Só a biblioteca do que foi baixado
            </Chip>
          </div>
        </FieldGroup>
        {form.refreshMode === "library" && (
          <div className="space-y-2">
            <p className="text-[13px] text-muted">{librariesHint}</p>
            {TYPES.map((t) => (
              <LibrarySelect
                key={t.value}
                label={t.label}
                value={form.libraryIds[t.value] ?? ""}
                libraries={libraries}
                onChange={(id) => set({ libraryIds: { ...form.libraryIds, [t.value]: id } })}
              />
            ))}
          </div>
        )}
      </Card>

      <Card title="Pastas das bibliotecas">
        <p className="text-[13px] text-muted">
          Caminhos dentro do container, no mesmo disco da pasta temporária. Valem para os próximos episódios e para a aba
          Biblioteca; nada é movido.
        </p>
        {TYPES.map((t) => (
          <Field key={t.value} label={t.label}>
            {(control) => (
              <input
                {...control}
                className={`${inputClass} w-full font-mono`}
                value={form.folders[t.value]}
                onChange={(e) => set({ folders: { ...form.folders, [t.value]: e.target.value } })}
              />
            )}
          </Field>
        ))}
      </Card>

      <Card title="Limites">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Espaço livre mínimo (GB)" hint="Abaixo disso o episódio não começa.">
            {(control) => (
              <input
                {...control}
                inputMode="decimal"
                className={`${inputClass} w-full`}
                value={form.minFreeGb}
                onChange={(e) => set({ minFreeGb: e.target.value })}
              />
            )}
          </Field>
          <Field label="Tempo limite das fontes (s)" hint="Busca, temporadas e episódios.">
            {(control) => (
              <input
                {...control}
                inputMode="numeric"
                className={`${inputClass} w-full`}
                value={form.bridgeTimeoutS}
                onChange={(e) => set({ bridgeTimeoutS: e.target.value })}
              />
            )}
          </Field>
          <Field label="Download sem progresso (s)" hint="Depois disso o download é encerrado.">
            {(control) => (
              <input
                {...control}
                inputMode="numeric"
                className={`${inputClass} w-full`}
                value={form.downloadIdleS}
                onChange={(e) => set({ downloadIdleS: e.target.value })}
              />
            )}
          </Field>
        </div>
      </Card>

      <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] -mx-4 space-y-2 border-t border-line bg-bg/95 px-4 py-3 backdrop-blur-md sm:bottom-0">
        <ErrorBox error={built.ok ? save.error : built.error} />
        <div className="flex items-center gap-2">
          <Button type="submit" variant="primary" disabled={!dirty || !built.ok || save.isPending}>
            {save.isPending ? "Salvando…" : "Salvar"}
          </Button>
          <Button
            variant="ghost"
            disabled={!dirty || save.isPending}
            onClick={() => {
              setForm(formFromView(view));
              save.reset();
              test.reset();
            }}
          >
            Descartar
          </Button>
          {justSaved && !dirty && (
            <span role="status" className="text-sm font-medium text-ok">
              Configurações salvas
            </span>
          )}
        </div>
      </div>
    </form>
  );
}

function TestResult({ result }: { result: NonNullable<ReturnType<typeof useTestJellyfin>["data"]> }) {
  if (!result.ok) return <ErrorBox error={result.error} />;
  return (
    <Notice>
      Conectado a {result.serverName} (Jellyfin {result.version}), {result.libraries.length} biblioteca(s).
    </Notice>
  );
}

function LibrarySelect({
  label,
  value,
  libraries,
  onChange,
}: {
  label: string;
  value: string;
  libraries: JellyfinLibrary[] | undefined;
  onChange: (id: string) => void;
}) {
  // Sem teste ainda, a biblioteca salva continua escolhida (só com o id).
  const known = !value || libraries?.some((l) => l.id === value);
  return (
    <label className="flex items-center gap-3 text-sm">
      <span className="w-16 shrink-0 text-muted">{label}</span>
      <select className={cx(inputClass, "min-w-0 flex-1")} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Nenhuma (atualiza todas)</option>
        {!known && <option value={value}>Biblioteca salva ({value})</option>}
        {libraries?.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
            {l.collectionType ? ` · ${l.collectionType}` : ""}
          </option>
        ))}
      </select>
    </label>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-4 rounded-2xl border border-line bg-surface p-5">
      <h3 id={id} className="text-base font-semibold">
        {title}
      </h3>
      {children}
    </section>
  );
}

const labelClass = "block text-[13px] font-semibold";

/**
 * Campo com rótulo e dica. O rótulo dá nome só ao controle (via `id`) e a dica
 * vira a descrição dele, para o nome lido pelo leitor de tela ser só o rótulo.
 */
function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: (control: { id: string; "aria-describedby"?: string }) => ReactNode;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      {children({ id, "aria-describedby": hint ? hintId : undefined })}
      {hint && (
        <p id={hintId} className="text-[13px] text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

/** Grupo de botões com um título (os chips de opção). */
function FieldGroup({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="space-y-1.5">
      <p id={id} className={labelClass}>
        {label}
      </p>
      {children}
    </div>
  );
}
