import { useSyncExternalStore } from "react";
import { supabase } from "@/integrations/supabase/client";

/**
 * Anexos que a pessoa manda para o Jotinha (foto, PDF, vídeo). Ficam guardados
 * aqui — no navegador, sem ir para a IA — até virarem anexo de uma demanda:
 * a nova (o formulário recebe os arquivos) ou uma existente (ao registrar uma
 * atividade nela). Só demandas guardam arquivos no sistema.
 */

/** Os mesmos tipos dos formulários de demanda (PDF, imagens e vídeos) */
export const TIPOS_ACEITOS = ".pdf,.jpg,.jpeg,.png,.gif,.webp,.heic,.heif,.mp4,.webm,.ogg,.mov,.avi,.mkv,.m4v";
const MAX_MB = 50;

/** Fica só com PDF, imagem e vídeo de até 50 MB (o que a demanda aceita). */
export function filtrarArquivos(lista: FileList | File[] | null | undefined) {
  const todos = Array.from(lista ?? []);
  const ok = todos.filter((f) => (f.type === "application/pdf" || f.type.startsWith("image/") || f.type.startsWith("video/")) && f.size <= MAX_MB * 1024 * 1024);
  return { ok, recusados: todos.length - ok.length };
}

const tipoLegivel = (f: File) => (f.type.startsWith("image/") ? "foto" : f.type.startsWith("video/") ? "vídeo" : "PDF");
/** "2 fotos e 1 PDF" */
export function descreverArquivos(files: File[]) {
  const n = { foto: 0, vídeo: 0, PDF: 0 } as Record<string, number>;
  files.forEach((f) => { n[tipoLegivel(f)] += 1; });
  const partes = Object.entries(n).filter(([, q]) => q).map(([t, q]) => `${q} ${t === "PDF" ? (q > 1 ? "PDFs" : "PDF") : q > 1 ? `${t}s` : t}`);
  return partes.length > 1 ? `${partes.slice(0, -1).join(", ")} e ${partes[partes.length - 1]}` : partes[0] || "";
}

// ── Anexos à espera, na conversa ───────────────────────────────────

let pendentes: File[] = [];
const ouvintes = new Set<() => void>();
const avisar = () => ouvintes.forEach((f) => f());

export function useAnexosPendentes() {
  return useSyncExternalStore((f) => { ouvintes.add(f); return () => { ouvintes.delete(f); }; }, () => pendentes, () => pendentes);
}
export const anexosPendentes = () => pendentes;
export function adicionarPendentes(files: File[]) { if (files.length) { pendentes = [...pendentes, ...files]; avisar(); } }
export function removerPendente(i: number) { pendentes = pendentes.filter((_, j) => j !== i); avisar(); }
/** Entrega os anexos à espera (e esvazia a fila). */
export function usarPendentes() { const f = pendentes; pendentes = []; avisar(); return f; }

/** Sobe os arquivos para a demanda (mesmo lugar dos anexos do formulário). */
export async function anexarNaDemanda(demandaId: string, files: File[], uid: string) {
  const enviados: string[] = [];
  for (const file of files) {
    const limpo = file.name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9.-]/g, "_");
    const caminho = `${demandaId}/${Date.now().toString(36)}-${limpo}`;
    const { error } = await supabase.storage.from("demanda-anexos").upload(caminho, file);
    if (error) throw new Error(`não consegui enviar ${file.name}: ${error.message}`);
    const { error: e2 } = await supabase.from("anexos").insert({
      demanda_id: demandaId, nome_arquivo: file.name, tipo_arquivo: file.type, tamanho_arquivo: file.size, url_arquivo: caminho, uploaded_by: uid,
    });
    if (e2) throw new Error(`o arquivo ${file.name} subiu, mas não entrou na demanda: ${e2.message}`);
    enviados.push(file.name);
  }
  return enviados;
}
