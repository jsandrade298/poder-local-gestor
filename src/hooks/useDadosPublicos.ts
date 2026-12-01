import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/** Dados abertos do município (função dados-publicos: IBGE, PNCP, Obrasgov, Câmara). */

export interface Municipio { id: number; nome: string; uf: string }
interface Serie { ano: string; valor: number }
export interface Licitacao { objeto: string; modalidade: string; orgao: string; unidade: string; esfera: string | null; valor_estimado: number | null; encerra: string | null; link: string }
export interface Obra { id: string; nome: string; descricao: string; situacao: string; tipo: string; responsavel: string; inicio_previsto: string | null; fim_previsto: string | null; valor_previsto: number | null; fontes: string[] }
export interface Deputado { id: number; nome: string; partido: string; foto: string; link: string; nascimento?: string | null; email?: string | null; telefone?: string | null; escolaridade?: string | null; emendas_cidade?: { empenhado: number; pago: number; n: number; pix?: number; portal?: number } | null }
export interface Soma { empenhado: number; liquidado: number; pago: number; n: number }
export interface Emenda { codigo: string; ano: number; tipo: string; autor: string; numero: string; local: string; funcao: string; subfuncao: string; empenhado: number; liquidado: number; pago: number; restos_pagos: number; pago_total: number; do_municipio?: boolean }
export interface Pix { ano: number; parlamentar: string; numero: string; situacao: string; valor: number; custeio: number; investimento: number; areas: string[]; plano: string; beneficiario: string; uf: string; impedimento: string | null; do_municipio?: boolean }
type SomaPix = { nome: string; valor: number; n: number };
export interface EmendasMunicipio {
  pix: { totais: { valor: number; n: number }; por_parlamentar: SomaPix[]; por_ano: SomaPix[]; por_area: SomaPix[]; lista: Pix[]; erro?: string; atualizando?: boolean; fonte: string; link: string };
  quem_mandou: { nome: string; id: number | null; partido: string; portal: number; pix: number; pago: number; n: number; total: number }[];
  anos: number[]; completo: boolean; progresso: { feitos: number; total: number }; totais: Soma;
  por_ano: (Soma & { nome: string })[]; por_autor: (Soma & { id: number; nome: string; partido: string })[]; por_funcao: (Soma & { nome: string })[]; por_tipo: (Soma & { nome: string })[];
  lista: Emenda[]; para_o_estado: Soma;
  cruzamento: { area: string; demandas_abertas: number; funcao: string | null; empenhado: number; pago: number; n: number; pix: number; pix_n: number }[];
  obs: string;
}
export interface EmendasDeputado {
  pix: { totais: { valor: number; n: number }; para_o_municipio: { valor: number; n: number } | null; por_destino: SomaPix[]; por_ano: SomaPix[]; lista: Pix[] };
  anos: number[]; totais: Soma; por_ano: (Soma & { nome: string })[]; para_o_municipio: (Soma & { municipio: string }) | null;
  por_local: (Soma & { nome: string })[]; por_funcao: (Soma & { nome: string })[]; por_tipo: (Soma & { nome: string })[]; lista: Emenda[]; erro?: string; link: string;
}
export interface Proposicao { id: number; tipo: string; numero: number; ano: number; ementa: string; link: string }
export interface FichaObra {
  id: string; nome: string; descricao: string | null; funcao_social: string | null; meta: string | null; situacao: string; especie: string | null; natureza: string | null; endereco: string | null;
  datas: { inicio_previsto: string | null; fim_previsto: string | null; inicio_efetivo: string | null; fim_efetivo: string | null; cadastro: string | null };
  execucao: { percentual: number | null; instrumento: string | null; forma: string | null; atualizado: string | null } | null;
  responsavel: string | null; repassadores: string[]; executores: string[]; tomadores: string[];
  investimentos: { fonte: string; valor: number }[]; populacao_beneficiada: number | null; desc_populacao: string | null; empregos: number | null;
  contratos: { numero: string; objeto: string; fornecedor: string; valor: number | null; vigencia: [string | null, string | null]; situacao: string; link: string | null }[];
  empenhos: { quantidade: number; empenhado: number; liquidado: number; pago: number; com_emenda: number } | null;
  paralisacoes: { data: string; descricao: string; justificativa: string | null }[]; observacoes: string | null; link: string; atualizado_em: string | null;
}
export interface FichaDeputado {
  id: number; nome: string; nome_civil: string; partido: string; uf: string; foto: string; situacao: string; condicao: string;
  nascimento: { data: string | null; local: string | null }; escolaridade: string | null;
  gabinete: { sala: string; predio: string; andar: string; telefone: string | null; email: string | null } | null;
  redes: string[]; comissoes: { sigla: string; nome: string; cargo: string }[]; proposicoes: Proposicao[]; citam_municipio: Proposicao[]; link: string; atualizado_em: string | null;
}
type Secao<T> = (T & { atualizado_em: string | null; erro?: string; fonte: string; link: string }) | null;

export interface Painel {
  municipio: Municipio | null;
  ibge?: Secao<{ populacao_estimada: Serie | null; populacao_censo: Serie | null; area_km2: Serie | null; densidade: Serie | null; pib: Serie | null; pib_per_capita: number | null }>;
  licitacoes?: Secao<{ total: number; lista: Licitacao[] }>;
  obras?: Secao<{ total: number; amostra: number; lista: Obra[]; situacoes: { situacao: string; n: number }[] }>;
  deputados?: Secao<{ uf: string; total: number; lista: Deputado[]; por_partido: { partido: string; n: number }[]; nascidos_aqui?: number }>;
  camara_municipio?: Secao<{ lista: Proposicao[] }>;
  emendas?: Secao<EmendasMunicipio>;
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

export function useFichaObra(id: string | null) {
  return useQuery({ queryKey: ["ficha-obra", id], queryFn: () => chamar<FichaObra>("obra", { id }), enabled: !!id, staleTime: 30 * 60_000 });
}
export function useFichaDeputado(id: number | null, municipio?: string) {
  return useQuery({ queryKey: ["ficha-deputado", id, municipio], queryFn: () => chamar<FichaDeputado>("deputado", { id, municipio }), enabled: !!id, staleTime: 30 * 60_000 });
}

export interface Senador { id: number; casa: "senado"; nome: string; nome_civil: string; partido: string; uf: string; foto: string; email: string | null; telefone: string | null; link: string }
export interface ItemProposicao { id: number; tipo: string; numero: number; ano: number; ementa: string; link: string; situacao?: string | null; tramitando?: boolean; data?: string | null; autoria?: string }
export interface PaginaProposicoes { itens: ItemProposicao[]; total: number; pagina: number; paginas: number; tipos: { tipo: string; n: number }[]; anos: number[]; total_geral: number }
export interface Favorecido { nome: string; uf: string | null; codigo: string | null; valor: number }
export interface EmendasCompletas {
  anos: number[]; emendas: (Emenda & { favorecidos: Favorecido[] | null })[]; favorecidos_progresso: { feitos: number; total: number };
  pix: Pix[]; municipio: string | null; atualizando: boolean; fonte: string;
}

export function useSenadores(ibge?: number | null, habilitado = true) {
  return useQuery({ queryKey: ["senadores", ibge ?? "gabinete"], queryFn: () => chamar<{ senadores: Senador[] }>("parlamentares", ibge ? { ibge } : {}).then((r) => r.senadores ?? []), enabled: habilitado, staleTime: 60 * 60_000 });
}
export function useSenador(id: number | null) {
  return useQuery({ queryKey: ["senador", id], queryFn: () => chamar<Senador>("senador", { id }), enabled: !!id, staleTime: 60 * 60_000 });
}
export function useProposicoesParlamentar(casa: "camara" | "senado", id: number | null, f: { tipo?: string | null; ano?: number | null; texto?: string; pagina: number }) {
  return useQuery({
    queryKey: ["proposicoes-parl", casa, id, f.tipo ?? "", f.ano ?? "", f.texto ?? "", f.pagina],
    queryFn: () => chamar<PaginaProposicoes>("proposicoes_parlamentar", { casa, id, tipo: f.tipo || undefined, ano: f.ano || undefined, texto: f.texto || undefined, pagina: f.pagina }),
    enabled: !!id, staleTime: 30 * 60_000, placeholderData: (ant) => ant,
  });
}
/** Todas as emendas (4 anos), Pix e favorecidos; pergunta de novo enquanto os favorecidos chegam. */
export function useEmendasParlamentar(nome: string | null | undefined, ibge?: number | null) {
  return useQuery({
    queryKey: ["emendas-parl", nome, ibge ?? "gabinete"],
    queryFn: () => chamar<EmendasCompletas>("emendas_parlamentar", { nome, ...(ibge ? { ibge } : {}) }),
    enabled: !!nome, staleTime: 10 * 60_000, retry: 1,
    refetchInterval: (q) => ((q.state.data as EmendasCompletas | undefined)?.atualizando ? 25_000 : false),
  });
}

/** Emendas de um deputado (Portal da Transparência), com o município em destaque. */
export function useEmendasDeputado(nome: string | null | undefined, ibge?: number | null) {
  return useQuery({
    queryKey: ["emendas-deputado", nome, ibge ?? "gabinete"],
    queryFn: () => chamar<EmendasDeputado>("emendas_deputado", { nome, ...(ibge ? { ibge } : {}) }),
    enabled: !!nome, staleTime: 30 * 60_000, retry: 1,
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
