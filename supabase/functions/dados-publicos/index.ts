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
      const secoes = { ibge, deputados, obras, licitacoes, camara_municipio };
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
      return json({ ...(r.dados as object), atualizado_em: r.atualizado_em });
    }

    throw new Erro(400, "Ação inválida");
  } catch (e: any) {
    const status = e instanceof Erro ? e.status : 500;
    if (status >= 500) console.error("dados-publicos:", e?.message);
    return json({ success: false, error: e?.message || "Erro interno" }, status);
  }
});
