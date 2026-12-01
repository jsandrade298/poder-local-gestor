import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/** Dados abertos do município (função dados-publicos: IBGE, PNCP, Obrasgov, Câmara). */

export interface Municipio { id: number; nome: string; uf: string }
interface Serie { ano: string; valor: number }
export interface Licitacao { objeto: string; modalidade: string; orgao: string; unidade: string; esfera: string | null; valor_estimado: number | null; encerra: string | null; link: string }
export interface Obra { id: string; nome: string; descricao: string; situacao: string; tipo: string; responsavel: string; inicio_previsto: string | null; fim_previsto: string | null; valor_previsto: number | null; fontes: string[] }
export interface Deputado { id: number; nome: string; partido: string; foto: string; link: string }
type Secao<T> = (T & { atualizado_em: string | null; erro?: string; fonte: string; link: string }) | null;

export interface Painel {
  municipio: Municipio | null;
  ibge?: Secao<{ populacao_estimada: Serie | null; populacao_censo: Serie | null; area_km2: Serie | null; densidade: Serie | null; pib: Serie | null; pib_per_capita: number | null }>;
  licitacoes?: Secao<{ total: number; lista: Licitacao[] }>;
  obras?: Secao<{ total: number; amostra: number; lista: Obra[]; situacoes: { situacao: string; n: number }[] }>;
  deputados?: Secao<{ uf: string; total: number; lista: Deputado[]; por_partido: { partido: string; n: number }[] }>;
  atualizando?: string[];
}

async function chamar<T>(acao: string, corpo: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke("dados-publicos", { body: { acao, ...corpo } });
  if (error) {
    let msg = "Não consegui buscar os dados públicos agora.";
    try { msg = (await (error as any)?.context?.json())?.error || msg; } catch { /* sem corpo */ }
    throw new Error(msg);
  }
  return data as T;
}

export function useMunicipioDoGabinete() {
  return useQuery({
    queryKey: ["municipio-gabinete"],
    queryFn: () => chamar<{ municipio: Municipio | null; sugestoes: Municipio[] }>("municipio_gabinete"),
    staleTime: 10 * 60_000,
  });
}

/** Painel do município (do gabinete, sem `ibge`). Enquanto o PNCP/Obrasgov atualizam, pergunta de novo. */
export function usePainelMunicipio(ibge?: number | null, habilitado = true) {
  return useQuery({
    queryKey: ["painel-municipio", ibge ?? "gabinete"],
    queryFn: () => chamar<Painel>("painel", ibge ? { ibge } : {}),
    enabled: habilitado,
    staleTime: 5 * 60_000,
    refetchInterval: (q) => ((q.state.data as Painel | undefined)?.atualizando?.length ? 20_000 : false),
  });
}

export function useBuscaMunicipios(busca: string) {
  const b = busca.trim();
  return useQuery({
    queryKey: ["busca-municipios", b.toLowerCase()],
    queryFn: () => chamar<{ municipios: Municipio[] }>("municipios", { busca: b }).then((r) => r.municipios),
    enabled: b.length >= 2,
    staleTime: 60 * 60_000,
  });
}

export function useDefinirMunicipio() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ibge: number) => chamar<{ municipio: Municipio }>("definir_municipio", { ibge }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["municipio-gabinete"] });
      qc.invalidateQueries({ queryKey: ["painel-municipio"] });
    },
  });
}

export const formatarNumero = (n?: number | null) => (n == null ? "–" : n.toLocaleString("pt-BR"));
export const formatarReais = (n?: number | null, compacto = false) =>
  n == null ? "–" : n.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0, ...(compacto ? { notation: "compact" } : {}) });
export const dataCurta = (iso?: string | null) => (iso ? new Date(iso.length <= 10 ? iso + "T12:00:00" : iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" }) : "–");
