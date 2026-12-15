// Nomes de pasta/arquivo do Jellyfin (plano MIN-2, seção 4.2). Usado pelo
// server (caminhos) e pelo web (nome pré-preenchido no painel do título).

const LANG_TAG = String.raw`(?:pt-?br|english|ingl[eê]s|dublado|legendado|dub|leg|sub|legendas?)`;
const BRACKET_TAG = /\[[^\]]*\]/g;
const PAREN_LANG_TAG = new RegExp(String.raw`\(\s*${LANG_TAG}\s*\)`, "gi");

/** Nome limpo para sugerir na UI: tira tags como `[PT-BR]`, `[English]`, `(Dublado)`, `(Legendado)`. */
export function cleanTitle(name: string): string {
  return safeName(name.replace(PAREN_LANG_TAG, " "));
}

/**
 * Nome seguro para o sistema de arquivos. Tira tags entre colchetes, troca
 * `/ \ : * ? " < > |` e caracteres de controle, junta espaços e remove pontos
 * e espaços nas pontas. Mantém `(Legendado)` digitado pelo usuário, que é o
 * jeito da v1 de separar Dublado e Legendado da mesma obra (seção 4.2).
 */
export function safeName(name: string): string {
  return name
    .replace(BRACKET_TAG, " ")
    .replace(/:/g, " - ")
    .replace(/[/\\*?"<>|\p{Cc}]/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+-(\s+-)+/g, " -")
    .replace(/^[\s.-]+|[\s.]+$/g, "");
}

/** Número com 2 dígitos (3 a partir de 100). */
export function pad(n: number): string {
  return String(n).padStart(n >= 100 ? 3 : 2, "0");
}
