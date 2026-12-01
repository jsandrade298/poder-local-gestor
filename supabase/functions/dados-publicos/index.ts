// ============================================================
// dados-publicos — dados abertos do município para a tela Município,
// o cartão do Início e o Jotinha (01/12/2026).
//
// Corpo JSON { acao, ... }:
//   municipios          { busca }   procura municípios pelo nome (IBGE)
//   municipio_gabinete              o município do gabinete (ou uma sugestão
//                                   tirada das cidades das demandas)
//   definir_municipio   { ibge }    grava o município do gabinete
//   painel              { ibge? }   IBGE (população, área, PIB), licitações com
//                                   proposta aberta (PNCP), obras com recursos
//                                   públicos (Obrasgov) e deputados federais da UF
//
// Fontes (públicas, sem chave): servicodados.ibge.gov.br, pncp.gov.br,
// api-publica.obrasgov.gestao.gov.br, dadosabertos.camara.leg.br.
// Tudo vai para a tabela dados_publicos_cache (igual para todos os
// gabinetes). O PNCP é lento (10 a 30 s): quando o cache está vencido, o
// painel responde com o que tem e atualiza em segundo plano
// ("atualizando": ["licitacoes"]); a tela pergunta de novo depois.
// ============================================================

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.57.0";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
class Erro extends Error { constructor(public status: number, msg: string) { super(msg); } }

const HORA = 3_600_000;
const VALIDADE = { municipios: 30 * 24 * HORA, ibge: 7 * 24 * HORA, deputados: 24 * HORA, obras: 24 * HORA, licitacoes: 6 * HORA };
const normalizar = (t: string) => (t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const hojeISO = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

async function obter(url: string, ms = 25_000) {
  const r = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`${r.status} em ${new URL(url).hostname}`);
  return await r.json();
}

// ── Cache ────────────────────────────────────────────────────────

async function lerCache(admin: SupabaseClient, chave: string) {
  const { data } = await admin.from("dados_publicos_cache").select("dados, atualizado_em").eq("chave", chave).maybeSingle();
  return data as null | { dados: any; atualizado_em: string };
}
const gravarCache = (admin: SupabaseClient, chave: string, dados: unknown) =>
  admin.from("dados_publicos_cache").upsert({ chave, dados, atualizado_em: new Date().toISOString() });
const venceu = (c: { atualizado_em: string } | null, validade: number) => !c || Date.now() - new Date(c.atualizado_em).getTime() > validade;

/** Lê do cache; se vencido, busca de novo (na hora ou em segundo plano). */
async function comCache<T>(admin: SupabaseClient, chave: string, validade: number, buscar: () => Promise<T>, fundo = false) {
  const c = await lerCache(admin, chave);
  if (!venceu(c, validade)) return { dados: c!.dados as T, atualizado_em: c!.atualizado_em, atualizando: false };
  const atualizar = buscar().then(async (d) => { await gravarCache(admin, chave, d); return d; });
  if (fundo && typeof EdgeRuntime !== "undefined") {
    EdgeRuntime.waitUntil(atualizar.catch((e) => console.error("dados-publicos fundo:", chave, e?.message)));
    return { dados: (c?.dados ?? null) as T | null, atualizado_em: c?.atualizado_em ?? null, atualizando: true };
  }
  try {
    const d = await atualizar;
    return { dados: d, atualizado_em: new Date().toISOString(), atualizando: false };
  } catch (e: any) {
    console.error("dados-publicos:", chave, e?.message);
    // Fonte fora do ar: usa o que estava guardado, mesmo vencido
    return { dados: (c?.dados ?? null) as T | null, atualizado_em: c?.atualizado_em ?? null, atualizando: false, erro: "Fonte indisponível agora" };
  }
}

// ── Fontes ───────────────────────────────────────────────────────

type Municipio = { id: number; nome: string; uf: string };

async function listaMunicipios(admin: SupabaseClient): Promise<Municipio[]> {
  const r = await comCache(admin, "ibge:municipios", VALIDADE.municipios, async () => {
    const d = await obter("https://servicodados.ibge.gov.br/api/v1/localidades/municipios?orderBy=nome", 30_000);
    return (d as any[]).map((m) => ({ id: m.id, nome: m.nome, uf: m.microrregiao?.mesorregiao?.UF?.sigla ?? m["regiao-imediata"]?.["regiao-intermediaria"]?.UF?.sigla ?? "" }));
  });
  return (r.dados ?? []) as Municipio[];
}

const serie = (d: any[], id: string) => {
  const s = d.find((x) => x.id === id)?.resultados?.[0]?.series?.[0]?.serie ?? {};
  const ano = Object.keys(s).sort().pop();
  return ano ? { ano, valor: Number(s[ano]) } : null;
};

async function dadosIbge(ibge: number) {
  const base = "https://servicodados.ibge.gov.br/api/v3/agregados";
  const loc = `localidades=N6%5B${ibge}%5D`;
  const [est, censo, pib] = await Promise.all([
    obter(`${base}/6579/periodos/-1/variaveis/9324?${loc}`).catch(() => []),
    obter(`${base}/4714/periodos/-1/variaveis/93%7C6318%7C614?${loc}`).catch(() => []),
    obter(`${base}/5938/periodos/-1/variaveis/37?${loc}`).catch(() => []),
  ]);
  const populacao = serie(est, "9324"), pop2022 = serie(censo, "93"), area = serie(censo, "6318"), densidade = serie(censo, "614"), pibT = serie(pib, "37");
  const habitantes = populacao?.valor || pop2022?.valor || 0;
  return {
    populacao_estimada: populacao, populacao_censo: pop2022, area_km2: area, densidade: densidade,
    // O PIB vem em mil reais
    pib: pibT ? { ano: pibT.ano, valor: pibT.valor * 1000 } : null,
    pib_per_capita: pibT && habitantes ? Math.round((pibT.valor * 1000) / habitantes) : null,
    fonte: "IBGE", link: "https://cidades.ibge.gov.br",
  };
}

/** Faz as chamadas em grupos (para não derrubar as APIs públicas). */
async function emLotes<T, R>(itens: T[], tamanho: number, f: (x: T) => Promise<R>) {
  const saida: R[] = [];
  for (let i = 0; i < itens.length; i += tamanho) saida.push(...(await Promise.all(itens.slice(i, i + tamanho).map(f))));
  return saida;
}

const CAMARA = "https://dadosabertos.camara.leg.br/api/v2";
/** Naturalidade e contato de cada deputado da UF (para filtrar "nascidos na cidade"). */
async function detalhesDeputados(ids: number[]) {
  const dets = await emLotes(ids, 10, (id) => obter(`${CAMARA}/deputados/${id}`, 15_000).then((r: any) => r.dados).catch(() => null));
  return Object.fromEntries(dets.filter(Boolean).map((d: any) => [d.id, {
    nascimento: d.municipioNascimento ? `${d.municipioNascimento}/${d.ufNascimento}` : null,
    email: d.ultimoStatus?.gabinete?.email ?? d.ultimoStatus?.email ?? null, telefone: d.ultimoStatus?.gabinete?.telefone ? `(61) ${d.ultimoStatus.gabinete.telefone}` : null,
    escolaridade: d.escolaridade ?? null, situacao: d.ultimoStatus?.situacao ?? null,
  }]));
}

const TIPOS_PROPOSICAO = new Set(["PL", "PLP", "PEC", "PDL", "REQ", "INC", "RIC", "PRC", "MSC", "MPV", "PLN"]);
const proposicao = (x: any) => ({ id: x.id, tipo: x.siglaTipo, numero: x.numero, ano: x.ano, ementa: String(x.ementa || "").slice(0, 300), link: `https://www.camara.leg.br/propostas-legislativas/${x.id}` });

/** Ficha do deputado: contato do gabinete, redes, comissões, proposições recentes e as que citam o município. */
async function fichaDeputado(id: number, municipio?: string) {
  const [d, orgaos, props, citam] = await Promise.all([
    obter(`${CAMARA}/deputados/${id}`).then((r: any) => r.dados),
    obter(`${CAMARA}/deputados/${id}/orgaos?dataInicio=${new Date().getFullYear() - 1}-01-01&itens=100`).then((r: any) => r.dados ?? []).catch(() => []),
    obter(`${CAMARA}/proposicoes?idDeputadoAutor=${id}&ordem=DESC&ordenarPor=id&itens=40`).then((r: any) => r.dados ?? []).catch(() => []),
    municipio ? obter(`${CAMARA}/proposicoes?idDeputadoAutor=${id}&keywords=${encodeURIComponent(municipio)}&ordem=DESC&ordenarPor=id&itens=15`).then((r: any) => r.dados ?? []).catch(() => []) : Promise.resolve([]),
  ]);
  const u = d.ultimoStatus ?? {};
  const hoje = hojeISO();
  const comissoes = (orgaos as any[]).filter((o) => !o.dataFim || o.dataFim >= hoje)
    .map((o) => ({ sigla: o.siglaOrgao, nome: o.nomeOrgao, cargo: o.titulo }))
    .filter((o, i, a) => a.findIndex((x) => x.sigla === o.sigla) === i)
    // Permanentes (CSAUDE, CE…) antes das especiais (PL233823…); titular antes de suplente
    .sort((a, b) => Number(/\d/.test(a.sigla)) - Number(/\d/.test(b.sigla)) || Number(/suplente/i.test(a.cargo)) - Number(/suplente/i.test(b.cargo)));
  return {
    id, nome: u.nome || d.nomeCivil, nome_civil: d.nomeCivil, partido: u.siglaPartido, uf: u.siglaUf, foto: u.urlFoto, situacao: u.situacao, condicao: u.condicaoEleitoral,
    nascimento: { data: d.dataNascimento, local: d.municipioNascimento ? `${d.municipioNascimento}/${d.ufNascimento}` : null },
    escolaridade: d.escolaridade,
    gabinete: u.gabinete ? { sala: u.gabinete.sala, predio: u.gabinete.predio, andar: u.gabinete.andar, telefone: u.gabinete.telefone ? `(61) ${u.gabinete.telefone}` : null, email: u.gabinete.email || u.email } : null,
    redes: [...(d.redeSocial ?? []), ...(d.urlWebsite ? [d.urlWebsite] : [])],
    comissoes,
    proposicoes: (props as any[]).filter((x) => TIPOS_PROPOSICAO.has(x.siglaTipo)).slice(0, 10).map(proposicao),
    citam_municipio: (citam as any[]).filter((x) => TIPOS_PROPOSICAO.has(x.siglaTipo)).slice(0, 10).map(proposicao),
    link: `https://www.camara.leg.br/deputados/${id}`,
  };
}

/** Proposições na Câmara que citam o município (pelo nome). */
async function proposicoesDoMunicipio(nome: string) {
  const r = await obter(`${CAMARA}/proposicoes?keywords=${encodeURIComponent(nome)}&ordem=DESC&ordenarPor=id&itens=60`);
  const lista = ((r as any).dados ?? []).filter((x: any) => TIPOS_PROPOSICAO.has(x.siglaTipo)).slice(0, 25).map(proposicao);
  return { lista, fonte: "Câmara dos Deputados", link: `https://www.camara.leg.br/busca-portal/proposicoes/pesquisa-simplificada?q=${encodeURIComponent(nome)}` };
}

/** Ficha completa da obra: execução, prazos, quem faz, contratos, empenhos e paralisações. */
async function fichaObra(id: string) {
  const base = "https://api-publica.obrasgov.gestao.gov.br/obras";
  const q = `id_projeto_investimento=${encodeURIComponent(id)}`;
  const pegar = (ep: string) => obter(`${base}/${ep}?${q}&pagina=1&tamanho_da_pagina=50`, 20_000).then((r: any) => r.data ?? []).catch(() => []);
  const [proj, exec, contratos, empenhos, hist] = await Promise.all([
    obter(`${base}/projeto-investimento?${q}`).then((r: any) => r.data?.[0]),
    pegar("execucao-fisica"), pegar("contrato"), pegar("empenho"), pegar("historico-situacao-cancelada-paralisada"),
  ]);
  if (!proj) throw new Erro(404, "Obra não encontrada no Obrasgov.");
  const ex = (exec as any[]).sort((a, b) => String(b.dt_atualizacao_execucao).localeCompare(String(a.dt_atualizacao_execucao)))[0];
  const soma = (k: string) => (empenhos as any[]).reduce((s, e) => s + (Number(e[k]) || 0), 0);
  const nomes = (xs: any[] | undefined, k: string) => [...new Set((xs ?? []).map((x) => x[k]).filter(Boolean))];
  return {
    id, nome: proj.desc_nome, descricao: proj.desc_projeto, funcao_social: proj.desc_funcao_social, meta: proj.desc_meta_global,
    situacao: proj.situacao, especie: proj.especie_intervencao, natureza: proj.natureza_intervencao,
    endereco: [proj.desc_endereco, proj.nr_cep ? `CEP ${proj.nr_cep}` : ""].filter(Boolean).join(" · ") || null,
    datas: { inicio_previsto: proj.dt_inicial_prevista, fim_previsto: proj.dt_final_prevista, inicio_efetivo: proj.dt_inicial_efetiva, fim_efetivo: proj.dt_final_efetiva, cadastro: proj.dt_cadastro },
    execucao: ex ? { percentual: ex.percentual_execucao_fisica, instrumento: ex.tipo_instrumento, forma: ex.tipo_forma_execucao, atualizado: ex.dt_atualizacao_execucao, inicio: ex.dt_inicial_execucao, fim: ex.dt_final_execucao } : null,
    responsavel: proj.organizacao_resp, repassadores: nomes(proj.repassadores, "organizacao_repassador"), executores: nomes(proj.executores, "organizacao_executor"), tomadores: nomes(proj.tomadores, "organizacao_tomador"),
    investimentos: (proj.investimentos_previstos ?? []).map((i: any) => ({ fonte: i.desc_nome_fonte_recurso, valor: Number(i.vl_investimento_previsto) || 0 })),
    populacao_beneficiada: proj.populacao_beneficiada, desc_populacao: proj.desc_populacao_beneficiada, empregos: proj.qtd_empregos_gerados,
    contratos: (contratos as any[]).slice(0, 10).map((c) => ({ numero: c.numero_contrato, objeto: c.objeto_contrato, fornecedor: c.fornecedor_contrato, valor: Number(c.valor_global_contrato) || null, vigencia: [c.vigencia_inicio_contrato, c.vigencia_fim_contrato], situacao: c.situacao_contrato, link: c.link_transparencia })),
    empenhos: empenhos.length ? { quantidade: empenhos.length, empenhado: soma("valor_empenho"), liquidado: soma("liquidado"), pago: soma("pago"), com_emenda: (empenhos as any[]).filter((e) => e.codigo_autor_emenda).length } : null,
    paralisacoes: (hist as any[]).slice(0, 10).map((h) => ({ data: h.data_historico_situacao_investimento, descricao: h.descricao_historico_situacao_investimento, justificativa: h.justificativa_cancelada_paralisada })),
    observacoes: proj.obs_pertinentes_intervencao,
    fonte: "Obrasgov.br", link: "https://obrasgov.gestao.gov.br/obrasgov/",
  };
}

async function deputadosDaUf(uf: string) {
  const d = await obter(`https://dadosabertos.camara.leg.br/api/v2/deputados?siglaUf=${uf}&ordem=ASC&ordenarPor=nome&itens=100`);
  const lista = ((d as any).dados ?? []).map((x: any) => ({ id: x.id, nome: x.nome, partido: x.siglaPartido, foto: x.urlFoto, link: `https://www.camara.leg.br/deputados/${x.id}` }));
  const porPartido: Record<string, number> = {};
  lista.forEach((x: any) => { porPartido[x.partido] = (porPartido[x.partido] || 0) + 1; });
  return { uf, total: lista.length, lista, por_partido: Object.entries(porPartido).sort((a, b) => b[1] - a[1]).map(([partido, n]) => ({ partido, n })), fonte: "Câmara dos Deputados" };
}

async function obrasDoMunicipio(ibge: number) {
  const base = "https://api-publica.obrasgov.gestao.gov.br/obras";
  const g = await obter(`${base}/geometria?cod_ibge=${ibge}&pagina=1&tamanho_da_pagina=200`);
  const ids = [...new Set<string>(((g as any).data ?? []).map((x: any) => String(x.id_projeto_investimento)))].slice(0, 80);
  const projetos = (await emLotes(ids, 12, (id) =>
    obter(`${base}/projeto-investimento?id_projeto_investimento=${encodeURIComponent(id)}`, 15_000).then((r: any) => r.data?.[0]).catch(() => null),
  )).filter(Boolean);
  const ordem = (s: string) => (/execu/i.test(s) ? 0 : /paralis/i.test(s) ? 1 : /cadastr|licita|contrat/i.test(s) ? 2 : /conclu/i.test(s) ? 4 : 3);
  const lista = projetos.map((p: any) => ({
    id: p.id_projeto_investimento, nome: p.desc_nome, descricao: String(p.desc_projeto || "").slice(0, 300), situacao: p.situacao || "–",
    tipo: [p.especie_intervencao, p.natureza_intervencao].filter((x: string) => x && x !== "Outros").join(" · "),
    responsavel: p.organizacao_resp, inicio_previsto: p.dt_inicial_prevista, fim_previsto: p.dt_final_prevista,
    valor_previsto: (p.investimentos_previstos ?? []).reduce((s: number, i: any) => s + (Number(i.vl_investimento_previsto) || 0), 0) || null,
    fontes: [...new Set((p.investimentos_previstos ?? []).map((i: any) => i.desc_nome_fonte_recurso).filter(Boolean))],
    cadastro: p.dt_cadastro,
  })).sort((a: any, b: any) => ordem(a.situacao) - ordem(b.situacao) || String(b.cadastro).localeCompare(String(a.cadastro)));
  const situacoes: Record<string, number> = {};
  lista.forEach((o: any) => { situacoes[o.situacao] = (situacoes[o.situacao] || 0) + 1; });
  return {
    total: (g as any).total_items ?? lista.length, amostra: lista.length, lista,
    situacoes: Object.entries(situacoes).map(([situacao, n]) => ({ situacao, n })),
    fonte: "Obrasgov.br", link: "https://obrasgov.gestao.gov.br/obrasgov/",
  };
}

/** Licitações com proposta aberta (pregão eletrônico, concorrência eletrônica e dispensa). */
async function licitacoesDoMunicipio(ibge: number) {
  const fim = new Date(Date.now() + 90 * 24 * HORA).toISOString().slice(0, 10).replace(/-/g, "");
  const modalidades = [6, 4, 8];
  const partes = await Promise.all(modalidades.map((m) =>
    obter(`https://pncp.gov.br/api/consulta/v1/contratacoes/proposta?dataFinal=${fim}&codigoModalidadeContratacao=${m}&codigoMunicipioIbge=${ibge}&pagina=1&tamanhoPagina=50`, 55_000)
      .catch((e) => { console.error("pncp", m, e?.message); return null; }),
  ));
  if (partes.every((p) => !p)) throw new Error("PNCP fora do ar");
  const total = partes.reduce((s, p: any) => s + (p?.totalRegistros || 0), 0);
  const lista = partes.flatMap((p: any) => p?.data ?? []).map((x: any) => {
    const [cnpjSeq, ano] = String(x.numeroControlePNCP || "").split("/");
    const [cnpj, , seq] = (cnpjSeq || "").split("-");
    return {
      objeto: String(x.objetoCompra || "").replace(/\s+/g, " ").slice(0, 280), modalidade: x.modalidadeNome,
      orgao: x.orgaoEntidade?.razaoSocial, unidade: x.unidadeOrgao?.nomeUnidade, esfera: x.orgaoEntidade?.esferaId === "M" ? "municipal" : x.orgaoEntidade?.esferaId === "E" ? "estadual" : x.orgaoEntidade?.esferaId === "F" ? "federal" : null,
      valor_estimado: Number(x.valorTotalEstimado) || null, encerra: x.dataEncerramentoProposta,
      link: cnpj && ano && seq ? `https://pncp.gov.br/app/editais/${cnpj}/${ano}/${Number(seq)}` : x.linkSistemaOrigem,
    };
  }).filter((x: any) => !x.encerra || x.encerra.slice(0, 10) >= hojeISO())
    .sort((a: any, b: any) => String(a.encerra).localeCompare(String(b.encerra)));
  return { total, lista: lista.slice(0, 60), fonte: "PNCP", link: "https://pncp.gov.br/app/editais?status=recebendo_proposta" };
}

// ── Emendas parlamentares (Portal da Transparência / CGU) ────────────
// A API não filtra por município: buscamos as emendas de cada deputado do
// estado (ano atual e anterior), guardamos por autor/ano e somamos o que tem
// o município como "local do gasto". O Portal limita as consultas por minuto,
// então a busca vai em lotes, em segundo plano, com o progresso na tela.

const PORTAL = "https://api.portaldatransparencia.gov.br/api-de-dados";
const temChavePortal = () => !!Deno.env.get("TRANSPARENCIA_API_KEY");
/** "1.234.567,89" (ou 1234567.89) → número */
const reais = (v: unknown) => {
  const t = String(v ?? "").replace(/[R$\s]/g, "");
  if (!t) return 0;
  const n = t.includes(",") ? Number(t.replace(/\./g, "").replace(",", ".")) : Number(t);
  return Number.isFinite(n) ? n : 0;
};

async function portal(caminho: string) {
  for (let tentativa = 0; tentativa < 4; tentativa++) {
    const r = await fetch(PORTAL + caminho, { headers: { "chave-api-dados": Deno.env.get("TRANSPARENCIA_API_KEY") || "", Accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
    if (r.status === 429) { await new Promise((ok) => setTimeout(ok, 4000 * (tentativa + 1))); continue; }
    if (r.status === 401 || r.status === 403) throw new Error("chave do Portal da Transparência recusada");
    if (!r.ok) throw new Error(`${r.status} no Portal da Transparência`);
    return await r.json();
  }
  throw new Error("Portal da Transparência: limite de consultas");
}

export interface Emenda {
  codigo: string; ano: number; tipo: string; autor: string; numero: string; local: string; funcao: string; subfuncao: string;
  empenhado: number; liquidado: number; pago: number; restos_pagos: number;
}
const emendaDoPortal = (x: any): Emenda => ({
  codigo: String(x.codigoEmenda ?? ""), ano: Number(x.ano) || 0, tipo: String(x.tipoEmenda ?? ""), autor: String(x.nomeAutor || x.autor || ""),
  numero: String(x.numeroEmenda ?? ""), local: String(x.localidadeDoGasto ?? ""), funcao: String(x.funcao ?? ""), subfuncao: String(x.subfuncao ?? ""),
  empenhado: reais(x.valorEmpenhado), liquidado: reais(x.valorLiquidado), pago: reais(x.valorPago), restos_pagos: reais(x.valorRestoPago),
});

const mesmoAutor = (dito: string, doPortal: string) => {
  const a = normalizar(dito).replace(/[^a-z ]/g, ""), b = normalizar(doPortal).replace(/[^a-z ]/g, "");
  return !!a && !!b && (a === b || b.startsWith(a + " ") || a.startsWith(b + " "));
};

/** Amostra crua de respostas do Portal (para conferir formato), guardada em dados_publicos_cache "teste:portal". */
let diagnostico: { admin: SupabaseClient; feito: boolean } | null = null;

/** Todas as emendas de um autor num ano (todas as páginas). O Portal guarda nomes em MAIÚSCULAS. */
async function buscarEmendasDoAutor(nome: string, ano: number): Promise<Emenda[]> {
  const semAcento = nome.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const variantes = [...new Set([nome.toUpperCase(), semAcento.toUpperCase(), nome])];
  for (const v of variantes) {
    const todas: Emenda[] = [];
    let tamanho = 0, cru: unknown = null;
    for (let pagina = 1; pagina <= 30; pagina++) {
      const d = await portal(`/emendas?nomeAutor=${encodeURIComponent(v)}&ano=${ano}&pagina=${pagina}`);
      const lista = Array.isArray(d) ? d : [];
      if (pagina === 1) { tamanho = lista.length; cru = Array.isArray(d) ? lista.slice(0, 2) : d; }
      todas.push(...lista.map(emendaDoPortal));
      if (!lista.length || lista.length < tamanho) break;
    }
    if (diagnostico && !diagnostico.feito) {
      diagnostico.feito = true;
      await gravarCache(diagnostico.admin, "teste:portal", { nome: v, ano, quantidade: todas.length, amostra_crua: cru, autores: [...new Set(todas.map((e) => e.autor))].slice(0, 5), locais: [...new Set(todas.map((e) => e.local))].slice(0, 8) });
    }
    // O filtro do Portal é "contém": fica só com o autor certo
    const doAutor = todas.filter((e) => mesmoAutor(nome, e.autor));
    if (doAutor.length) return doAutor;
  }
  return [];
}

const chaveAutor = (nome: string, ano: number) => `emendas:${normalizar(nome).replace(/[^a-z0-9]+/g, "-")}:${ano}`;
const validadeAno = (ano: number) => (ano >= new Date().getFullYear() ? 24 * HORA : 7 * 24 * HORA);

async function emendasDoAutor(admin: SupabaseClient, nome: string, ano: number, fundo = false) {
  return comCache(admin, chaveAutor(nome, ano), validadeAno(ano), () => buscarEmendasDoAutor(nome, ano), fundo);
}

/** Busca, em lote, os autores/anos que faltam no cache (com trava para não rodar dois lotes juntos). */
async function completarEmendas(admin: SupabaseClient, uf: string, pendentes: { nome: string; ano: number }[]) {
  const d = await lerCache(admin, "teste:portal");
  if (venceu(d, HORA)) diagnostico = { admin, feito: false };
  const trava = `trava:emendas:${uf}`;
  const t = await lerCache(admin, trava);
  if (t && Date.now() - new Date(t.atualizado_em).getTime() < 100_000) return;
  await gravarCache(admin, trava, { inicio: new Date().toISOString() });
  try {
    await emLotes(pendentes.slice(0, 12), 3, async (p) => {
      try { await gravarCache(admin, chaveAutor(p.nome, p.ano), await buscarEmendasDoAutor(p.nome, p.ano)); }
      catch (e: any) { console.error("emendas", p.nome, p.ano, e?.message); }
    });
  } finally { await admin.from("dados_publicos_cache").delete().eq("chave", trava); }
}

const anosEmendas = () => { const a = new Date().getFullYear(); return [a, a - 1]; };
/** Local do gasto é o município? ("CAMPINAS - SP", "Campinas/SP" — nome exato, mesma UF) */
const doMunicipio = (e: Emenda, m: Municipio) => {
  const l = normalizar(e.local).replace(/\s+/g, " ").trim();
  if (/\(uf\)|nacional|exterior|multiplo/.test(l)) return false;
  const mm = l.match(/^(.*?)\s*[-/]\s*([a-z]{2})$/);
  return !!mm && mm[1] === normalizar(m.nome) && mm[2] === normalizar(m.uf);
};
const NOME_UF: Record<string, string> = {
  AC: "Acre", AL: "Alagoas", AP: "Amapá", AM: "Amazonas", BA: "Bahia", CE: "Ceará", DF: "Distrito Federal", ES: "Espírito Santo", GO: "Goiás", MA: "Maranhão",
  MT: "Mato Grosso", MS: "Mato Grosso do Sul", MG: "Minas Gerais", PA: "Pará", PB: "Paraíba", PR: "Paraná", PE: "Pernambuco", PI: "Piauí", RJ: "Rio de Janeiro",
  RN: "Rio Grande do Norte", RS: "Rio Grande do Sul", RO: "Rondônia", RR: "Roraima", SC: "Santa Catarina", SP: "São Paulo", SE: "Sergipe", TO: "Tocantins",
};
/** Emenda para o estado inteiro (local "SÃO PAULO (UF)") */
const doEstado = (e: Emenda, m: Municipio) => /\(uf\)/.test(normalizar(e.local)) && normalizar(e.local).startsWith(normalizar(NOME_UF[m.uf] ?? m.uf));

function somar(lista: Emenda[]) {
  return lista.reduce((t, e) => ({ empenhado: t.empenhado + e.empenhado, liquidado: t.liquidado + e.liquidado, pago: t.pago + e.pago + e.restos_pagos, n: t.n + 1 }), { empenhado: 0, liquidado: 0, pago: 0, n: 0 });
}
function agrupar(lista: Emenda[], chave: (e: Emenda) => string) {
  const g = new Map<string, Emenda[]>();
  lista.forEach((e) => { const k = chave(e) || "Não informado"; g.set(k, [...(g.get(k) ?? []), e]); });
  return [...g.entries()].map(([nome, es]) => ({ nome, ...somar(es) })).sort((a, b) => b.empenhado - a.empenhado);
}
const resumoEmenda = (e: Emenda) => ({ ...e, pago_total: e.pago + e.restos_pagos });

// Áreas do gabinete × funções do orçamento (para cruzar demandas com emendas)
const FUNCOES: [RegExp, RegExp][] = [
  [/saude|ubs|hospital/, /saude/], [/educa|escola|creche|ensino/, /educacao/], [/assist|social|crianca|idoso|famil/, /assistencia/],
  [/urban|obra|infra|paviment|ilumin|buraco|via|praca/, /urbanismo/], [/transport|mobilid|onibus|transit/, /transporte/],
  [/sanea|agua|esgoto|drenag/, /saneamento/], [/habita|moradia/, /habitacao/], [/esporte|lazer/, /desporto/], [/cultura|turismo/, /cultura|turismo/],
  [/seguran|guarda|policia/, /seguranca/], [/ambient|lixo|limpeza|arbor|verde/, /gestao ambiental|ambiental/], [/agric|rural/, /agricultura/], [/trabalho|emprego/, /trabalho/],
];
const funcaoDaArea = (area: string) => FUNCOES.find(([a]) => a.test(normalizar(area)))?.[1] ?? null;

async function emendasDoMunicipio(admin: SupabaseClient, m: Municipio, deputados: { id: number; nome: string; partido: string }[], tenantId: string | null) {
  const anos = anosEmendas();
  // Emendas Pix com a prefeitura como beneficiária (Transferegov), guardadas por 24 h
  const pixC = await comCache(admin, `pix:${m.id}`, 24 * HORA, () => pixDoMunicipio(m), true);
  const pix = ((pixC.dados ?? []) as Pix[]);
  const pares = deputados.flatMap((d) => anos.map((ano) => ({ d, ano })));
  // Uma leitura só para todos os autores/anos
  const chaves = pares.map((p) => chaveAutor(p.d.nome, p.ano));
  const lidos = new Map<string, { dados: any; atualizado_em: string }>();
  for (let i = 0; i < chaves.length; i += 100) {
    const { data } = await admin.from("dados_publicos_cache").select("chave, dados, atualizado_em").in("chave", chaves.slice(i, i + 100));
    (data ?? []).forEach((r: any) => lidos.set(r.chave, { dados: r.dados, atualizado_em: r.atualizado_em }));
  }
  const caches = pares.map((p) => ({ ...p, c: lidos.get(chaveAutor(p.d.nome, p.ano)) ?? null }));
  const pendentes = caches.filter((x) => venceu(x.c, validadeAno(x.ano))).map((x) => ({ nome: x.d.nome, ano: x.ano }));
  const faltando = caches.filter((x) => !x.c).length;
  if (pendentes.length && typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(completarEmendas(admin, m.uf, pendentes).catch((e) => console.error("emendas lote:", e?.message)));
  const todas: (Emenda & { deputado_id: number; partido: string })[] = caches.flatMap((x) => ((x.c?.dados ?? []) as Emenda[]).map((e) => ({ ...e, deputado_id: x.d.id, partido: x.d.partido })));
  const daqui = todas.filter((e) => doMunicipio(e, m));
  // Amostra de "local do gasto" no log, para conferir o formato do Portal
  if (todas.length && !daqui.length) console.log("emendas: nenhum local bate com", m.nome, "— exemplos:", [...new Set(todas.slice(0, 200).map((e) => e.local))].slice(0, 12).join(" | "));
  const porAutor = new Map<number, Emenda[]>();
  daqui.forEach((e) => porAutor.set(e.deputado_id, [...(porAutor.get(e.deputado_id) ?? []), e]));
  const ranking = [...porAutor.entries()].map(([id, es]) => ({ id, nome: deputados.find((d) => d.id === id)?.nome ?? es[0].autor, partido: deputados.find((d) => d.id === id)?.partido ?? "", ...somar(es) }))
    .sort((a, b) => b.empenhado - a.empenhado);

  // Cruzamento com as demandas abertas do gabinete, por área
  let cruzamento: { area: string; demandas_abertas: number; funcao: string | null; empenhado: number; pago: number; n: number }[] = [];
  if (tenantId) {
    const [{ data: areas }, { data: st }] = await Promise.all([
      admin.from("areas").select("id, nome").eq("tenant_id", tenantId),
      admin.from("demanda_status").select("slug, is_final").eq("tenant_id", tenantId),
    ]);
    const finais = (st ?? []).filter((x: any) => x.is_final).map((x: any) => x.slug);
    let q = admin.from("demandas").select("area_id").eq("tenant_id", tenantId).is("excluida_em", null);
    if (finais.length) q = q.not("status", "in", `(${finais.map((f: string) => `"${f}"`).join(",")})`);
    const { data: abertas, error } = await q.limit(20000);
    const lista = error ? [] : (abertas ?? []);
    const porArea = new Map<string, number>();
    lista.forEach((d: any) => { if (d.area_id) porArea.set(d.area_id, (porArea.get(d.area_id) || 0) + 1); });
    cruzamento = (areas ?? []).map((a: any) => {
      const f = funcaoDaArea(a.nome);
      const es = f ? daqui.filter((e) => f.test(normalizar(e.funcao))) : [];
      const px = f ? pix.filter((x) => x.areas.some((ar) => f.test(normalizar(ar)))) : [];
      const sp = somarPix(px);
      return { area: a.nome, demandas_abertas: porArea.get(a.id) || 0, funcao: es[0]?.funcao ?? px[0]?.areas.find((ar) => f!.test(normalizar(ar))) ?? null, ...somar(es), pix: sp.valor, pix_n: sp.n };
    }).filter((x: any) => x.demandas_abertas || x.n || x.pix_n).sort((a: any, b: any) => b.demandas_abertas - a.demandas_abertas);
  }

  // Ranking combinado: emendas com local na cidade (Portal) + emendas Pix para a prefeitura (Transferegov)
  const combinado = new Map<string, { nome: string; id: number | null; partido: string; portal: number; pix: number; pago: number; n: number }>();
  ranking.forEach((r) => combinado.set(normalizar(r.nome), { nome: r.nome, id: r.id, partido: r.partido, portal: r.empenhado, pix: 0, pago: r.pago, n: r.n }));
  pix.forEach((x) => {
    const dep = deputados.find((d) => mesmoAutor(d.nome, x.parlamentar));
    const k = normalizar(dep?.nome ?? x.parlamentar);
    const atual = combinado.get(k) ?? { nome: dep?.nome ?? x.parlamentar, id: dep?.id ?? null, partido: dep?.partido ?? "", portal: 0, pix: 0, pago: 0, n: 0 };
    atual.pix += x.valor; atual.n += 1;
    combinado.set(k, atual);
  });
  const quemMandou = [...combinado.values()].map((x) => ({ ...x, total: x.portal + x.pix })).sort((a, b) => b.total - a.total);

  return {
    anos, completo: faltando === 0, progresso: { feitos: pares.length - faltando, total: pares.length },
    pix: {
      totais: somarPix(pix), por_parlamentar: agruparPix(pix, (x) => [x.parlamentar]), por_ano: agruparPix(pix, (x) => [String(x.ano)]).sort((a, b) => b.nome.localeCompare(a.nome)),
      por_area: agruparPix(pix, (x) => x.areas.length ? x.areas : ["Não informado"]), lista: pix.slice(0, 200), erro: (pixC as any).erro, atualizando: pixC.atualizando,
      fonte: "Transferegov (transferências especiais)", link: "https://www.gov.br/transferegov",
    },
    quem_mandou: quemMandou.slice(0, 40),
    totais: somar(daqui), por_ano: agrupar(daqui, (e) => String(e.ano)).sort((a, b) => b.nome.localeCompare(a.nome)),
    por_autor: ranking, por_funcao: agrupar(daqui, (e) => e.funcao), por_tipo: agrupar(daqui, (e) => e.tipo),
    lista: daqui.sort((a, b) => b.empenhado - a.empenhado).slice(0, 150).map(resumoEmenda),
    para_o_estado: somar(todas.filter((e) => doEstado(e, m))),
    cruzamento,
    fonte: "Portal da Transparência (CGU)", link: "https://portaldatransparencia.gov.br/emendas",
    obs: "Portal da Transparência: emendas dos deputados federais do estado com o município como local do gasto (a maioria aparece como \"Múltiplo\" ou para o estado, sem o destino final). Transferegov: emendas Pix com a prefeitura como beneficiária (deputados e senadores).",
  };
}

/** Emendas de um deputado (para a ficha): por ano, local, área e as que vão para o município. */
async function emendasDoDeputado(admin: SupabaseClient, nome: string, m: Municipio | null) {
  const anos = anosEmendas();
  const porAno = await Promise.all(anos.map((ano) => emendasDoAutor(admin, nome, ano)));
  const todas = porAno.flatMap((r) => (r.dados ?? []) as Emenda[]);
  const daqui = m ? todas.filter((e) => doMunicipio(e, m)) : [];
  const pixC = await comCache(admin, `pix-parl:${normalizar(nome).replace(/[^a-z0-9]+/g, "-")}`, 24 * HORA, () => pixDoParlamentar(nome));
  const pix = (pixC.dados ?? []) as Pix[];
  const pixDaqui = m ? pix.filter((x) => ehDoMunicipio(x.beneficiario, m)) : [];
  return {
    pix: { totais: somarPix(pix), para_o_municipio: m ? somarPix(pixDaqui) : null, por_destino: agruparPix(pix, (x) => [`${x.beneficiario.replace(/^MUNICIPIO DE /i, "")}/${x.uf}`]).slice(0, 12), por_ano: agruparPix(pix, (x) => [String(x.ano)]).sort((a, b) => b.nome.localeCompare(a.nome)), lista: pix.slice(0, 80).map((x) => ({ ...x, do_municipio: m ? ehDoMunicipio(x.beneficiario, m) : false })) },
    anos, totais: somar(todas), por_ano: agrupar(todas, (e) => String(e.ano)).sort((a, b) => b.nome.localeCompare(a.nome)),
    para_o_municipio: m ? { municipio: `${m.nome}/${m.uf}`, ...somar(daqui) } : null,
    por_local: agrupar(todas, (e) => e.local).slice(0, 12), por_funcao: agrupar(todas, (e) => e.funcao).slice(0, 10), por_tipo: agrupar(todas, (e) => e.tipo),
    lista: todas.sort((a, b) => b.empenhado - a.empenhado).slice(0, 80).map((e) => ({ ...resumoEmenda(e), do_municipio: m ? doMunicipio(e, m) : false })),
    erro: porAno.some((r: any) => r.erro) ? "Parte dos dados não veio do Portal agora" : undefined,
    fonte: "Portal da Transparência (CGU)", link: `https://portaldatransparencia.gov.br/emendas/consulta?autor=${encodeURIComponent(nome)}`,
  };
}

// ── Transferegov: emendas Pix (transferências especiais) ─────────────
// O Portal marca a maior parte das emendas individuais como "MÚLTIPLO" ou
// "(UF)"; o destino de verdade das emendas Pix está no plano de ação do
// Transferegov, com o município beneficiário e o parlamentar (inclui senadores).

const TRANSFEREGOV = "https://api.transferegov.gestao.gov.br/transferenciasespeciais";
const semAcentoMaiusc = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
export interface Pix { ano: number; parlamentar: string; numero: string; situacao: string; valor: number; custeio: number; investimento: number; areas: string[]; plano: string; beneficiario: string; uf: string; impedimento: string | null }
const pixDoTransferegov = (x: any): Pix => {
  const custeio = Number(x.valor_custeio_plano_acao) || 0, investimento = Number(x.valor_investimento_plano_acao) || 0;
  return {
    ano: Number(x.ano_emenda_parlamentar_plano_acao || x.ano_plano_acao) || 0, parlamentar: String(x.nome_parlamentar_emenda_plano_acao || ""),
    numero: String(x.numero_emenda_parlamentar_plano_acao || ""), situacao: String(x.situacao_plano_acao || ""),
    valor: custeio + investimento, custeio, investimento,
    // "10-Saúde / 302-Assistência…, 15-Urbanismo / 451-…" → ["Saúde", "Urbanismo"]
    areas: [...new Set(String(x.codigo_descricao_areas_politicas_publicas_plano_acao || "").split(",").map((t) => t.split("/")[0].replace(/^\s*\d+\s*-\s*/, "").trim()).filter(Boolean))],
    plano: String(x.codigo_plano_acao || ""), beneficiario: String(x.nome_beneficiario_plano_acao || ""), uf: String(x.uf_beneficiario_plano_acao || ""),
    impedimento: x.motivo_impedimento_plano_acao || null,
  };
};
const ehDoMunicipio = (beneficiario: string, m: Municipio) => {
  const b = normalizar(beneficiario).replace(/[:']/g, " ").replace(/\s+/g, " ").trim();
  const n = normalizar(m.nome).replace(/[:']/g, " ").replace(/\s+/g, " ").trim();
  return b === n || b === `municipio de ${n}` || b === `prefeitura municipal de ${n}` || b === `municipio da ${n}` || b === `municipio do ${n}`;
};

async function pixDoMunicipio(m: Municipio) {
  const nome = semAcentoMaiusc(m.nome).replace(/'/g, ":");
  const url = `${TRANSFEREGOV}/plano_acao_especial?uf_beneficiario_plano_acao=eq.${m.uf}&nome_beneficiario_plano_acao=ilike.*${encodeURIComponent(nome)}*&order=ano_plano_acao.desc&limit=3000`;
  const d = await obter(url, 40_000);
  return ((Array.isArray(d) ? d : []) as any[]).map(pixDoTransferegov).filter((x) => ehDoMunicipio(x.beneficiario, m));
}
async function pixDoParlamentar(nome: string) {
  const url = `${TRANSFEREGOV}/plano_acao_especial?nome_parlamentar_emenda_plano_acao=ilike.*${encodeURIComponent(nome)}*&order=ano_plano_acao.desc&limit=3000`;
  const d = await obter(url, 40_000);
  return ((Array.isArray(d) ? d : []) as any[]).map(pixDoTransferegov).filter((x) => mesmoAutor(nome, x.parlamentar));
}
function somarPix(xs: Pix[]) { return xs.reduce((t, x) => ({ valor: t.valor + x.valor, n: t.n + 1 }), { valor: 0, n: 0 }); }
function agruparPix(xs: Pix[], chave: (x: Pix) => string[]) {
  const g = new Map<string, Pix[]>();
  xs.forEach((x) => chave(x).forEach((k) => g.set(k || "Não informado", [...(g.get(k || "Não informado") ?? []), x])));
  return [...g.entries()].map(([nome, l]) => ({ nome, ...somarPix(l) })).sort((a, b) => b.valor - a.valor);
}

// ── Transferegov: teste de acesso ─────────────────────
// Desta sessão de desenvolvimento o firewall (Cloudflare) do Transferegov
// bloqueou. Aqui a função faz UMA consulta comum (sem disfarce) a cada 6 h e
// guarda o resultado em dados_publicos_cache ("teste:transferegov"), para
// sabermos se dá para usar a partir do Supabase.
async function testarTransferegov(admin: SupabaseClient) {
  const c = await lerCache(admin, "teste:transferegov");
  if (!venceu(c, 6 * HORA)) return;
  let resultado: Record<string, unknown>;
  try {
    const r = await fetch("https://api.transferegov.gestao.gov.br/transferenciasespeciais/plano_acao_especial?limit=1", { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
    const corpo = await r.text();
    let linha: unknown = null;
    try { linha = JSON.parse(corpo)?.[0] ?? null; } catch { /* não é JSON */ }
    resultado = { status: r.status, bloqueado: /cloudflare|attention required|you have been blocked/i.test(corpo), tipo: r.headers.get("content-type"), amostra: corpo.slice(0, 400), linha };
  } catch (e: any) { resultado = { erro: e?.message || "falhou" }; }
  console.log("teste transferegov:", JSON.stringify(resultado).slice(0, 300));
  await gravarCache(admin, "teste:transferegov", resultado);
}

// ── Parlamentares: senadores, proposições completas e favorecidos das emendas ──

const SENADO = "https://legis.senado.leg.br/dadosabertos";
/** Senadores em exercício de uma UF (mesmo formato dos deputados, com casa = "senado"). */
async function senadoresDaUf(uf: string) {
  const d = await obter(`${SENADO}/senador/lista/atual.json`);
  const ps = (d as any)?.ListaParlamentarEmExercicio?.Parlamentares?.Parlamentar ?? [];
  return (ps as any[]).map((p) => p.IdentificacaoParlamentar).filter((p) => p?.UfParlamentar === uf).map((p) => ({
    id: Number(p.CodigoParlamentar), casa: "senado", nome: p.NomeParlamentar, nome_civil: p.NomeCompletoParlamentar, partido: p.SiglaPartidoParlamentar, uf: p.UfParlamentar,
    foto: String(p.UrlFotoParlamentar || "").replace(/^http:/, "https:"), email: p.EmailParlamentar || null,
    telefone: p.Telefones?.Telefone?.[0]?.NumeroTelefone ? `(61) ${String(p.Telefones.Telefone[0].NumeroTelefone).replace(/^(\d{4})(\d{4})$/, "$1-$2")}` : null,
    link: String(p.UrlPaginaParlamentar || `https://www25.senado.leg.br/web/senadores/senador/-/perfil/${p.CodigoParlamentar}`).replace(/^http:/, "https:"),
  }));
}

/** Todas as matérias de um senador (autor ou coautor), guardadas 24 h. */
async function materiasDoSenador(id: number) {
  const d = await obter(`${SENADO}/processo?codigoParlamentarAutor=${id}`, 40_000);
  return ((Array.isArray(d) ? d : []) as any[]).map((x) => {
    const [sigla, numAno] = String(x.identificacao || "").split(" ");
    const [numero, ano] = String(numAno || "").split("/");
    return {
      id: x.codigoMateria || x.id, tipo: sigla || x.tipoDocumento, numero: Number(numero) || 0, ano: Number(ano) || Number(String(x.dataApresentacao).slice(0, 4)) || 0,
      ementa: String(x.ementa || "").trim().slice(0, 400), situacao: x.situacaoAtual || null, tramitando: x.tramitando === "Sim", data: x.dataApresentacao,
      autoria: String(x.autoria || "").slice(0, 160), link: `https://www25.senado.leg.br/web/atividade/materias/-/materia/${x.codigoMateria || x.id}`,
    };
  }).sort((a, b) => String(b.data).localeCompare(String(a.data)));
}

/** Proposições de um parlamentar, com filtros e páginas (Câmara direto; Senado pelo cache). */
async function proposicoesDoParlamentar(admin: SupabaseClient, casa: string, id: number, f: { tipo?: string; ano?: number; texto?: string; pagina?: number }) {
  const pagina = Math.max(1, Number(f.pagina) || 1), porPagina = 30;
  if (casa === "senado") {
    const r = await comCache(admin, `senado-mat:${id}`, 24 * HORA, () => materiasDoSenador(id));
    const todas = (r.dados ?? []) as any[];
    const t = normalizar(f.texto || "");
    const filtradas = todas.filter((x) => (!f.tipo || x.tipo === f.tipo) && (!f.ano || x.ano === f.ano) && (!t || normalizar(`${x.ementa} ${x.tipo} ${x.numero}`).includes(t)));
    const tipos = [...new Set(todas.map((x) => x.tipo))].map((tp) => ({ tipo: tp, n: todas.filter((x) => x.tipo === tp).length })).sort((a, b) => b.n - a.n);
    const anos = [...new Set(todas.map((x) => x.ano).filter(Boolean))].sort((a, b) => b - a);
    return { itens: filtradas.slice((pagina - 1) * porPagina, pagina * porPagina), total: filtradas.length, pagina, paginas: Math.max(1, Math.ceil(filtradas.length / porPagina)), tipos, anos, total_geral: todas.length };
  }
  const q = new URLSearchParams({ idDeputadoAutor: String(id), ordem: "DESC", ordenarPor: "id", itens: String(porPagina), pagina: String(pagina) });
  if (f.tipo) q.set("siglaTipo", f.tipo);
  if (f.ano) q.set("ano", String(f.ano));
  if (f.texto) q.set("keywords", f.texto);
  const r = await fetch(`${CAMARA}/proposicoes?${q}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(25_000) });
  if (!r.ok) throw new Erro(502, "A Câmara não respondeu agora.");
  const d = await r.json();
  const total = Number(r.headers.get("x-total-count")) || ((d.links ?? []).find((l: any) => l.rel === "last") ? Number(new URL((d.links as any[]).find((l) => l.rel === "last").href).searchParams.get("pagina")) * porPagina : (d.dados ?? []).length);
  // Tipos e anos para os filtros (uma vez por deputado, guardado)
  const resumo = await comCache(admin, `camara-tipos:${id}`, 7 * 24 * HORA, async () => {
    const todos: any[] = [];
    for (let pg = 1; pg <= 8; pg++) {
      const x = await obter(`${CAMARA}/proposicoes?idDeputadoAutor=${id}&itens=100&pagina=${pg}&ordem=DESC&ordenarPor=id`).catch(() => null);
      const l = (x as any)?.dados ?? [];
      todos.push(...l.map((p: any) => ({ tipo: p.siglaTipo, ano: p.ano })));
      if (l.length < 100) break;
    }
    const tipos = [...new Set(todos.map((x) => x.tipo))].map((tp) => ({ tipo: tp, n: todos.filter((x) => x.tipo === tp).length })).sort((a, b) => b.n - a.n);
    return { tipos, anos: [...new Set(todos.map((x) => x.ano).filter(Boolean))].sort((a, b) => b - a), total: todos.length };
  });
  return {
    itens: (d.dados ?? []).map((x: any) => ({ ...proposicao(x), data: null, situacao: null })), total, pagina, paginas: Math.max(1, Math.ceil(total / porPagina)),
    tipos: (resumo.dados as any)?.tipos ?? [], anos: (resumo.dados as any)?.anos ?? [], total_geral: (resumo.dados as any)?.total ?? total,
  };
}

/** Quem recebeu o dinheiro de uma emenda: documentos de empenho → favorecido (nome, UF). */
async function favorecidosDaEmenda(codigo: string) {
  const docs = await portal(`/emendas/documentos/${encodeURIComponent(codigo)}?pagina=1`);
  const empenhos = ((Array.isArray(docs) ? docs : []) as any[]).filter((d) => /empenho/i.test(String(d.fase))).slice(0, 6);
  const dets = await emLotes(empenhos, 2, (d) => portal(`/despesas/documentos/${encodeURIComponent(d.codigoDocumento)}`).catch(() => null));
  const porNome = new Map<string, { nome: string; uf: string | null; codigo: string | null; valor: number }>();
  dets.filter(Boolean).forEach((x: any) => {
    const nome = String(x.nomeFavorecido || x.favorecido || "").trim();
    if (!nome) return;
    const atual = porNome.get(nome) ?? { nome, uf: x.ufFavorecido || null, codigo: x.codigoFavorecido || null, valor: 0 };
    atual.valor += reais(x.valor);
    porNome.set(nome, atual);
  });
  return [...porNome.values()].sort((a, b) => b.valor - a.valor);
}

/** Favorecidos de todas as emendas de um autor, em lotes (o Portal limita consultas). */
async function favorecidosDoAutor(admin: SupabaseClient, codigos: string[]) {
  const chaves = codigos.map((c) => `fav:${c}`);
  const lidos = new Map<string, any>();
  for (let i = 0; i < chaves.length; i += 100) {
    const { data } = await admin.from("dados_publicos_cache").select("chave, dados").in("chave", chaves.slice(i, i + 100));
    (data ?? []).forEach((r: any) => lidos.set(r.chave.slice(4), r.dados));
  }
  const faltam = codigos.filter((c) => !lidos.has(c));
  if (faltam.length && typeof EdgeRuntime !== "undefined") {
    EdgeRuntime.waitUntil((async () => {
      const trava = `trava:fav:${faltam[0]}`;
      const t = await lerCache(admin, trava);
      if (t && Date.now() - new Date(t.atualizado_em).getTime() < 90_000) return;
      await gravarCache(admin, trava, {});
      try {
        await emLotes(faltam.slice(0, 15), 2, async (c) => {
          try { await gravarCache(admin, `fav:${c}`, await favorecidosDaEmenda(c)); } catch (e: any) { console.error("favorecidos", c, e?.message); }
        });
      } finally { await admin.from("dados_publicos_cache").delete().eq("chave", trava); }
    })());
  }
  return { favorecidos: Object.fromEntries(lidos), progresso: { feitos: lidos.size, total: codigos.length } };
}

/** Todas as emendas de um parlamentar (4 anos), Pix e favorecidos já encontrados. */
async function emendasCompletas(admin: SupabaseClient, nome: string, m: Municipio | null) {
  const a = new Date().getFullYear();
  const anos = [a, a - 1, a - 2, a - 3];
  // Anos atuais na hora; os mais antigos em segundo plano (a tela pergunta de novo)
  const porAno = await Promise.all(anos.map((ano, i) => emendasDoAutor(admin, nome, ano, i >= 2)));
  const todas = porAno.flatMap((r) => (r.dados ?? []) as Emenda[]).sort((x, y) => y.ano - x.ano || y.empenhado - x.empenhado);
  const fav = await favorecidosDoAutor(admin, todas.map((e) => e.codigo).filter(Boolean));
  const pixC = await comCache(admin, `pix-parl:${normalizar(nome).replace(/[^a-z0-9]+/g, "-")}`, 24 * HORA, () => pixDoParlamentar(nome));
  const pix = ((pixC.dados ?? []) as Pix[]).map((x) => ({ ...x, do_municipio: m ? ehDoMunicipio(x.beneficiario, m) : false }));
  return {
    anos, emendas: todas.map((e) => ({ ...resumoEmenda(e), do_municipio: m ? doMunicipio(e, m) : false, favorecidos: fav.favorecidos[e.codigo] ?? null })),
    favorecidos_progresso: fav.progresso, pix, municipio: m ? `${m.nome}/${m.uf}` : null,
    atualizando: porAno.some((r) => r.atualizando) || fav.progresso.feitos < fav.progresso.total,
    fonte: "Portal da Transparência (CGU) e Transferegov",
  };
}

// ── Quem pergunta ────────────────────────────────────────────────

async function quem(req: Request) {
  const auth = req.headers.get("Authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) throw new Erro(401, "Não autenticado");
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: u, error } = await admin.auth.getUser(token);
  if (error || !u?.user) throw new Erro(401, "Sessão inválida — faça login novamente");
  const { data: p } = await admin.from("profiles").select("tenant_id, role_no_tenant, ativo").eq("id", u.user.id).maybeSingle();
  if (!p?.tenant_id) throw new Erro(403, "Usuário sem gabinete");
  if (p.ativo === false) throw new Erro(403, "Acesso desativado");
  return { admin, uid: u.user.id, tenantId: p.tenant_id as string, papel: (p.role_no_tenant || "") as string };
}

async function municipioDoGabinete(admin: SupabaseClient, tenantId: string, lista: Municipio[]) {
  const { data } = await admin.from("configuracoes").select("valor").eq("tenant_id", tenantId).eq("chave", "gabinete.municipio_ibge").maybeSingle();
  const id = Number((data as any)?.valor || 0);
  const m = id ? lista.find((x) => x.id === id) : null;
  if (m) return { municipio: m, sugestoes: [] as Municipio[] };
  // Sem município definido: sugere pelas cidades mais comuns nas demandas
  const { data: ds } = await admin.from("demandas").select("cidade, estado").eq("tenant_id", tenantId).not("cidade", "is", null).limit(1000);
  const cont = new Map<string, number>();
  (ds ?? []).forEach((d: any) => { const c = normalizar(d.cidade); if (c) { const k = `${c}|${normalizar(d.estado || "")}`; cont.set(k, (cont.get(k) || 0) + 1); } });
  const nomes = [...cont.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k.split("|"));
  const sugestoes = [...new Map(nomes.flatMap(([n, uf]) => lista.filter((x) => normalizar(x.nome) === n && (!uf || uf.length !== 2 || normalizar(x.uf) === uf))).map((m) => [m.id, m])).values()].slice(0, 5);
  return { municipio: null, sugestoes };
}

// ── Servidor ─────────────────────────────────────────────────────

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    const c = await quem(req);
    const lista = await listaMunicipios(c.admin);

    if (body.acao === "municipios") {
      const b = normalizar(String(body.busca || ""));
      if (b.length < 2) return json({ municipios: [] });
      const [nome, uf] = b.split(/\s*[-/,]\s*/);
      const achados = lista.filter((m) => normalizar(m.nome).includes(nome) && (!uf || normalizar(m.uf) === uf))
        .sort((x, y) => Number(!normalizar(x.nome).startsWith(nome)) - Number(!normalizar(y.nome).startsWith(nome)) || x.nome.localeCompare(y.nome))
        .slice(0, 15);
      return json({ municipios: achados });
    }

    if (body.acao === "municipio_gabinete") return json(await municipioDoGabinete(c.admin, c.tenantId, lista));

    if (body.acao === "definir_municipio") {
      if (c.papel === "representante") throw new Erro(403, "Só a equipe do gabinete define o município.");
      const m = lista.find((x) => x.id === Number(body.ibge));
      if (!m) throw new Erro(400, "Município não encontrado.");
      const { error } = await c.admin.from("configuracoes").upsert(
        { tenant_id: c.tenantId, chave: "gabinete.municipio_ibge", valor: String(m.id), descricao: `Município do gabinete: ${m.nome}/${m.uf}` },
        { onConflict: "tenant_id,chave" },
      );
      if (error) throw new Erro(500, error.message);
      return json({ municipio: m });
    }

    if (body.acao === "painel") {
      let m: Municipio | null | undefined = body.ibge ? lista.find((x) => x.id === Number(body.ibge)) : null;
      if (!m) m = (await municipioDoGabinete(c.admin, c.tenantId, lista)).municipio;
      if (!m) return json({ municipio: null });
      const id = m.id;
      const [ibge, deputados, obras, licitacoes, camara_municipio] = await Promise.all([
        comCache(c.admin, `ibge:${id}`, VALIDADE.ibge, () => dadosIbge(id)),
        comCache(c.admin, `camara:${m.uf}`, VALIDADE.deputados, () => deputadosDaUf(m!.uf)),
        comCache(c.admin, `obras2:${id}`, VALIDADE.obras, () => obrasDoMunicipio(id), true),
        comCache(c.admin, `pncp:${id}`, VALIDADE.licitacoes, () => licitacoesDoMunicipio(id), true),
        comCache(c.admin, `camara-mun:${id}`, VALIDADE.deputados, () => proposicoesDoMunicipio(m!.nome), true),
      ]);
      // Naturalidade e contato dos deputados (70 chamadas): em segundo plano, guardado por uma semana
      const ids = ((deputados.dados as any)?.lista ?? []).map((x: any) => x.id as number);
      const det = ids.length ? await comCache(c.admin, `camara-det:${m.uf}`, 7 * 24 * HORA, () => detalhesDeputados(ids), true) : null;
      if (det?.dados && deputados.dados) {
        const d = det.dados as Record<string, any>;
        (deputados.dados as any).lista = (deputados.dados as any).lista.map((x: any) => ({ ...x, ...(d[x.id] ?? {}) }));
        (deputados.dados as any).nascidos_aqui = (deputados.dados as any).lista.filter((x: any) => x.nascimento && normalizar(x.nascimento) === normalizar(`${m!.nome}/${m!.uf}`)).length;
      }
      // Emendas dos deputados do estado que têm o município como local do gasto (+ cruzamento com as demandas)
      let emendas: any = null;
      if (temChavePortal() && deputados.dados) {
        try {
          const deps = ((deputados.dados as any).lista ?? []).map((x: any) => ({ id: x.id, nome: x.nome, partido: x.partido }));
          const doGab = (await municipioDoGabinete(c.admin, c.tenantId, lista)).municipio?.id === m.id;
          const dados = await emendasDoMunicipio(c.admin, m, deps, doGab ? c.tenantId : null);
          emendas = { dados, atualizado_em: new Date().toISOString(), atualizando: !dados.completo || dados.pix.atualizando };
          // Cada deputado ganha o quanto mandou para a cidade
          const porId = new Map(dados.quem_mandou.filter((a: any) => a.id).map((a: any) => [a.id, a]));
          (deputados.dados as any).lista = (deputados.dados as any).lista.map((x: any) => { const q: any = porId.get(x.id); return { ...x, emendas_cidade: q ? { empenhado: q.total, pago: q.pago, n: q.n, pix: q.pix, portal: q.portal } : null }; });
        } catch (e: any) { console.error("emendas painel:", e?.message); emendas = { dados: null, atualizado_em: null, atualizando: false, erro: "Portal indisponível agora" }; }
      }
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(testarTransferegov(c.admin).catch(() => {}));
      const secoes: Record<string, any> = { ibge, deputados, obras, licitacoes, camara_municipio, ...(emendas ? { emendas } : {}) };
      if (det?.atualizando) (deputados as any).atualizando = true;
      if (ibge.dados) (ibge.dados as any).link = `https://cidades.ibge.gov.br/brasil/${m.uf.toLowerCase()}/${normalizar(m.nome).replace(/[^a-z0-9]+/g, "-")}/panorama`;
      return json({
        municipio: m,
        ...Object.fromEntries(Object.entries(secoes).map(([k, v]) => [k, v.dados ? { ...(v.dados as object), atualizado_em: v.atualizado_em, erro: (v as any).erro } : null])),
        atualizando: Object.entries(secoes).filter(([, v]) => v.atualizando).map(([k]) => k),
      });
    }

    if (body.acao === "obra") {
      const id = String(body.id || "").slice(0, 40);
      if (!/^[\d.\-]+$/.test(id)) throw new Erro(400, "Obra inválida.");
      const r = await comCache(c.admin, `obra:${id}`, VALIDADE.obras, () => fichaObra(id));
      if (!r.dados) throw new Erro(502, "O Obrasgov não respondeu agora. Tente de novo.");
      return json({ ...(r.dados as object), atualizado_em: r.atualizado_em });
    }

    if (body.acao === "deputado") {
      const id = Number(body.id);
      if (!id) throw new Erro(400, "Deputado inválido.");
      const municipio = typeof body.municipio === "string" ? body.municipio.slice(0, 80) : "";
      const r = await comCache(c.admin, `deputado:${id}:${normalizar(municipio)}`, VALIDADE.deputados, () => fichaDeputado(id, municipio));
      if (!r.dados) throw new Erro(502, "A Câmara não respondeu agora. Tente de novo.");
      // Emendas do deputado (Portal da Transparência), com o que foi para o município em destaque
      let emendas: unknown = null;
      if (temChavePortal() && body.emendas === true) {
        const ibge = Number(body.ibge || 0);
        const m = ibge ? lista.find((x) => x.id === ibge) ?? null : (await municipioDoGabinete(c.admin, c.tenantId, lista)).municipio;
        try { emendas = await emendasDoDeputado(c.admin, (r.dados as any).nome, m); }
        catch (e: any) { console.error("emendas deputado:", e?.message); emendas = { erro: "O Portal da Transparência não respondeu agora." }; }
      }
      return json({ ...(r.dados as object), emendas, atualizado_em: r.atualizado_em });
    }

    if (body.acao === "parlamentares") {
      const ibge = Number(body.ibge || 0);
      const m = ibge ? lista.find((x) => x.id === ibge) : (await municipioDoGabinete(c.admin, c.tenantId, lista)).municipio;
      if (!m) return json({ municipio: null, senadores: [] });
      const r = await comCache(c.admin, `senado:${m.uf}`, 24 * HORA, () => senadoresDaUf(m.uf));
      return json({ municipio: m, senadores: r.dados ?? [], erro: (r as any).erro });
    }

    if (body.acao === "senador") {
      const id = Number(body.id);
      const ufs = await comCache(c.admin, "senado:todos", 24 * HORA, async () => {
        const d = await obter(`${SENADO}/senador/lista/atual.json`);
        return ((d as any)?.ListaParlamentarEmExercicio?.Parlamentares?.Parlamentar ?? []).map((p: any) => p.IdentificacaoParlamentar?.UfParlamentar).filter(Boolean);
      });
      for (const uf of [...new Set((ufs.dados ?? []) as string[])]) {
        const r = await comCache(c.admin, `senado:${uf}`, 24 * HORA, () => senadoresDaUf(uf));
        const s = ((r.dados ?? []) as any[]).find((x) => x.id === id);
        if (s) return json(s);
      }
      throw new Erro(404, "Senador não encontrado (só os em exercício).");
    }

    if (body.acao === "proposicoes_parlamentar") {
      const casa = body.casa === "senado" ? "senado" : "camara";
      const id = Number(body.id);
      if (!id) throw new Erro(400, "Parlamentar inválido.");
      return json(await proposicoesDoParlamentar(c.admin, casa, id, { tipo: body.tipo ? String(body.tipo).slice(0, 10) : undefined, ano: Number(body.ano) || undefined, texto: body.texto ? String(body.texto).slice(0, 80) : undefined, pagina: Number(body.pagina) || 1 }));
    }

    if (body.acao === "emendas_parlamentar") {
      if (!temChavePortal()) throw new Erro(503, "A chave do Portal da Transparência não está configurada.");
      const nome = String(body.nome || "").trim().slice(0, 80);
      if (nome.length < 3) throw new Erro(400, "Diga o nome do parlamentar.");
      const ibge = Number(body.ibge || 0);
      const m = ibge ? lista.find((x) => x.id === ibge) ?? null : (await municipioDoGabinete(c.admin, c.tenantId, lista)).municipio;
      return json(await emendasCompletas(c.admin, nome, m));
    }

    if (body.acao === "emendas_deputado") {
      if (!temChavePortal()) throw new Erro(503, "A chave do Portal da Transparência não está configurada.");
      const nome = String(body.nome || "").trim().slice(0, 80);
      if (nome.length < 3) throw new Erro(400, "Diga o nome do deputado.");
      const ibge = Number(body.ibge || 0);
      const m = ibge ? lista.find((x) => x.id === ibge) ?? null : (await municipioDoGabinete(c.admin, c.tenantId, lista)).municipio;
      return json(await emendasDoDeputado(c.admin, nome, m));
    }

    throw new Erro(400, "Ação inválida");
  } catch (e: any) {
    const status = e instanceof Erro ? e.status : 500;
    if (status >= 500) console.error("dados-publicos:", e?.message);
    return json({ success: false, error: e?.message || "Erro interno" }, status);
  }
});
