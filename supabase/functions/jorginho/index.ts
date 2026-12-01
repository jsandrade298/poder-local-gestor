// ============================================================
// jorginho — o mascote com IA do Jorgeus (27/11/2026)
//
// Corpo JSON { acao, ... }:
//   status                               a IA está disponível? quanto já usei hoje?
//   conversar  { mensagens, contexto }   conversa; o modelo usa ferramentas que
//                                        consultam o banco COM O LOGIN DE QUEM PERGUNTA
//                                        (as regras de acesso valem igual à tela)
//   piada      { momento? }              uma piadinha curta, para o Jotinha puxar assunto
//   preencher  { mensagens, formulario } uma rodada do preenchimento conversado de um
//                                        formulário aberto na tela (o que falar e o que preencher)
//
// Regras:
//  - Ações (criar tarefa, mudar responsável, prazo, comentário) só são PROPOSTAS;
//    a pessoa confirma na tela e o próprio app executa com o login dela.
//  - O mínimo de dados vai para a IA: nada de telefone, CPF, e-mail ou endereço.
//  - Provedores compatíveis com OpenAI: NVIDIA (chave NVIDIA_API_KEY) e Google
//    Gemini (modelos "gemini-…", chave GEMINI_API_KEY). Modelos em JORGINHO_MODELOS
//    e JORGINHO_MODELOS_VOZ (listas; o primeiro é o principal, os outros são reserva:
//    limite estourado, erro ou chave recusada passam para o próximo);
//    limite por pessoa/dia em JORGINHO_LIMITE_DIA (0 ou vazio = sem limite; só conta).
//  - O gabinete pode desligar a IA: configuracoes "jorginho.ia" = "desligado".
// ============================================================

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.57.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
class Erro extends Error { constructor(public status: number, msg: string, public codigo?: string) { super(msg); } }

const URL_IA = Deno.env.get("JORGINHO_URL") || "https://integrate.api.nvidia.com/v1/chat/completions";
const MODELOS = (Deno.env.get("JORGINHO_MODELOS") || "nvidia/nemotron-3-ultra-550b-a55b").split(",").map((s) => s.trim()).filter(Boolean);
// Na conversa por voz a resposta precisa ser rápida: dá para apontar um modelo mais leve
// (medido em 27/11/2026: Super 120B ~1,5 s com bom preenchimento; Ultra ~3 s fica de reserva)
const MODELOS_VOZ = (Deno.env.get("JORGINHO_MODELOS_VOZ") || "nvidia/nemotron-3.5-super-vl-120b-a12b,nvidia/nemotron-3-ultra-550b-a55b").split(",").map((s) => s.trim()).filter(Boolean);
const LIMITE_DIA = Number(Deno.env.get("JORGINHO_LIMITE_DIA") || 0); // 0 = sem limite
const FUSO = "America/Sao_Paulo";
const MAX_RODADAS = 6;
// Modelos de raciocínio (ex.: Nemotron 3) pensam antes de responder: lento e gasta a resposta.
// Desligado por padrão; JORGINHO_RACIOCINIO=ligado mantém.
const SEM_RACIOCINIO = (Deno.env.get("JORGINHO_RACIOCINIO") || "").toLowerCase() !== "ligado";

const hojeISO = () => new Intl.DateTimeFormat("en-CA", { timeZone: FUSO }).format(new Date());
const somarDias = (iso: string, n: number) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const normalizar = (t: string) => (t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const parecido = (a: string, b: string) => { const x = normalizar(a), y = normalizar(b); return !!x && !!y && (x === y || x.includes(y) || y.includes(x)); };
const primeiroNome = (n?: string | null) => (n || "").trim().split(/\s+/)[0] || "";

// ── Quem pergunta e o que existe no gabinete ─────────────────────

interface Contexto {
  sb: SupabaseClient; admin: SupabaseClient; token: string;
  uid: string; nome: string; tenantId: string; papel: string; gabinete: string;
  status: { slug: string; nome: string; final: boolean }[];
  areas: { id: string; nome: string }[];
  pessoas: { id: string; nome: string }[];
  hoje: string;
}

async function montarContexto(req: Request): Promise<Contexto> {
  const auth = req.headers.get("Authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) throw new Erro(401, "Não autenticado");
  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: u, error } = await admin.auth.getUser(token);
  if (error || !u?.user) throw new Erro(401, "Sessão inválida — faça login novamente");
  // Cliente com o login da pessoa: tudo que o Jotinha consulta passa pelas regras de acesso dela
  const sb = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: perfil } = await admin.from("profiles").select("nome, tenant_id, role_no_tenant, ativo").eq("id", u.user.id).maybeSingle();
  if (!perfil?.tenant_id) throw new Erro(403, "Usuário sem gabinete");
  if (perfil.ativo === false) throw new Erro(403, "Acesso desativado");
  const [st, ar, pe, cfg, tn] = await Promise.all([
    sb.from("demanda_status").select("slug, nome, is_final, ordem").order("ordem"),
    sb.from("areas").select("id, nome").order("nome"),
    sb.from("profiles").select("id, nome, ativo").order("nome"),
    admin.from("configuracoes").select("chave, valor").eq("tenant_id", perfil.tenant_id).in("chave", ["gabinete.nome", "jorginho.ia"]),
    admin.from("tenants").select("nome").eq("id", perfil.tenant_id).maybeSingle(),
  ]);
  const conf = new Map((cfg.data ?? []).map((c: any) => [c.chave, c.valor]));
  if (conf.get("jorginho.ia") === "desligado") throw new Erro(403, "A IA do Jotinha está desligada neste gabinete.", "desligado");
  return {
    sb, admin, token, uid: u.user.id, nome: perfil.nome || "você", tenantId: perfil.tenant_id, papel: perfil.role_no_tenant || "",
    gabinete: (conf.get("gabinete.nome") as string) || tn.data?.nome || "Gabinete",
    status: (st.data ?? []).map((s: any) => ({ slug: s.slug, nome: s.nome, final: !!s.is_final })),
    areas: (ar.data ?? []) as any,
    pessoas: (pe.data ?? []).filter((p: any) => p.ativo !== false).map((p: any) => ({ id: p.id, nome: p.nome })),
    hoje: hojeISO(),
  };
}

// ── Filtros de demandas (usados por várias ferramentas) ──

interface Filtros {
  situacao?: "abertas" | "concluidas" | "atrasadas" | "sem_responsavel" | "todas";
  status?: string[]; areas?: string[]; bairro?: string; responsavel?: string;
  de?: string; ate?: string; vence_ate?: string; texto?: string; prioridade?: string;
}

function resolverPessoa(c: Contexto, nome?: string) {
  if (!nome) return null;
  const n = normalizar(nome);
  if (["eu", "mim", "me", "comigo", "minhas", "meus"].includes(n)) return { id: c.uid, nome: c.nome };
  return c.pessoas.find((p) => normalizar(p.nome) === n) || c.pessoas.find((p) => parecido(p.nome, nome)) || null;
}

function aplicarFiltros(q: any, c: Contexto, f: Filtros = {}) {
  const finais = c.status.filter((s) => s.final).map((s) => s.slug);
  const lista = (xs: string[]) => `(${xs.map((x) => `"${x.replace(/"/g, "")}"`).join(",")})`;
  const sit = f.situacao || "todas";
  if (sit === "abertas" && finais.length) q = q.not("status", "in", lista(finais));
  if (sit === "concluidas") q = q.in("status", finais.length ? finais : ["__nenhum__"]);
  if (sit === "atrasadas") { q = q.lt("data_prazo", c.hoje).not("data_prazo", "is", null); if (finais.length) q = q.not("status", "in", lista(finais)); }
  if (sit === "sem_responsavel") { q = q.is("responsavel_id", null); if (finais.length) q = q.not("status", "in", lista(finais)); }
  if (f.status?.length) {
    const slugs = c.status.filter((s) => f.status!.some((x) => parecido(s.nome, x) || parecido(s.slug, x))).map((s) => s.slug);
    q = q.in("status", slugs.length ? slugs : ["__nenhum__"]);
  }
  if (f.areas?.length) {
    const semArea = f.areas.some((a) => /^sem/.test(normalizar(a)));
    const ids = c.areas.filter((a) => f.areas!.some((x) => parecido(a.nome, x))).map((a) => a.id);
    if (semArea) q = q.is("area_id", null); else q = q.in("area_id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]);
  }
  if (f.bairro) q = q.ilike("bairro", `%${f.bairro.replace(/[%_,()]/g, " ").trim()}%`);
  if (f.responsavel) {
    if (/^(ninguem|sem)/.test(normalizar(f.responsavel))) q = q.is("responsavel_id", null);
    else { const p = resolverPessoa(c, f.responsavel); q = q.eq("responsavel_id", p?.id ?? "00000000-0000-0000-0000-000000000000"); }
  }
  if (f.prioridade) q = q.eq("prioridade", normalizar(f.prioridade).replace("média", "media"));
  if (f.de) q = q.gte("created_at", `${f.de}T00:00:00-03:00`);
  if (f.ate) q = q.lte("created_at", `${f.ate}T23:59:59-03:00`);
  if (f.vence_ate) q = q.lte("data_prazo", f.vence_ate).gte("data_prazo", c.hoje);
  if (f.texto) for (const p of normalizar(f.texto).replace(/[%_,()"\\]/g, " ").split(/\s+/).filter(Boolean)) q = q.ilike("busca", `%${p}%`);
  return q;
}

const nomeStatus = (c: Contexto, slug: string | null) => c.status.find((s) => s.slug === slug)?.nome || slug || "–";
const nomeArea = (c: Contexto, id: string | null) => (id ? c.areas.find((a) => a.id === id)?.nome || "–" : "Sem área");
const nomePessoa = (c: Contexto, id: string | null) => (id ? c.pessoas.find((p) => p.id === id)?.nome || "Pessoa" : "Sem responsável");
const linkDemanda = (protocolo: string) => `/demandas?protocolo=${encodeURIComponent(protocolo)}`;

async function buscarTodas(q: () => any, maximo = 5000) {
  const linhas: any[] = [];
  for (let de = 0; de < maximo; de += 1000) {
    const { data, error } = await q().range(de, de + 999);
    if (error) throw new Erro(400, error.message);
    linhas.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return linhas;
}

// ── Ferramentas ──────────────────────────────────────────────────

const PROP_FILTROS = {
  situacao: { type: "string", enum: ["abertas", "concluidas", "atrasadas", "sem_responsavel", "todas"], description: "abertas = não concluídas; atrasadas = em aberto com prazo vencido" },
  status: { type: "array", items: { type: "string" }, description: "Nomes de status do gabinete" },
  areas: { type: "array", items: { type: "string" }, description: "Nomes de áreas do gabinete (ou 'sem área')" },
  bairro: { type: "string" },
  responsavel: { type: "string", description: "Nome da pessoa da equipe, 'eu' para quem pergunta, ou 'ninguém'" },
  prioridade: { type: "string", enum: ["urgente", "alta", "media", "baixa"] },
  de: { type: "string", description: "Data de entrada inicial, AAAA-MM-DD" },
  ate: { type: "string", description: "Data de entrada final, AAAA-MM-DD" },
  vence_ate: { type: "string", description: "Em aberto com prazo de hoje até esta data, AAAA-MM-DD" },
  texto: { type: "string", description: "Palavras para buscar no título, protocolo, munícipe, descrição e endereço" },
};

const PRIORIDADE = { type: "string", enum: ["baixa", "media", "alta", "urgente"] };

const FERRAMENTAS = [
  // ── Consultas (respondem na hora) ──
  { type: "function", function: { name: "contar_demandas", description: "Conta demandas com filtros; pode agrupar por área, bairro, status, responsável, prioridade, origem ou mês de entrada. Use para rankings e comparações.", parameters: { type: "object", properties: { ...PROP_FILTROS, agrupar_por: { type: "string", enum: ["area", "bairro", "status", "responsavel", "prioridade", "origem", "mes"] } } } } },
  { type: "function", function: { name: "listar_demandas", description: "Lista até 10 demandas com filtros (protocolo, título, status, área, prazo, link).", parameters: { type: "object", properties: { ...PROP_FILTROS, ordem: { type: "string", enum: ["recentes", "antigas", "prazo"] }, limite: { type: "integer", minimum: 1, maximum: 10 } } } } },
  { type: "function", function: { name: "ver_demanda", description: "Detalhes de uma demanda pelo protocolo, com as últimas atividades da linha do tempo, tarefas e compromissos ligados.", parameters: { type: "object", properties: { protocolo: { type: "string" } }, required: ["protocolo"] } } },
  { type: "function", function: { name: "numeros_do_periodo", description: "Painel de um período: quantas entraram, quantas foram concluídas, tempo médio para concluir, as áreas e bairros que mais receberam, e como está a fila hoje (abertas, atrasadas, sem responsável). Para comparar, chame de novo com o período anterior.", parameters: { type: "object", properties: { de: { type: "string", description: "AAAA-MM-DD" }, ate: { type: "string", description: "AAAA-MM-DD" } }, required: ["de", "ate"] } } },
  { type: "function", function: { name: "minhas_tarefas", description: "Cartões dos quadros com quem pergunta (responsável ou colaborando), em aberto, com id, etapa, quadro e prazo.", parameters: { type: "object", properties: {} } } },
  { type: "function", function: { name: "tarefas_do_quadro", description: "Cartões de um quadro (projeto ou 'meu quadro') por etapa, com responsável e prazo; pode filtrar só os atrasados ou de uma pessoa.", parameters: { type: "object", properties: { quadro: { type: "string" }, atrasadas: { type: "boolean" }, responsavel: { type: "string" } }, required: ["quadro"] } } },
  { type: "function", function: { name: "agenda", description: "Compromissos da agenda (mandato e pessoal) a partir de uma data, com hora e se a pessoa pode editar.", parameters: { type: "object", properties: { a_partir_de: { type: "string", description: "AAAA-MM-DD; padrão hoje" }, dias: { type: "integer", minimum: 1, maximum: 14 }, busca: { type: "string", description: "Texto para procurar no título/local" } } } } },
  { type: "function", function: { name: "dados_municipio", description: "Dados públicos de um MUNICÍPIO (cidade): população e PIB (IBGE), licitações com proposta aberta (PNCP), obras com recursos públicos (Obrasgov) e deputados federais do estado (Câmara). Sem nome, usa o município do gabinete. Use para contexto de demandas, análises e para responder sobre a cidade.", parameters: { type: "object", properties: { municipio: { type: "string", description: "Nome do município, ex.: 'Campinas' ou 'Campinas - SP'; vazio = o do gabinete" }, foco: { type: "string", enum: ["resumo", "licitacoes", "obras", "deputados"] }, busca: { type: "string", description: "Palavra para filtrar licitações/obras (ex.: 'asfalto', 'escola')" } } } } },
  { type: "function", function: { name: "emendas_parlamentares", description: "Emendas parlamentares (Portal da Transparência): quanto cada deputado federal destinou para um município (empenhado e pago), por ano, área (função) e tipo; ou a ficha de emendas de UM deputado (para onde mandou, quanto, áreas). Cruza com as demandas abertas do gabinete por área. Sem município, usa o do gabinete.", parameters: { type: "object", properties: { deputado: { type: "string", description: "Nome do deputado federal (opcional)" }, municipio: { type: "string", description: "Município; vazio = o do gabinete" }, ano: { type: "integer" }, area: { type: "string", description: "Área/função para filtrar, ex.: 'saúde'" }, foco: { type: "string", enum: ["resumo", "ranking", "lista", "cruzamento"] } } } } },
  { type: "function", function: { name: "atuacao_parlamentar", description: "Atuação COMPLETA de um deputado federal ou senador: proposições (todas, com filtro por tipo/ano/texto) e emendas dos últimos 4 anos com QUEM RECEBEU (favorecido, ex.: 'UFABC', 'Santa Casa') e emendas Pix. Use para 'o que o deputado X apresentou sobre saúde', 'emendas do Kiko Celeguim para a UFABC'.", parameters: { type: "object", properties: { nome: { type: "string" }, casa: { type: "string", enum: ["camara", "senado"], description: "Vazio = procura nas duas" }, foco: { type: "string", enum: ["proposicoes", "emendas", "ambos"] }, texto: { type: "string", description: "Busca no texto das proposições ou no favorecido/local/área das emendas" }, tipo: { type: "string", description: "Sigla da proposição (PL, PEC, REQ, INC…)" }, ano: { type: "integer" } }, required: ["nome"] } } },
  { type: "function", function: { name: "buscar_municipe", description: "Procura munícipes pelo nome e diz quantas demandas cada um tem (sem dados de contato).", parameters: { type: "object", properties: { nome: { type: "string" } }, required: ["nome"] } } },
  { type: "function", function: { name: "ver_municipe", description: "Prontuário de um munícipe pelo nome: bairro, demandas dele e últimos registros do prontuário (sem dados de contato). Se houver homônimos, devolve a lista para a pessoa escolher.", parameters: { type: "object", properties: { nome: { type: "string" } }, required: ["nome"] } } },
  { type: "function", function: { name: "abrir_tela", description: "Abre na tela uma demanda, o prontuário de um munícipe, um quadro ou uma tela do sistema (não muda nada; abre na hora).", parameters: { type: "object", properties: { demanda: { type: "string", description: "Protocolo" }, municipe: { type: "string", description: "Nome do munícipe" }, quadro: { type: "string", description: "Nome do quadro ('meu quadro' = o pessoal)" }, caminho: { type: "string", enum: ["/inicio", "/demandas", "/municipes", "/quadros", "/agenda", "/mapa", "/analises", "/municipio"] } } } } },
  { type: "function", function: { name: "abrir_formulario_demanda", description: "Abre o formulário de NOVA DEMANDA na tela; você e a pessoa preenchem juntos, conversando (ela pode responder por voz). Use sempre que a pessoa quiser cadastrar/registrar/abrir uma demanda. Passe só o que ela já contou. 'titulo' é uma manchete curta (3 a 8 palavras), NUNCA o relato.", parameters: { type: "object", properties: { titulo: { type: "string", description: "Manchete curta, ex.: 'Poste apagado na Rua das Flores'" }, descricao: { type: "string", description: "O relato, se ela já contou" }, municipe: { type: "string", description: "Nome de quem pediu, se disse" }, bairro: { type: "string" }, logradouro: { type: "string" }, area: { type: "string" }, responsavel: { type: "string", description: "Quem da equipe cuida, se disse ('eu' = quem fala)" }, prioridade: PRIORIDADE } } } },
  { type: "function", function: { name: "preparar_whatsapp", description: "Prepara um RASCUNHO de mensagem de WhatsApp para o munícipe de uma demanda (a pessoa revisa, copia ou abre no WhatsApp; nada é enviado sozinho). Leia a demanda com ver_demanda antes, para escrever com o que aconteceu de fato.", parameters: { type: "object", properties: { protocolo: { type: "string" }, mensagem: { type: "string", description: "O texto, cordial e simples, começando pelo primeiro nome do munícipe; sem prometer o que não depende do gabinete; até ~700 caracteres" } }, required: ["protocolo", "mensagem"] } } },
  // ── Propostas (a pessoa confirma antes) ──
  { type: "function", function: { name: "propor_tarefa", description: "PROPÕE criar uma tarefa (cartão) num quadro — o Meu quadro por padrão ou um quadro de projeto pelo nome. Só proponha se a pessoa PEDIU ou ACEITOU a tarefa. Antes, pergunte o que faltar entre: quadro (se ela tem projetos), responsável e prazo. Título curto começando com verbo ('Cobrar resposta da Secretaria de Obras'); descrição com o que fazer e o resultado esperado; checklist com os passos quando houver; vincule a demanda quando a tarefa for sobre ela.", parameters: { type: "object", properties: { titulo: { type: "string" }, descricao: { type: "string" }, quadro: { type: "string", description: "Nome do quadro; vazio = Meu quadro" }, etapa: { type: "string", description: "Etapa/coluna inicial; vazio = a primeira" }, demanda: { type: "string", description: "Protocolo da demanda a vincular" }, responsavel: { type: "string", description: "Pessoa da equipe; 'eu' = quem pede" }, colaboradores: { type: "array", items: { type: "string" }, description: "Outras pessoas da equipe que ajudam" }, prazo: { type: "string", description: "AAAA-MM-DD" }, prioridade: PRIORIDADE, checklist: { type: "array", items: { type: "string" }, description: "Passos curtos (até 10)" } }, required: ["titulo"] } } },
  { type: "function", function: { name: "propor_atualizar_cartao", description: "PROPÕE mudar um cartão dos quadros: concluir (levar para a etapa final), mover para outra etapa, mudar prazo, responsável ou prioridade, ou incluir itens no checklist. Identifique o cartão pelo id (de minhas_tarefas/tarefas_do_quadro) ou por um trecho do título.", parameters: { type: "object", properties: { cartao_id: { type: "string" }, cartao: { type: "string", description: "Trecho do título, se não tiver o id" }, quadro: { type: "string" }, concluir: { type: "boolean" }, etapa: { type: "string", description: "Nome da etapa de destino" }, prazo: { type: "string", description: "AAAA-MM-DD" }, responsavel: { type: "string" }, prioridade: PRIORIDADE, checklist: { type: "array", items: { type: "string" } } } } } },
  { type: "function", function: { name: "propor_alterar_demanda", description: "PROPÕE mudar status, prioridade e/ou área de uma ou mais demandas. A pessoa confirma.", parameters: { type: "object", properties: { protocolos: { type: "array", items: { type: "string" } }, status: { type: "string", description: "Nome do status do gabinete" }, prioridade: PRIORIDADE, area: { type: "string", description: "Nome da área" } }, required: ["protocolos"] } } },
  { type: "function", function: { name: "propor_responsavel", description: "PROPÕE passar demandas para uma pessoa da equipe. A pessoa confirma na tela.", parameters: { type: "object", properties: { protocolos: { type: "array", items: { type: "string" } }, pessoa: { type: "string" } }, required: ["protocolos", "pessoa"] } } },
  { type: "function", function: { name: "propor_prazo", description: "PROPÕE definir o prazo de uma demanda. A pessoa confirma na tela.", parameters: { type: "object", properties: { protocolo: { type: "string" }, prazo: { type: "string", description: "AAAA-MM-DD" } }, required: ["protocolo", "prazo"] } } },
  { type: "function", function: { name: "propor_comentario", description: "PROPÕE registrar uma atividade na linha do tempo de uma demanda (comentário, visita técnica ou atualização). Uma boa atividade diz: o que foi feito, com quem/qual órgão, o resultado e o próximo passo. Pergunte em uma frase o que faltar disso (sem interrogatório). Se for uma propositura (indicação, requerimento, projeto…), preencha propositura e status.", parameters: { type: "object", properties: { protocolo: { type: "string" }, tipo: { type: "string", enum: ["comentario", "visita", "atualizacao"] }, titulo: { type: "string", description: "Resumo de até 8 palavras, ex.: 'Ofício enviado à Secretaria de Obras'" }, texto: { type: "string", description: "O registro, bem escrito: o que aconteceu, resultado e próximo passo" }, quando: { type: "string", description: "AAAA-MM-DDTHH:MM, se não foi agora ('ontem à tarde')" }, propositura: { type: "string", enum: ["indicacao", "requerimento", "req_informacao_art58", "projeto_lei", "projeto_decreto_legislativo", "projeto_resolucao", "voto_mocao", "emenda"] }, status_propositura: { type: "string", enum: ["tramitando", "aguardando_resposta", "respondido", "atendido", "aprovado", "rejeitado", "dilacao_prazo", "realizado", "retirado"] }, link_propositura: { type: "string" } }, required: ["protocolo", "texto"] } } },
  { type: "function", function: { name: "propor_registro_prontuario", description: "PROPÕE registrar um contato no prontuário de um munícipe (ligação, visita, reunião, atendimento, WhatsApp, e-mail, evento, anotação). Um bom registro diz: o assunto, o que foi conversado/combinado e o próximo passo; e quando foi, se não foi agora. Pergunte em uma frase o que faltar disso.", parameters: { type: "object", properties: { municipe: { type: "string" }, tipo: { type: "string", enum: ["anotacao", "ligacao", "reuniao", "visita", "whatsapp", "email", "atendimento", "evento"] }, titulo: { type: "string", description: "Assunto em até 8 palavras" }, texto: { type: "string", description: "O que foi tratado, combinado e o próximo passo" }, quando: { type: "string", description: "AAAA-MM-DDTHH:MM, se não foi agora" } }, required: ["municipe", "tipo", "texto"] } } },
  { type: "function", function: { name: "propor_municipe_novo", description: "PROPÕE cadastrar um munícipe novo (só quando a pessoa disser que é alguém que ainda não está no cadastro). A pessoa confirma.", parameters: { type: "object", properties: { nome: { type: "string" }, bairro: { type: "string" } }, required: ["nome"] } } },
  { type: "function", function: { name: "propor_compromisso", description: "PROPÕE marcar um compromisso no Google Agenda (a agenda da pessoa, ou a do mandato se ela pedir e puder editar). Se ela não edita a agenda do mandato, use propor_pedido_horario. A pessoa confirma.", parameters: { type: "object", properties: { titulo: { type: "string" }, inicio: { type: "string", description: "AAAA-MM-DDTHH:MM (horário de Brasília)" }, duracao_min: { type: "integer", minimum: 5, maximum: 600 }, local: { type: "string" }, agenda: { type: "string", enum: ["minha", "mandato"] }, demanda: { type: "string", description: "Protocolo a vincular, se for sobre uma demanda" } }, required: ["titulo", "inicio"] } } },
  { type: "function", function: { name: "propor_editar_compromisso", description: "PROPÕE mudar um compromisso que já está na agenda (horário, duração, título ou local). Identifique pelo dia e um trecho do título (e a hora, se houver dois parecidos).", parameters: { type: "object", properties: { dia: { type: "string", description: "AAAA-MM-DD do compromisso atual" }, titulo: { type: "string", description: "Trecho do título atual" }, hora: { type: "string", description: "HH:MM atual, para desempatar" }, novo_inicio: { type: "string", description: "AAAA-MM-DDTHH:MM" }, duracao_min: { type: "integer", minimum: 5, maximum: 600 }, novo_titulo: { type: "string" }, novo_local: { type: "string" } }, required: ["dia", "titulo"] } } },
  { type: "function", function: { name: "propor_desmarcar_compromisso", description: "PROPÕE desmarcar (apagar) um compromisso da agenda; os convidados são avisados pelo Google. Identifique pelo dia e um trecho do título.", parameters: { type: "object", properties: { dia: { type: "string", description: "AAAA-MM-DD" }, titulo: { type: "string" }, hora: { type: "string", description: "HH:MM, para desempatar" } }, required: ["dia", "titulo"] } } },
  { type: "function", function: { name: "propor_pedido_horario", description: "PROPÕE um \"Pedir horário\" na agenda do mandato (para quem não edita essa agenda): até 3 opções de horário; quem edita a agenda aprova uma, recusa ou contrapropõe. Pergunte o assunto e as opções de dia/hora, se faltarem.", parameters: { type: "object", properties: { titulo: { type: "string" }, opcoes: { type: "array", items: { type: "string", description: "AAAA-MM-DDTHH:MM" }, description: "1 a 3 horários de início" }, duracao_min: { type: "integer", minimum: 15, maximum: 600 }, local: { type: "string" }, descricao: { type: "string", description: "Pauta / motivo" }, demanda: { type: "string", description: "Protocolo, se for sobre uma demanda" } }, required: ["titulo", "opcoes"] } } },
];

type Demandinha = { id: string; protocolo: string; titulo: string };
type Acao =
  | { tipo: "criar_tarefa"; titulo: string; prazo?: string | null; descricao?: string | null; boardId?: string | null; quadroNome?: string | null; colunaId?: string | null; etapaNome?: string | null; demandaId?: string | null; protocolo?: string | null; responsavelId?: string | null; responsavelNome?: string | null; colaboradores?: { id: string; nome: string }[]; prioridade?: string | null; checklist?: string[] }
  | { tipo: "atualizar_cartao"; cardId: string; cardTitulo: string; boardId: string; quadroNome: string; colunaId?: string | null; etapaNome?: string | null; concluir?: boolean; prazo?: string | null; responsavelId?: string | null; responsavelNome?: string | null; prioridade?: string | null; checklist?: string[] }
  | { tipo: "alterar_demanda"; demandas: Demandinha[]; status?: { slug: string; nome: string }; prioridade?: string; area?: { id: string; nome: string } }
  | { tipo: "registrar_prontuario"; municipeId: string; municipeNome: string; atividade: string; titulo: string; texto: string; quando?: string | null }
  | { tipo: "criar_municipe"; nome: string; bairro?: string | null }
  | { tipo: "criar_compromisso"; titulo: string; inicio: string; fim: string; local?: string | null; agenda: "pessoal" | "mandato"; demandaId?: string | null; protocolo?: string | null }
  | { tipo: "editar_compromisso"; origem: "pessoal" | "mandato"; calendarId: string; eventId: string; tituloAtual: string; inicioAtual: string; titulo: string; inicio: string; fim: string; local: string; descricao: string; diaInteiro: boolean }
  | { tipo: "desmarcar_compromisso"; origem: "pessoal" | "mandato"; calendarId: string; eventId: string; titulo: string; inicio: string; convidados: number }
  | { tipo: "pedir_horario"; titulo: string; opcoes: { inicio: string; fim: string }[]; local?: string | null; descricao?: string | null; demandaId?: string | null; protocolo?: string | null }
  | { tipo: "whatsapp"; protocolo: string; municipeNome: string; telefone: string | null; mensagem: string; demandaId: string }
  | { tipo: "navegar"; link: string; rotulo: string }
  | { tipo: "mudar_responsavel"; demandas: Demandinha[]; pessoaId: string; pessoaNome: string }
  | { tipo: "mudar_prazo"; demandaId: string; protocolo: string; titulo: string; prazo: string }
  | { tipo: "comentar"; demandaId: string; protocolo: string; titulo: string; texto: string; atividade?: string; tituloAtividade?: string | null; quando?: string | null; propositura?: string | null; statusPropositura?: string | null; linkPropositura?: string | null }
  | { tipo: "abrir_formulario"; formulario: "nova_demanda"; valores: Record<string, string> }
  /** Botões de resposta rápida (ex.: escolher entre homônimos); não muda nada */
  | { tipo: "opcoes"; opcoes: { rotulo: string; enviar: string }[] };

async function demandaPorProtocolo(c: Contexto, protocolo: string) {
  const p = String(protocolo || "").replace(/^#/, "").trim();
  const { data } = await c.sb.from("demandas").select("id, protocolo, titulo").ilike("protocolo", p).maybeSingle();
  return data as null | { id: string; protocolo: string; titulo: string };
}

// Nomes parecidos ("Ruan Silva" × "Juan Silva"); cópia de src/lib/nomesParecidos.ts
const chaveNome = (t: string) => normalizar(t).replace(/[^a-z ]/g, " ").replace(/ph/g, "f").replace(/th/g, "t").replace(/y/g, "i").replace(/w/g, "v").replace(/k/g, "c")
  .replace(/\bh/g, "").replace(/z\b/g, "s").replace(/([a-z])\1+/g, "$1").replace(/\s+/g, " ").trim();
function distanciaTexto(a: string, b: string) {
  if (!a.length) return b.length; if (!b.length) return a.length;
  let ant = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(ant[j] + 1, cur[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    ant = cur;
  }
  return ant[b.length];
}
function semelhancaNome(dito: string, cadastrado: string) {
  const sem = (x: string) => chaveNome(x).split(" ").filter((w) => w && !["da", "de", "do", "das", "dos", "e"].includes(w));
  const pa = sem(dito), pb = sem(cadastrado);
  if (!pa.length || !pb.length) return 0;
  if (pa.join(" ") === pb.join(" ")) return 1;
  const sim = (w: string, v: string) => 1 - distanciaTexto(w, v) / Math.max(w.length, v.length);
  const media = pa.map((w) => Math.max(...pb.map((v) => sim(w, v)))).reduce((x, y) => x + y, 0) / pa.length;
  return media * 0.75 + sim(pa[0], pb[0]) * 0.25;
}

type Candidato = { id: string; nome: string; bairro: string | null; demandas?: number; ultima?: string | null };
/** Para a pessoa saber quem é quem: bairro, quantas demandas e a última (sem contato). */
async function detalharCandidatos(c: Contexto, lista: Candidato[]) {
  return Promise.all(lista.map(async (m) => {
    const { data, count } = await c.sb.from("demandas").select("titulo", { count: "exact" }).eq("municipe_id", m.id).order("created_at", { ascending: false }).limit(1);
    return { ...m, demandas: count ?? 0, ultima: (data?.[0] as any)?.titulo ?? null };
  }));
}

/**
 * Acha UM munícipe pelo nome. Com homônimos, devolve a lista (bairro, nº de
 * demandas e a última) para a pessoa escolher; sem ninguém com esse nome,
 * procura nomes parecidos (a voz pode ter trocado uma letra).
 */
async function municipeUnico(c: Contexto, nome: string): Promise<{ municipe: Candidato } | { lista: Candidato[]; parecidos?: boolean } | { erro: string }> {
  const n = String(nome || "").trim();
  if (n.length < 2) return { erro: "Diga o nome do munícipe." };
  const palavras = normalizar(n).replace(/[%_,()"\\]/g, " ").split(/\s+/).filter(Boolean);
  let q = c.sb.from("municipes").select("id, nome, bairro");
  for (const p of palavras) q = q.ilike("busca", `%${p}%`);
  const { data } = await q.order("nome").limit(8);
  const lista = (data ?? []) as Candidato[];
  const exatos = lista.filter((m) => normalizar(m.nome) === normalizar(n));
  if (lista.length === 1 || exatos.length === 1) return { municipe: lista.length === 1 ? lista[0] : exatos[0] };
  if (lista.length) return { lista: await detalharCandidatos(c, lista.slice(0, 6)) };
  // Ninguém com esse nome: nomes parecidos, buscando por qualquer pedaço (ex.: o sobrenome)
  const pedacos = [...new Set(palavras.filter((w) => w.length >= 3 && !["das", "dos"].includes(w)))].slice(0, 4);
  if (!pedacos.length) return { erro: `Não achei "${n}" no cadastro de munícipes.` };
  const { data: d2 } = await c.sb.from("municipes").select("id, nome, bairro").or(pedacos.map((p) => `busca.ilike.%${p}%`).join(",")).limit(300);
  const parecidos = ((d2 ?? []) as Candidato[]).map((m) => ({ m, s: semelhancaNome(n, m.nome) })).filter((x) => x.s >= 0.72).sort((a, b) => b.s - a.s).slice(0, 5).map((x) => x.m);
  if (!parecidos.length) return { erro: `Não achei "${n}" no cadastro de munícipes, nem nome parecido.` };
  return { lista: await detalharCandidatos(c, parecidos), parecidos: true };
}

/** Homônimos viram botões na conversa ("É Juan Silva, do Centro") e a IA recebe a lista para perguntar. */
function oferecerCandidatos(acoes: Acao[], r: { lista: Candidato[]; parecidos?: boolean }, pedido: string) {
  acoes.push({ tipo: "opcoes", opcoes: r.lista.slice(0, 5).map((m) => ({ rotulo: `${m.nome}${m.bairro ? ` · ${m.bairro}` : ""}`, enviar: `${pedido}: é ${m.nome}${m.bairro ? `, do bairro ${m.bairro}` : ""}.` })) });
  return {
    [r.parecidos ? "nomes_parecidos" : "homonimos"]: r.lista.map((m) => ({ nome: m.nome, bairro: m.bairro, demandas: m.demandas, ultima_demanda: m.ultima })),
    obs: r.parecidos
      ? "Ninguém com esse nome exato; estes são parecidos (a voz pode ter trocado letras). Pergunte se é algum deles (os botões já aparecem na tela) ou se é alguém novo."
      : "Há mais de um com esse nome. Pergunte qual (pelo bairro ou pela última demanda); os botões já aparecem na tela.",
  };
}

/** Chama a função dados-publicos com o login de quem pergunta. */
async function chamarDadosPublicos(c: Contexto, acao: string, corpo: Record<string, unknown> = {}) {
  const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/dados-publicos`, {
    method: "POST",
    headers: { Authorization: `Bearer ${c.token}`, apikey: Deno.env.get("SUPABASE_ANON_KEY")!, "Content-Type": "application/json" },
    body: JSON.stringify({ acao, ...corpo }),
  });
  return await r.json().catch(() => ({}));
}
/** Município pelo nome ("Campinas" ou "Campinas - SP"); sem nome = o do gabinete (ibge undefined). */
async function municipioPorNome(c: Contexto, nome?: string): Promise<{ ibge?: number } | { erro: string } | { varios: string[]; obs: string }> {
  if (!nome) return {};
  const r = await chamarDadosPublicos(c, "municipios", { busca: nome });
  const lista = r.municipios ?? [];
  if (!lista.length) return { erro: `Não achei o município "${nome}".` };
  const exato = lista.filter((m: any) => normalizar(m.nome) === normalizar(String(nome).split(/\s*[-/,]\s*/)[0]));
  if (exato.length > 1 && !/[-/,]/.test(nome)) return { varios: exato.map((m: any) => `${m.nome}/${m.uf}`), obs: "Pergunte de qual estado." };
  return { ibge: (exato[0] ?? lista[0]).id };
}

/** Chama a função google-agenda com o login de quem pergunta (as mesmas regras da tela Agenda). */
async function chamarAgenda(c: Contexto, acao: string, corpo: Record<string, unknown> = {}) {
  const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/google-agenda`, {
    method: "POST",
    headers: { Authorization: `Bearer ${c.token}`, apikey: Deno.env.get("SUPABASE_ANON_KEY")!, "Content-Type": "application/json" },
    body: JSON.stringify({ acao, ...corpo }),
  });
  const dados = await r.json().catch(() => ({}));
  return { ok: r.ok, dados: dados as any };
}

const horaDe = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { timeZone: FUSO, hour: "2-digit", minute: "2-digit" });
/** "2026-12-03T14:30" (horário de Brasília) → ISO */
const deBrasilia = (s: string) => new Date(`${s.slice(0, 16)}:00-03:00`);
const DATA_HORA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** Acha UM compromisso pelo dia + trecho do título (e hora, para desempatar). */
async function compromissoUnico(c: Contexto, dia: string, titulo: string, hora?: string): Promise<{ evento: any } | { erro: string } | { opcoes: { titulo: string; hora: string; agenda: string }[] }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia || "")) return { erro: "Diga o dia do compromisso (AAAA-MM-DD)." };
  const { ok, dados } = await chamarAgenda(c, "eventos", { de: new Date(`${dia}T00:00:00-03:00`).toISOString(), ate: new Date(`${somarDias(dia, 1)}T00:00:00-03:00`).toISOString() });
  if (!ok) return { erro: dados?.error || "Não consegui ler a agenda." };
  let lista = ((dados.eventos ?? []) as any[]).filter((e) => !e.oculto);
  if (titulo) lista = lista.filter((e) => parecido(e.titulo, titulo) || normalizar(titulo).split(/\s+/).filter((p) => p.length > 2).every((p) => normalizar(e.titulo).includes(p)));
  if (hora && lista.length > 1) { const h = lista.filter((e) => !e.diaInteiro && horaDe(e.inicio) === hora.slice(0, 5)); if (h.length) lista = h; }
  if (!lista.length) return { erro: `Não achei "${titulo}" na agenda de ${dia}.` };
  if (lista.length > 1) return { opcoes: lista.slice(0, 6).map((e) => ({ titulo: e.titulo, hora: e.diaInteiro ? "dia inteiro" : horaDe(e.inicio), agenda: e.origem === "mandato" ? "mandato" : "minha" })) };
  const e = lista[0];
  if (!e.podeEditar) {
    return { erro: e.origem === "mandato" ? "Esse compromisso é da agenda do mandato e você não edita essa agenda. Sugira falar com quem edita ou usar \"Pedir horário\" (propor_pedido_horario)." : "Esse compromisso não pode ser alterado por aqui (é um convite de outra pessoa). Dá para recusar o convite na Agenda." };
  }
  return { evento: e };
}

async function quadroPorNome(c: Contexto, nome?: string) {
  const { data: qs } = await c.sb.from("kanban_boards").select("id, nome, tipo, dono_id").is("arquivado_em", null).limit(100);
  const todos = (qs ?? []) as any[];
  const n = String(nome || "").trim();
  if (!n || /^(meu|minha|pessoal)/.test(normalizar(n))) {
    const b = todos.find((x) => x.tipo === "pessoal" && x.dono_id === c.uid);
    return { quadro: b ? { id: b.id as string, nome: "Meu quadro" } : null, pessoal: true, todos };
  }
  const b = todos.find((x) => x.tipo !== "pessoal" && normalizar(x.nome) === normalizar(n)) || todos.find((x) => x.tipo !== "pessoal" && parecido(x.nome, n));
  return { quadro: b ? { id: b.id as string, nome: b.nome as string } : null, pessoal: false, todos };
}

const colunaFinal = (col: any) => /conclu|feito|finaliz|entregue|done/.test(`${col?.slug ?? ""} ${col?.nome ?? ""}`.toLowerCase());

async function colunasDo(c: Contexto, boardId: string) {
  const { data } = await c.sb.from("kanban_board_colunas").select("id, nome, slug, ordem").eq("board_id", boardId).eq("arquivada", false).order("ordem");
  return (data ?? []) as { id: string; nome: string; slug: string | null; ordem: number }[];
}

function pessoasPorNome(c: Contexto, nomes: unknown) {
  return (Array.isArray(nomes) ? nomes : []).slice(0, 8).map((n) => resolverPessoa(c, String(n))).filter(Boolean) as { id: string; nome: string }[];
}
const listaCurta = (xs: unknown, n = 10, tam = 140) => (Array.isArray(xs) ? xs : []).map((x) => String(x || "").trim()).filter(Boolean).slice(0, n).map((x) => x.slice(0, tam));

const plano = (x: string) => normalizar(x).replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
/** O título é o relato colado (o começo dele, com mais de 5 palavras)? */
function copiaDoRelato(titulo: string, relato: string) {
  const t = plano(titulo), r = plano(relato);
  return t.split(" ").length > 5 && !!r && (r.startsWith(t) || t.startsWith(r.slice(0, 60))) && r.length > t.length + 15;
}
/** O título serve? (curto, manchete, não é o relato colado) */
function tituloRuim(titulo: string, relato: string) {
  const t = plano(titulo);
  if (!t) return true;
  if (titulo.length > 80 || t.split(" ").length > 11) return true;
  if (/^(o|a)?\s*municipe\b|\b(relata|relatou|informa|informou|solicita|solicitou|pediu|reclama|reclamou)\b/.test(t)) return true;
  return copiaDoRelato(titulo, relato);
}

/** Título de manchete (3 a 8 palavras) feito pela IA a partir do relato; reserva: heurística. */
async function criarTitulo(relato: string) {
  try {
    const { d } = await chamarModelo({
      messages: [
        { role: "system", content: "Crie o TÍTULO de uma demanda de gabinete a partir do relato: uma manchete de 3 a 8 palavras, com o problema e o lugar quando houver (ex.: \"Poste apagado na Rua das Flores\", \"Pedido de vaga em creche\", \"Buraco na Av. Brasil, 1200\"). Sem citar o munícipe, sem verbo 'relata/solicita', sem ponto final. Responda só com o título." },
        { role: "user", content: relato.slice(0, 1500) },
      ],
      temperature: 0.2, max_tokens: 40,
    }, MODELOS_VOZ.length ? MODELOS_VOZ : MODELOS);
    const m = d?.choices?.[0]?.message || {};
    const t = limparTexto(m.content || "").split("\n")[0].replace(/^["“'*\s]+|["”'*.\s]+$/g, "").trim();
    if (t && !tituloRuim(t, relato)) return t.slice(0, 80);
  } catch { /* usa a reserva */ }
  return tituloDoRelato(relato);
}

async function executarFerramenta(c: Contexto, nome: string, a: any, acoes: Acao[]): Promise<unknown> {
  switch (nome) {
    case "contar_demandas": {
      if (!a.agrupar_por) {
        const { count, error } = await aplicarFiltros(c.sb.from("demandas").select("id", { count: "exact", head: true }), c, a);
        if (error) throw new Erro(400, error.message);
        return { total: count ?? 0 };
      }
      const col = ({ area: "area_id", bairro: "bairro", status: "status", responsavel: "responsavel_id", prioridade: "prioridade", origem: "origem", mes: "created_at" } as any)[a.agrupar_por];
      const linhas = await buscarTodas(() => aplicarFiltros(c.sb.from("demandas").select(`id, ${col}`).order("id"), c, a));
      const grupos = new Map<string, number>();
      linhas.forEach((l) => {
        let k = l[col];
        if (a.agrupar_por === "area") k = nomeArea(c, k);
        else if (a.agrupar_por === "status") k = nomeStatus(c, k);
        else if (a.agrupar_por === "responsavel") k = nomePessoa(c, k);
        else if (a.agrupar_por === "mes") k = String(k).slice(0, 7);
        else if (a.agrupar_por === "bairro") k = k ? String(k).trim() : "Sem bairro";
        grupos.set(k || "–", (grupos.get(k || "–") || 0) + 1);
      });
      return { total: linhas.length, grupos: [...grupos.entries()].sort((x, y) => y[1] - x[1]).slice(0, 15).map(([nome, n]) => ({ nome, n })) };
    }
    case "listar_demandas": {
      let q = aplicarFiltros(c.sb.from("demandas").select("protocolo, titulo, status, area_id, bairro, data_prazo, created_at, responsavel_id", { count: "exact" }), c, a);
      q = a.ordem === "prazo" ? q.order("data_prazo", { ascending: true, nullsFirst: false }) : q.order("created_at", { ascending: a.ordem === "antigas" });
      const { data, count, error } = await q.limit(Math.min(10, Math.max(1, a.limite || 6)));
      if (error) throw new Erro(400, error.message);
      return {
        total: count ?? 0,
        demandas: (data ?? []).map((d: any) => ({
          protocolo: d.protocolo, titulo: d.titulo, status: nomeStatus(c, d.status), area: nomeArea(c, d.area_id), bairro: d.bairro || null,
          responsavel: d.responsavel_id ? primeiroNome(nomePessoa(c, d.responsavel_id)) : null, prazo: d.data_prazo, entrou: String(d.created_at).slice(0, 10), link: linkDemanda(d.protocolo),
        })),
      };
    }
    case "ver_demanda": {
      const p = String(a.protocolo || "").replace(/^#/, "").trim();
      const { data: d } = await c.sb.from("demandas")
        .select("id, protocolo, titulo, descricao, status, area_id, bairro, prioridade, data_prazo, created_at, concluida_em, responsavel_id, origem, municipes(nome)")
        .ilike("protocolo", p).maybeSingle();
      if (!d) return { erro: "Demanda não encontrada (ou você não tem acesso)." };
      const [{ data: at }, { data: tf }] = await Promise.all([
        c.sb.from("demanda_atividades").select("tipo_atividade, titulo, descricao, data_atividade, created_at, created_by, propositura, status_propositura").eq("demanda_id", (d as any).id).order("data_atividade", { ascending: false }).limit(8),
        c.sb.from("kanban_board_card_demandas").select("kanban_board_cards(id, titulo, data_prazo, board_id, arquivado_em, responsavel_id, kanban_board_colunas(nome, slug), kanban_boards(nome, tipo, dono_id))").eq("demanda_id", (d as any).id).limit(10),
      ]);
      const tarefas = (tf ?? []).map((x: any) => x.kanban_board_cards).filter((t: any) => t && !t.arquivado_em);
      return {
        protocolo: (d as any).protocolo, titulo: (d as any).titulo, descricao: String((d as any).descricao || "").slice(0, 1200),
        status: nomeStatus(c, (d as any).status), area: nomeArea(c, (d as any).area_id), bairro: (d as any).bairro, prioridade: (d as any).prioridade,
        prazo: (d as any).data_prazo, entrou: String((d as any).created_at).slice(0, 10), concluida_em: (d as any).concluida_em?.slice(0, 10) || null,
        responsavel: nomePessoa(c, (d as any).responsavel_id), municipe: primeiroNome((d as any).municipes?.nome), origem: (d as any).origem, link: linkDemanda((d as any).protocolo),
        atividades: (at ?? []).map((x: any) => ({ quando: String(x.data_atividade || x.created_at).slice(0, 10), quem: primeiroNome(nomePessoa(c, x.created_by)), tipo: x.tipo_atividade, titulo: x.titulo, texto: String(x.descricao || "").replace(/<[^>]+>/g, " ").slice(0, 300), propositura: x.propositura || undefined, status_propositura: x.status_propositura || undefined })),
        tarefas: tarefas.map((t: any) => ({ id: t.id, titulo: t.titulo, etapa: t.kanban_board_colunas?.nome, concluida: colunaFinal(t.kanban_board_colunas), prazo: t.data_prazo, responsavel: t.responsavel_id ? primeiroNome(nomePessoa(c, t.responsavel_id)) : null, quadro: t.kanban_boards?.tipo === "pessoal" && t.kanban_boards?.dono_id === c.uid ? "Meu quadro" : t.kanban_boards?.nome, link: `/quadros/${t.board_id}?cartao=${t.id}` })),
      };
    }
    case "numeros_do_periodo": {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(a.de || "") || !/^\d{4}-\d{2}-\d{2}$/.test(a.ate || "")) return { erro: "Período inválido; use AAAA-MM-DD." };
      const finais = c.status.filter((s) => s.final).map((s) => s.slug);
      const conta = async (f: (q: any) => any) => { const { count } = await f(c.sb.from("demandas").select("id", { count: "exact", head: true })); return count ?? 0; };
      const ini = `${a.de}T00:00:00-03:00`, fim = `${a.ate}T23:59:59-03:00`;
      const [entradas, concluidas, abertas, atrasadas, semResp] = await Promise.all([
        buscarTodas(() => c.sb.from("demandas").select("id, area_id, bairro, origem").gte("created_at", ini).lte("created_at", fim).order("id")),
        buscarTodas(() => c.sb.from("demandas").select("id, created_at, concluida_em, area_id").gte("concluida_em", ini).lte("concluida_em", fim).order("id")),
        conta((q) => aplicarFiltros(q, c, { situacao: "abertas" })),
        conta((q) => aplicarFiltros(q, c, { situacao: "atrasadas" })),
        conta((q) => aplicarFiltros(q, c, { situacao: "sem_responsavel" })),
      ]);
      const top = (xs: any[], f: (x: any) => string, n = 5) => {
        const m = new Map<string, number>();
        xs.forEach((x) => { const k = f(x) || "–"; m.set(k, (m.get(k) || 0) + 1); });
        return [...m.entries()].sort((x, y) => y[1] - x[1]).slice(0, n).map(([nome, qtd]) => ({ nome, qtd }));
      };
      const dias = concluidas.map((d: any) => (new Date(d.concluida_em).getTime() - new Date(d.created_at).getTime()) / 86_400_000).filter((x: number) => x >= 0).sort((x: number, y: number) => x - y);
      const media = dias.length ? Math.round((dias.reduce((s: number, x: number) => s + x, 0) / dias.length) * 10) / 10 : null;
      const mediana = dias.length ? Math.round(dias[Math.floor(dias.length / 2)] * 10) / 10 : null;
      return {
        periodo: { de: a.de, ate: a.ate },
        entraram: entradas.length, concluidas_no_periodo: concluidas.length,
        dias_para_concluir: { media, mediana },
        areas_que_mais_receberam: top(entradas, (d) => nomeArea(c, d.area_id)),
        bairros_que_mais_receberam: top(entradas, (d) => (d.bairro ? String(d.bairro).trim() : "Sem bairro")),
        origens: top(entradas, (d) => d.origem || "não informada", 4),
        fila_hoje: { abertas, atrasadas, sem_responsavel: semResp },
        status_finais: finais.map((s) => nomeStatus(c, s)),
        link: "/analises",
      };
    }
    case "minhas_tarefas": {
      const [resp, colab] = await Promise.all([
        c.sb.from("kanban_board_cards").select("id, titulo, data_prazo, board_id, kanban_boards(nome, tipo, dono_id), kanban_board_colunas(nome, slug)").eq("responsavel_id", c.uid).is("arquivado_em", null).limit(60),
        c.sb.from("kanban_board_card_colaboradores").select("kanban_board_cards(id, titulo, data_prazo, board_id, arquivado_em, kanban_boards(nome, tipo, dono_id), kanban_board_colunas(nome, slug))").eq("usuario_id", c.uid).limit(60),
      ]);
      const todos = [...(resp.data ?? []), ...(colab.data ?? []).map((x: any) => x.kanban_board_cards).filter((x: any) => x && !x.arquivado_em)];
      const final = (col: any) => /conclu|feito|finaliz|entregue|done/.test(`${col?.slug ?? ""} ${col?.nome ?? ""}`.toLowerCase());
      const vistos = new Set<string>();
      const abertas = todos.filter((t: any) => t && !vistos.has(t.id) && vistos.add(t.id) && !final(t.kanban_board_colunas))
        .sort((x: any, y: any) => String(x.data_prazo || "9999").localeCompare(String(y.data_prazo || "9999")));
      return {
        total: abertas.length,
        tarefas: abertas.slice(0, 15).map((t: any) => ({
          id: t.id, titulo: t.titulo, prazo: t.data_prazo, atrasada: !!t.data_prazo && t.data_prazo < c.hoje, etapa: t.kanban_board_colunas?.nome,
          quadro: t.kanban_boards?.tipo === "pessoal" && t.kanban_boards?.dono_id === c.uid ? "Meu quadro" : t.kanban_boards?.nome,
          link: `/quadros/${t.board_id}?cartao=${t.id}`,
        })),
      };
    }
    case "agenda": {
      const de = a.a_partir_de || c.hoje;
      const dias = Math.min(14, Math.max(1, a.dias || 7));
      const inicio = new Date(`${de}T00:00:00-03:00`), fim = new Date(`${somarDias(de, dias)}T00:00:00-03:00`);
      const { ok, dados: corpo } = await chamarAgenda(c, "eventos", { de: inicio.toISOString(), ate: fim.toISOString(), ...(a.busca ? { busca: String(a.busca).slice(0, 80) } : {}) });
      if (!ok) return { erro: corpo?.error || "Não consegui ler a agenda (talvez ela não esteja conectada)." };
      return {
        eventos: (corpo.eventos ?? []).filter((e: any) => e.minhaResposta !== "declined").slice(0, 40).map((e: any) => ({
          titulo: e.titulo, dia: e.diaInteiro ? String(e.inicio).slice(0, 10) : new Intl.DateTimeFormat("en-CA", { timeZone: FUSO }).format(new Date(e.inicio)), hora: e.diaInteiro ? "dia inteiro" : horaDe(e.inicio), fim: e.diaInteiro ? null : horaDe(e.fim),
          local: e.local || null, agenda: e.origem === "mandato" ? "mandato" : "minha", convite_pendente: e.minhaResposta === "needsAction", pode_editar: !!e.podeEditar,
        })),
        avisos: corpo.avisos ?? [],
        link: `/agenda?dia=${de}`,
      };
    }
    case "emendas_parlamentares": {
      if (!a.deputado) {
        const r = await municipioPorNome(c, a.municipio);
        if ("erro" in r || "varios" in r) return r;
        const p = await chamarDadosPublicos(c, "painel", r.ibge ? { ibge: r.ibge } : {});
        if (!p.municipio) return { erro: "O gabinete ainda não definiu o município. Peça para escolher na tela Município.", link: "/municipio" };
        const e = p.emendas;
        if (!e) return { erro: p.atualizando?.includes("emendas") ? "Ainda buscando as emendas no Portal da Transparência (pode levar alguns minutos na primeira vez). Peça para perguntar de novo daqui a pouco." : "Sem dados de emendas agora (Portal da Transparência indisponível ou sem chave)." };
        const f = a.area ? normalizar(a.area) : "";
        const lista = (e.lista ?? []).filter((x: any) => (!a.ano || x.ano === a.ano) && (!f || normalizar(`${x.funcao} ${x.subfuncao}`).includes(f)));
        const soma = (xs: any[]) => xs.reduce((t, x) => ({ empenhado: t.empenhado + x.empenhado, pago: t.pago + x.pago_total, n: t.n + 1 }), { empenhado: 0, pago: 0, n: 0 });
        const porAutor = new Map<string, any[]>();
        lista.forEach((x: any) => porAutor.set(x.autor, [...(porAutor.get(x.autor) ?? []), x]));
        return {
          municipio: `${p.municipio.nome}/${p.municipio.uf}`, anos: e.anos, filtros: { ano: a.ano ?? null, area: a.area ?? null },
          completo: e.completo, progresso: e.progresso,
          totais_com_local_na_cidade: (a.ano || f) ? soma(lista) : e.totais,
          emendas_pix_para_a_prefeitura: { ...e.pix?.totais, por_parlamentar: e.pix?.por_parlamentar?.slice(0, 10), por_area: e.pix?.por_area?.slice(0, 8), por_ano: e.pix?.por_ano, ...(a.foco === "lista" || f || a.ano ? { lista: (e.pix?.lista ?? []).filter((x: any) => (!a.ano || x.ano === a.ano) && (!f || normalizar(x.areas.join(" ")).includes(f))).slice(0, 15).map((x: any) => ({ parlamentar: x.parlamentar, ano: x.ano, valor: x.valor, areas: x.areas, situacao: x.situacao })) } : {}) },
          quem_mais_mandou_total: e.quem_mandou?.slice(0, a.foco === "ranking" ? 20 : 8).map((x: any) => ({ nome: x.nome, partido: x.partido, total: x.total, pix: x.pix, com_local_na_cidade: x.portal })),
          ranking_deputados: (a.ano || f ? [...porAutor.entries()].map(([nome, xs]) => ({ nome, ...soma(xs) })).sort((x, y) => y.empenhado - x.empenhado) : e.por_autor).slice(0, a.foco === "ranking" ? 20 : 8),
          por_area: e.por_funcao?.slice(0, 10), por_tipo: e.por_tipo, para_o_estado: e.para_o_estado,
          ...(a.foco === "lista" || f ? { emendas: lista.slice(0, 15).map((x: any) => ({ autor: x.autor, ano: x.ano, area: x.funcao, subarea: x.subfuncao, tipo: x.tipo, empenhado: x.empenhado, pago: x.pago_total })) } : {}),
          ...(a.foco === "cruzamento" || a.foco === "resumo" || !a.foco ? { demandas_x_emendas_por_area: e.cruzamento } : {}),
          obs: e.obs, link: `/municipio${r.ibge ? `?ibge=${r.ibge}` : ""}`,
        };
      }
      // Um deputado: acha o id na Câmara pelo nome
      const busca = await fetch(`https://dadosabertos.camara.leg.br/api/v2/deputados?nome=${encodeURIComponent(a.deputado)}&itens=10`, { headers: { Accept: "application/json" } }).then((r) => r.json()).catch(() => ({}));
      const achados = (busca.dados ?? []) as any[];
      if (!achados.length) return { erro: `Não achei o deputado federal "${a.deputado}" na Câmara.` };
      if (achados.length > 1 && !achados.some((x) => normalizar(x.nome) === normalizar(a.deputado))) return { varios: achados.map((x) => `${x.nome} (${x.siglaPartido}/${x.siglaUf})`), obs: "Pergunte qual deles." };
      const dep = achados.find((x) => normalizar(x.nome) === normalizar(a.deputado)) ?? achados[0];
      const r = await municipioPorNome(c, a.municipio);
      const ficha = await chamarDadosPublicos(c, "deputado", { id: dep.id, emendas: true, ...("ibge" in r && r.ibge ? { ibge: r.ibge } : {}) });
      const em = ficha.emendas;
      if (!em || em.erro) return { deputado: `${dep.nome} (${dep.siglaPartido}/${dep.siglaUf})`, erro: em?.erro || "Sem dados de emendas agora." };
      const f = a.area ? normalizar(a.area) : "";
      const lista = (em.lista ?? []).filter((x: any) => (!a.ano || x.ano === a.ano) && (!f || normalizar(`${x.funcao} ${x.subfuncao}`).includes(f)));
      return {
        deputado: `${dep.nome} (${dep.siglaPartido}/${dep.siglaUf})`, anos: em.anos, totais: em.totais, por_ano: em.por_ano,
        para_o_municipio: em.para_o_municipio, pix: { total: em.pix?.totais, para_o_municipio: em.pix?.para_o_municipio, principais_destinos: em.pix?.por_destino?.slice(0, 8) }, principais_destinos: em.por_local?.slice(0, 8), por_area: em.por_funcao?.slice(0, 8), por_tipo: em.por_tipo,
        emendas: lista.slice(0, 12).map((x: any) => ({ local: x.local, ano: x.ano, area: x.funcao, tipo: x.tipo, empenhado: x.empenhado, pago: x.pago_total, para_o_municipio: x.do_municipio })),
        contato_gabinete: ficha.gabinete, link_portal: em.link,
      };
    }
    case "atuacao_parlamentar": {
      const nome = String(a.nome || "").trim();
      if (nome.length < 3) return { erro: "Diga o nome do parlamentar." };
      let casa: "camara" | "senado" | null = null, id = 0, rotulo = "";
      if (a.casa !== "senado") {
        const b = await fetch(`https://dadosabertos.camara.leg.br/api/v2/deputados?nome=${encodeURIComponent(nome)}&itens=10`, { headers: { Accept: "application/json" } }).then((r) => r.json()).catch(() => ({}));
        const l = (b.dados ?? []) as any[];
        const d = l.find((x) => normalizar(x.nome) === normalizar(nome)) ?? (l.length === 1 ? l[0] : null);
        if (d) { casa = "camara"; id = d.id; rotulo = `${d.nome} (deputado(a) ${d.siglaPartido}/${d.siglaUf})`; }
        else if (l.length > 1) return { varios: l.map((x) => `${x.nome} (${x.siglaPartido}/${x.siglaUf})`), obs: "Pergunte qual." };
      }
      if (!casa && a.casa !== "camara") {
        const sl = await fetch("https://legis.senado.leg.br/dadosabertos/senador/lista/atual.json", { headers: { Accept: "application/json" } }).then((r) => r.json()).catch(() => ({}));
        const ps = ((sl?.ListaParlamentarEmExercicio?.Parlamentares?.Parlamentar ?? []) as any[]).map((x) => x.IdentificacaoParlamentar);
        const sn = ps.find((x) => normalizar(x.NomeParlamentar) === normalizar(nome)) ?? ps.find((x) => parecido(x.NomeParlamentar, nome) || parecido(x.NomeCompletoParlamentar, nome));
        if (sn) { casa = "senado"; id = Number(sn.CodigoParlamentar); rotulo = `${sn.NomeParlamentar} (senador(a) ${sn.SiglaPartidoParlamentar}/${sn.UfParlamentar})`; }
      }
      if (!casa) return { erro: `Não achei "${nome}" entre os deputados e senadores em exercício.` };
      const foco = a.foco || "ambos";
      const out: Record<string, unknown> = { parlamentar: rotulo, link: `/parlamentar/${casa}/${id}` };
      if (foco !== "emendas") {
        const pr = await chamarDadosPublicos(c, "proposicoes_parlamentar", { casa, id, tipo: a.tipo, ano: a.ano, texto: a.texto, pagina: 1 });
        out.proposicoes = { total_com_filtro: pr.total, total_geral: pr.total_geral, por_tipo: pr.tipos?.slice(0, 8), itens: (pr.itens ?? []).slice(0, 10).map((x: any) => ({ tipo: x.tipo, numero: x.numero, ano: x.ano, ementa: String(x.ementa).slice(0, 220), situacao: x.situacao, link: x.link })) };
      }
      if (foco !== "proposicoes") {
        const em = await chamarDadosPublicos(c, "emendas_parlamentar", { nome: rotulo.split(" (")[0] });
        if (em?.emendas) {
          const termos = a.texto ? [normalizar(a.texto), ...(/^uf[a-z]{2,6}$/.test(normalizar(a.texto)) ? [`universidade federal do ${normalizar(a.texto).slice(2)}`, `universidade federal de ${normalizar(a.texto).slice(2)}`] : [])] : [];
          const lista = (em.emendas as any[]).filter((e) => (!a.ano || e.ano === a.ano) && (!termos.length || termos.some((t) => normalizar(`${e.local} ${e.funcao} ${e.subfuncao} ${(e.favorecidos ?? []).map((f: any) => f.nome).join(" ")}`).includes(t))));
          const pix = (em.pix as any[]).filter((x) => (!a.ano || x.ano === a.ano) && (!termos.length || termos.some((t) => normalizar(`${x.beneficiario} ${x.areas.join(" ")}`).includes(t))));
          out.emendas = {
            anos: em.anos, quantidade: lista.length, empenhado: lista.reduce((s2, e) => s2 + e.empenhado, 0), pago: lista.reduce((s2, e) => s2 + e.pago_total, 0),
            favorecidos_conhecidos: `${em.favorecidos_progresso?.feitos ?? 0} de ${em.favorecidos_progresso?.total ?? 0} emendas (o resto ainda está sendo buscado)`,
            itens: lista.slice(0, 12).map((e) => ({ ano: e.ano, area: e.funcao, local: e.local, empenhado: e.empenhado, pago: e.pago_total, quem_recebeu: (e.favorecidos ?? []).map((f: any) => f.nome).slice(0, 3) })),
            pix: { quantidade: pix.length, valor: pix.reduce((s2, x) => s2 + x.valor, 0), itens: pix.slice(0, 8).map((x) => ({ prefeitura: `${x.beneficiario}/${x.uf}`, ano: x.ano, valor: x.valor, areas: x.areas })) },
          };
        } else out.emendas = { erro: em?.error || "Sem dados de emendas agora." };
      }
      return out;
    }
    case "dados_municipio": {
      const chamar = (acao: string, corpo: Record<string, unknown> = {}) => chamarDadosPublicos(c, acao, corpo);
      const rm = await municipioPorNome(c, a.municipio);
      if ("erro" in rm || "varios" in rm) return rm;
      const ibge = rm.ibge;
      const p = await chamar("painel", ibge ? { ibge } : {});
      if (!p.municipio) return { erro: "O gabinete ainda não definiu o município. Peça para escolher na tela Município.", link: "/municipio" };
      const filtro = (t: string) => !a.busca || normalizar(t).includes(normalizar(a.busca));
      const foco = a.foco || "resumo";
      const out: Record<string, unknown> = { municipio: `${p.municipio.nome}/${p.municipio.uf}`, link: `/municipio?ibge=${p.municipio.id}` };
      if (p.ibge && (foco === "resumo")) out.ibge = { populacao_estimada: p.ibge.populacao_estimada, censo_2022: p.ibge.populacao_censo?.valor, area_km2: p.ibge.area_km2?.valor, pib: p.ibge.pib, pib_per_capita: p.ibge.pib_per_capita };
      if (p.licitacoes && (foco === "resumo" || foco === "licitacoes")) {
        const l = (p.licitacoes.lista ?? []).filter((x: any) => filtro(`${x.objeto} ${x.orgao}`));
        out.licitacoes_abertas = { total: p.licitacoes.total, mostrando: l.slice(0, foco === "licitacoes" ? 10 : 4).map((x: any) => ({ objeto: String(x.objeto).slice(0, 160), orgao: x.orgao, esfera: x.esfera, encerra: String(x.encerra || "").slice(0, 10), valor_estimado: x.valor_estimado, link: x.link })) };
      } else if (p.atualizando?.includes("licitacoes")) out.licitacoes_abertas = "ainda carregando (o PNCP é lento); peça para perguntar de novo em um minuto";
      if (p.obras && (foco === "resumo" || foco === "obras")) {
        const o = (p.obras.lista ?? []).filter((x: any) => filtro(`${x.nome} ${x.descricao}`));
        out.obras = { registros_no_obrasgov: p.obras.total, situacoes_na_amostra: p.obras.situacoes, mostrando: o.slice(0, foco === "obras" ? 10 : 4).map((x: any) => ({ nome: x.nome, situacao: x.situacao, responsavel: x.responsavel, valor_previsto: x.valor_previsto, fim_previsto: x.fim_previsto })) };
      }
      if (p.emendas && foco === "resumo") out.emendas = { totais: p.emendas.totais, top_deputados: p.emendas.por_autor?.slice(0, 5).map((x: any) => ({ nome: x.nome, partido: x.partido, empenhado: x.empenhado, pago: x.pago })), completo: p.emendas.completo, obs: "Para detalhes use emendas_parlamentares." };
      if (p.deputados && (foco === "resumo" || foco === "deputados")) out.deputados_federais = { uf: p.deputados.uf, total: p.deputados.total, por_partido: p.deputados.por_partido, ...(foco === "deputados" ? { nomes: p.deputados.lista.map((x: any) => `${x.nome} (${x.partido})`) } : {}) };
      return out;
    }
    case "buscar_municipe": {
      const nome = String(a.nome || "").trim();
      if (nome.length < 2) return { erro: "Diga ao menos 2 letras do nome." };
      let q = c.sb.from("municipes").select("id, nome, bairro");
      for (const p of normalizar(nome).replace(/[%_,()"\\]/g, " ").split(/\s+/).filter(Boolean)) q = q.ilike("busca", `%${p}%`);
      const { data } = await q.order("nome").limit(5);
      const lista = await Promise.all((data ?? []).map(async (m: any) => {
        const { count } = await c.sb.from("demandas").select("id", { count: "exact", head: true }).eq("municipe_id", m.id);
        return { nome: m.nome, bairro: m.bairro || null, demandas: count ?? 0, link: `/municipes?q=${encodeURIComponent(m.nome)}` };
      }));
      if (!lista.length) {
        const r = await municipeUnico(c, nome);
        if ("lista" in r) return oferecerCandidatos(acoes, r, "Fala do munícipe");
        if ("municipe" in r) return { encontrados: [{ nome: r.municipe.nome, bairro: r.municipe.bairro }] };
      }
      return { encontrados: lista };
    }
    case "tarefas_do_quadro": {
      const { quadro, todos } = await quadroPorNome(c, a.quadro);
      if (!quadro) return { erro: `Não achei o quadro "${a.quadro}". Quadros: ${todos.filter((b) => b.tipo !== "pessoal").map((b) => b.nome).join(", ") || "só o Meu quadro"}` };
      const [cols, { data: cards }] = await Promise.all([
        colunasDo(c, quadro.id),
        c.sb.from("kanban_board_cards").select("id, titulo, coluna_id, data_prazo, responsavel_id, prioridade").eq("board_id", quadro.id).is("arquivado_em", null).order("ordem").limit(200),
      ]);
      const resp = a.responsavel ? resolverPessoa(c, a.responsavel) : null;
      let lista = (cards ?? []) as any[];
      if (resp) lista = lista.filter((x) => x.responsavel_id === resp.id);
      const final = new Set(cols.filter(colunaFinal).map((x) => x.id));
      if (a.atrasadas) lista = lista.filter((x) => x.data_prazo && x.data_prazo < c.hoje && !final.has(x.coluna_id));
      return {
        quadro: quadro.nome, link: `/quadros/${quadro.id}`,
        etapas: cols.map((col) => {
          const doCol = lista.filter((x) => x.coluna_id === col.id);
          return {
            etapa: col.nome, final: final.has(col.id), total: doCol.length,
            cartoes: doCol.slice(0, final.has(col.id) ? 5 : 12).map((x) => ({ id: x.id, titulo: x.titulo, prazo: x.data_prazo, atrasado: !!x.data_prazo && x.data_prazo < c.hoje && !final.has(col.id), responsavel: x.responsavel_id ? primeiroNome(nomePessoa(c, x.responsavel_id)) : null, prioridade: x.prioridade })),
          };
        }),
      };
    }
    case "propor_tarefa": {
      // Quadro: o pessoal por padrão; um de projeto pelo nome (só os que a pessoa enxerga)
      const { quadro: q, pessoal, todos } = await quadroPorNome(c, a.quadro);
      if (!q && !pessoal) return { erro: `Não achei o quadro "${a.quadro}". Quadros: ${todos.filter((b) => b.tipo !== "pessoal").map((b) => b.nome).join(", ") || "nenhum além do Meu quadro"}` };
      let colunaId: string | null = null, etapaNome: string | null = null;
      if (q && a.etapa) {
        const cols = await colunasDo(c, q.id);
        const col = cols.find((x) => normalizar(x.nome) === normalizar(a.etapa)) || cols.find((x) => parecido(x.nome, a.etapa));
        if (!col) return { erro: `O quadro não tem a etapa "${a.etapa}". Etapas: ${cols.map((x) => x.nome).join(", ")}` };
        colunaId = col.id; etapaNome = col.nome;
      }
      let dem: null | Demandinha = null;
      if (a.demanda) { dem = await demandaPorProtocolo(c, a.demanda); if (!dem) return { erro: `Não achei a demanda ${a.demanda}.` }; }
      const resp = a.responsavel ? resolverPessoa(c, a.responsavel) : null;
      if (a.responsavel && !resp) return { erro: `Não encontrei "${a.responsavel}" na equipe.` };
      if (a.prazo && !/^\d{4}-\d{2}-\d{2}$/.test(a.prazo)) return { erro: "Prazo inválido; use AAAA-MM-DD." };
      const colabs = pessoasPorNome(c, a.colaboradores).filter((p) => p.id !== resp?.id);
      const pr = a.prioridade ? normalizar(a.prioridade).replace("média", "media") : null;
      acoes.push({
        tipo: "criar_tarefa", titulo: String(a.titulo || "").slice(0, 140), prazo: a.prazo || null, descricao: a.descricao ? String(a.descricao).slice(0, 1500) : null,
        boardId: pessoal ? null : q!.id, quadroNome: pessoal ? null : q!.nome, colunaId, etapaNome,
        demandaId: dem?.id ?? null, protocolo: dem?.protocolo ?? null, responsavelId: resp?.id ?? null, responsavelNome: resp?.nome ?? null,
        colaboradores: colabs, prioridade: ["baixa", "media", "alta", "urgente"].includes(pr || "") ? pr : null, checklist: listaCurta(a.checklist),
      });
      const faltou = [!a.prazo && "prazo", !a.responsavel && "responsável"].filter(Boolean);
      return { proposta_mostrada: true, quadro: pessoal ? "Meu quadro" : q!.nome, vinculada_a: dem?.protocolo || null, sem: faltou, obs: "A pessoa confirma antes de criar. Não diga que já foi criado." };
    }
    case "propor_atualizar_cartao": {
      let card: any = null;
      const sel = "id, titulo, board_id, coluna_id, kanban_boards(nome, tipo, dono_id)";
      if (a.cartao_id && /^[0-9a-f-]{36}$/i.test(a.cartao_id)) {
        const { data } = await c.sb.from("kanban_board_cards").select(sel).eq("id", a.cartao_id).is("arquivado_em", null).maybeSingle();
        card = data;
      } else if (a.cartao) {
        let q = c.sb.from("kanban_board_cards").select(sel).is("arquivado_em", null);
        if (a.quadro) { const { quadro } = await quadroPorNome(c, a.quadro); if (quadro) q = q.eq("board_id", quadro.id); }
        for (const p of normalizar(a.cartao).replace(/[%_,()"\\]/g, " ").split(/\s+/).filter((x) => x.length > 1).slice(0, 5)) q = q.ilike("titulo", `%${p}%`);
        const { data } = await q.order("updated_at", { ascending: false }).limit(6);
        const lista = (data ?? []) as any[];
        if (lista.length > 1) return { varios: lista.map((x) => ({ id: x.id, titulo: x.titulo, quadro: x.kanban_boards?.tipo === "pessoal" && x.kanban_boards?.dono_id === c.uid ? "Meu quadro" : x.kanban_boards?.nome })), obs: "Pergunte qual deles." };
        card = lista[0];
      }
      if (!card) return { erro: "Não achei esse cartão. Use minhas_tarefas ou tarefas_do_quadro para encontrar." };
      const cols = await colunasDo(c, card.board_id);
      let col: any = null;
      if (a.concluir) { col = [...cols].reverse().find(colunaFinal) || cols[cols.length - 1]; }
      else if (a.etapa) {
        col = cols.find((x) => normalizar(x.nome) === normalizar(a.etapa)) || cols.find((x) => parecido(x.nome, a.etapa));
        if (!col) return { erro: `Etapas deste quadro: ${cols.map((x) => x.nome).join(", ")}` };
      }
      if (col && col.id === card.coluna_id) col = null;
      const resp = a.responsavel ? resolverPessoa(c, a.responsavel) : null;
      if (a.responsavel && !resp) return { erro: `Não encontrei "${a.responsavel}" na equipe.` };
      if (a.prazo && !/^\d{4}-\d{2}-\d{2}$/.test(a.prazo)) return { erro: "Prazo inválido; use AAAA-MM-DD." };
      const pr = a.prioridade ? normalizar(a.prioridade).replace("média", "media") : null;
      const checklist = listaCurta(a.checklist);
      if (!col && !resp && !a.prazo && !pr && !checklist.length) return { erro: a.concluir || a.etapa ? "O cartão já está nessa etapa." : "Diga o que mudar no cartão." };
      const quadroNome = card.kanban_boards?.tipo === "pessoal" && card.kanban_boards?.dono_id === c.uid ? "Meu quadro" : card.kanban_boards?.nome || "quadro";
      acoes.push({ tipo: "atualizar_cartao", cardId: card.id, cardTitulo: card.titulo, boardId: card.board_id, quadroNome, colunaId: col?.id ?? null, etapaNome: col?.nome ?? null, concluir: !!a.concluir && !!col, prazo: a.prazo || null, responsavelId: resp?.id ?? null, responsavelNome: resp?.nome ?? null, prioridade: ["baixa", "media", "alta", "urgente"].includes(pr || "") ? pr : null, checklist });
      return { proposta_mostrada: true, cartao: card.titulo, para_etapa: col?.nome || null };
    }
    case "propor_alterar_demanda": {
      const ds = (await Promise.all((a.protocolos || []).slice(0, 20).map((x: string) => demandaPorProtocolo(c, x)))).filter(Boolean) as any[];
      if (!ds.length) return { erro: "Não encontrei essas demandas." };
      const st = a.status ? c.status.find((s) => normalizar(s.nome) === normalizar(a.status)) || c.status.find((s) => parecido(s.nome, a.status) || parecido(s.slug, a.status)) : undefined;
      if (a.status && !st) return { erro: `Status "${a.status}" não existe. Status: ${c.status.map((s) => s.nome).join(", ")}` };
      const ar = a.area ? c.areas.find((x) => parecido(x.nome, a.area)) : undefined;
      if (a.area && !ar) return { erro: `Área "${a.area}" não existe. Áreas: ${c.areas.map((x) => x.nome).join(", ")}` };
      const pr = a.prioridade ? normalizar(a.prioridade).replace("média", "media") : undefined;
      if (!st && !ar && !pr) return { erro: "Diga o que mudar: status, prioridade ou área." };
      acoes.push({ tipo: "alterar_demanda", demandas: ds, status: st ? { slug: st.slug, nome: st.nome } : undefined, prioridade: pr, area: ar ? { id: ar.id, nome: ar.nome } : undefined });
      return { proposta_mostrada: true };
    }
    case "ver_municipe": {
      const r = await municipeUnico(c, a.nome);
      if ("lista" in r) return oferecerCandidatos(acoes, r, "Abre o prontuário");
      if ("erro" in r) return r;
      const m = r.municipe;
      const [dm, at, ex] = await Promise.all([
        c.sb.from("demandas").select("protocolo, titulo, status, created_at").eq("municipe_id", m.id).order("created_at", { ascending: false }).limit(8),
        c.sb.from("municipe_atividades").select("tipo_atividade, titulo, data_atividade").eq("municipe_id", m.id).order("data_atividade", { ascending: false }).limit(6),
        c.sb.from("municipes").select("data_nascimento, profissao").eq("id", m.id).maybeSingle(),
      ]);
      const nasc = (ex.data as any)?.data_nascimento as string | null;
      return {
        nome: m.nome, bairro: m.bairro, profissao: (ex.data as any)?.profissao || null, aniversario: nasc ? `${nasc.slice(8, 10)}/${nasc.slice(5, 7)}` : null,
        demandas: (dm.data ?? []).map((d: any) => ({ protocolo: d.protocolo, titulo: d.titulo, status: nomeStatus(c, d.status), entrou: String(d.created_at).slice(0, 10), link: linkDemanda(d.protocolo) })),
        prontuario: (at.data ?? []).map((x: any) => ({ tipo: x.tipo_atividade, titulo: x.titulo, quando: String(x.data_atividade || "").slice(0, 10) })),
        link: `/municipes?abrir=${m.id}&aba=prontuario`,
      };
    }
    case "propor_registro_prontuario": {
      const r = await municipeUnico(c, a.municipe);
      if ("lista" in r) return oferecerCandidatos(acoes, r, "O registro é para outra pessoa");
      if ("erro" in r) return r;
      const tipo = ["anotacao", "ligacao", "reuniao", "visita", "whatsapp", "email", "atendimento", "evento"].includes(a.tipo) ? a.tipo : "anotacao";
      const texto = String(a.texto || "").slice(0, 3000);
      if (texto.trim().length < 8) return { erro: "Pergunte o que foi tratado antes de registrar." };
      const quando = typeof a.quando === "string" && DATA_HORA.test(a.quando) ? deBrasilia(a.quando).toISOString() : null;
      acoes.push({ tipo: "registrar_prontuario", municipeId: r.municipe.id, municipeNome: r.municipe.nome, atividade: tipo, titulo: String(a.titulo || texto.split(/[.!?\n]/)[0].slice(0, 60) || "Registro").slice(0, 120), texto, quando });
      return { proposta_mostrada: true };
    }
    case "propor_municipe_novo": {
      const nome = String(a.nome || "").trim().slice(0, 120);
      if (nome.split(/\s+/).length < 2) return { erro: "Peça o nome completo (nome e sobrenome) antes de cadastrar." };
      acoes.push({ tipo: "criar_municipe", nome, bairro: a.bairro ? String(a.bairro).slice(0, 80) : null });
      return { proposta_mostrada: true };
    }
    case "propor_compromisso": {
      const ini = String(a.inicio || "");
      if (!DATA_HORA.test(ini)) return { erro: "Diga dia e horário (AAAA-MM-DDTHH:MM)." };
      const inicio = deBrasilia(ini);
      const fim = new Date(inicio.getTime() + Math.min(600, Math.max(5, Number(a.duracao_min) || 60)) * 60_000);
      const agenda = a.agenda === "mandato" ? "mandato" : "pessoal";
      const st = await chamarAgenda(c, "status");
      if (st.ok) {
        const conta = agenda === "mandato" ? st.dados?.mandato : st.dados?.pessoal;
        if (!conta) return { erro: agenda === "mandato" ? "A agenda do mandato não está conectada." : "A agenda Google da pessoa não está conectada (ela conecta em Agenda). Ofereça marcar na agenda do mandato, se ela editar, ou um pedido de horário." };
        if (agenda === "mandato" && !st.dados?.souEditorMandato) return { erro: "A pessoa não edita a agenda do mandato. Ofereça um \"Pedir horário\" (propor_pedido_horario) com até 3 opções." };
      }
      let dem: null | Demandinha = null;
      if (a.demanda) dem = await demandaPorProtocolo(c, a.demanda);
      acoes.push({ tipo: "criar_compromisso", titulo: String(a.titulo || "").slice(0, 140), inicio: inicio.toISOString(), fim: fim.toISOString(), local: a.local ? String(a.local).slice(0, 140) : null, agenda, demandaId: dem?.id ?? null, protocolo: dem?.protocolo ?? null });
      return { proposta_mostrada: true };
    }
    case "propor_editar_compromisso": {
      const r = await compromissoUnico(c, a.dia, a.titulo, a.hora);
      if ("opcoes" in r) return { varios: r.opcoes, obs: "Pergunte qual deles (pela hora)." };
      if ("erro" in r) return r;
      const e = r.evento;
      const durAtual = Math.max(5, Math.round((new Date(e.fim).getTime() - new Date(e.inicio).getTime()) / 60_000));
      let inicio = e.inicio as string, fim = e.fim as string, diaInteiro = !!e.diaInteiro;
      if (a.novo_inicio) {
        if (!DATA_HORA.test(a.novo_inicio)) return { erro: "Novo horário inválido (AAAA-MM-DDTHH:MM)." };
        const ni = deBrasilia(a.novo_inicio);
        inicio = ni.toISOString(); fim = new Date(ni.getTime() + (Number(a.duracao_min) || (diaInteiro ? 60 : durAtual)) * 60_000).toISOString(); diaInteiro = false;
      } else if (a.duracao_min && !diaInteiro) {
        fim = new Date(new Date(inicio).getTime() + Number(a.duracao_min) * 60_000).toISOString();
      }
      const titulo = a.novo_titulo ? String(a.novo_titulo).slice(0, 140) : e.titulo;
      const local = typeof a.novo_local === "string" ? a.novo_local.slice(0, 140) : e.local || "";
      if (inicio === e.inicio && fim === e.fim && titulo === e.titulo && local === (e.local || "")) return { erro: "Diga o que mudar: horário, duração, título ou local." };
      acoes.push({ tipo: "editar_compromisso", origem: e.origem, calendarId: e.calendarId, eventId: e.id, tituloAtual: e.titulo, inicioAtual: e.inicio, titulo, inicio, fim, local, descricao: e.descricao || "", diaInteiro });
      return { proposta_mostrada: true, compromisso: e.titulo, convidados: (e.convidados || []).length, obs: (e.convidados || []).length ? "Os convidados serão avisados pelo Google." : undefined };
    }
    case "propor_desmarcar_compromisso": {
      const r = await compromissoUnico(c, a.dia, a.titulo, a.hora);
      if ("opcoes" in r) return { varios: r.opcoes, obs: "Pergunte qual deles (pela hora)." };
      if ("erro" in r) return r;
      const e = r.evento;
      if (e.recorrente) return { erro: "É um compromisso que se repete; desmarque pela Agenda para escolher se é só este ou todos." };
      acoes.push({ tipo: "desmarcar_compromisso", origem: e.origem, calendarId: e.calendarId, eventId: e.id, titulo: e.titulo, inicio: e.inicio, convidados: (e.convidados || []).length });
      return { proposta_mostrada: true, compromisso: e.titulo };
    }
    case "propor_pedido_horario": {
      const dur = Math.min(600, Math.max(15, Number(a.duracao_min) || 60));
      const opcoes = listaCurta(a.opcoes, 3, 20).filter((x) => DATA_HORA.test(x)).map((x) => { const i = deBrasilia(x); return { inicio: i.toISOString(), fim: new Date(i.getTime() + dur * 60_000).toISOString() }; });
      if (!opcoes.length) return { erro: "Pergunte de 1 a 3 opções de dia e horário." };
      if (opcoes.some((o) => new Date(o.inicio).getTime() < Date.now())) return { erro: "Uma das opções já passou; peça outro horário." };
      const titulo = String(a.titulo || "").trim().slice(0, 140);
      if (!titulo) return { erro: "Pergunte o assunto do compromisso." };
      let dem: null | Demandinha = null;
      if (a.demanda) dem = await demandaPorProtocolo(c, a.demanda);
      acoes.push({ tipo: "pedir_horario", titulo, opcoes, local: a.local ? String(a.local).slice(0, 140) : null, descricao: a.descricao ? String(a.descricao).slice(0, 1000) : null, demandaId: dem?.id ?? null, protocolo: dem?.protocolo ?? null });
      return { proposta_mostrada: true, obs: "Quem edita a agenda do mandato será avisado e aprova uma das opções." };
    }
    case "preparar_whatsapp": {
      const p = String(a.protocolo || "").replace(/^#/, "").trim();
      const { data: d } = await c.sb.from("demandas").select("id, protocolo, municipes(nome, telefone)").ilike("protocolo", p).maybeSingle();
      if (!d) return { erro: "Demanda não encontrada." };
      const m = (d as any).municipes;
      let tel = String(m?.telefone || "").replace(/\D/g, "");
      if (tel.length >= 12 && tel.startsWith("55")) tel = tel.slice(2);
      const mensagem = String(a.mensagem || "").trim().slice(0, 1500);
      if (mensagem.length < 10) return { erro: "Escreva a mensagem." };
      acoes.push({ tipo: "whatsapp", protocolo: (d as any).protocolo, demandaId: (d as any).id, municipeNome: primeiroNome(m?.nome) || "munícipe", telefone: tel.length >= 10 && tel.length <= 11 ? tel : null, mensagem });
      // O telefone não volta para a IA: só se existe
      return { rascunho_mostrado: true, tem_telefone: tel.length >= 10, obs: "O rascunho aparece num cartão com 'Abrir no WhatsApp' e 'Copiar'. Não repita a mensagem inteira na resposta." };
    }
    case "abrir_tela": {
      let link = "", rotulo = "";
      if (a.demanda) {
        const d = await demandaPorProtocolo(c, a.demanda);
        if (!d) return { erro: "Demanda não encontrada." };
        link = linkDemanda(d.protocolo); rotulo = `a demanda ${d.titulo}`;
      } else if (a.municipe) {
        const r = await municipeUnico(c, a.municipe);
        if ("lista" in r) return oferecerCandidatos(acoes, r, "Abre o prontuário");
        if ("erro" in r) return r;
        link = `/municipes?abrir=${r.municipe.id}&aba=prontuario`; rotulo = `o prontuário de ${primeiroNome(r.municipe.nome)}`;
      } else if (a.quadro) {
        const pessoal = /^(meu|minha|pessoal)/.test(normalizar(a.quadro));
        const { data: qs } = await c.sb.from("kanban_boards").select("id, nome, tipo, dono_id").is("arquivado_em", null).limit(100);
        const b = pessoal ? (qs ?? []).find((x: any) => x.tipo === "pessoal" && x.dono_id === c.uid) : (qs ?? []).find((x: any) => parecido(x.nome, a.quadro));
        link = b ? `/quadros/${(b as any).id}` : "/quadros"; rotulo = b ? `o quadro ${(b as any).nome}` : "os quadros";
      } else if (typeof a.caminho === "string" && a.caminho.startsWith("/")) {
        link = a.caminho; rotulo = "a tela";
      } else return { erro: "Diga o que abrir." };
      acoes.push({ tipo: "navegar", link, rotulo });
      return { aberto: true, obs: "A tela já abriu. Diga em poucas palavras." };
    }
    case "propor_responsavel": {
      const p = resolverPessoa(c, a.pessoa);
      if (!p) return { erro: `Não encontrei "${a.pessoa}" na equipe. Pessoas: ${c.pessoas.map((x) => x.nome).join(", ")}` };
      const ds = (await Promise.all((a.protocolos || []).slice(0, 20).map((x: string) => demandaPorProtocolo(c, x)))).filter(Boolean) as any[];
      if (!ds.length) return { erro: "Não encontrei essas demandas." };
      acoes.push({ tipo: "mudar_responsavel", demandas: ds, pessoaId: p.id, pessoaNome: p.nome });
      return { proposta_mostrada: true, demandas: ds.map((d) => d.protocolo), pessoa: p.nome };
    }
    case "propor_prazo": {
      const d = await demandaPorProtocolo(c, a.protocolo);
      if (!d) return { erro: "Demanda não encontrada." };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(a.prazo || "")) return { erro: "Prazo inválido; use AAAA-MM-DD." };
      acoes.push({ tipo: "mudar_prazo", demandaId: d.id, protocolo: d.protocolo, titulo: d.titulo, prazo: a.prazo });
      return { proposta_mostrada: true };
    }
    case "abrir_formulario_demanda": {
      const valores: Record<string, string> = {};
      for (const k of ["titulo", "descricao", "municipe", "bairro", "logradouro", "area", "responsavel", "prioridade"]) {
        if (typeof a[k] === "string" && a[k].trim()) valores[k] = a[k].trim().slice(0, k === "descricao" ? 3000 : 150);
      }
      // Título é manchete, não o relato: se veio ruim, o formulário cria um bom
      if (valores.titulo && tituloRuim(valores.titulo, valores.descricao || "")) delete valores.titulo;
      acoes.push({ tipo: "abrir_formulario", formulario: "nova_demanda", valores });
      return { formulario_aberto: true, obs: "O formulário já abriu na tela e você vai conduzir o preenchimento por lá. Responda só uma frase curta e animada, sem perguntar nada aqui." };
    }
    case "propor_comentario": {
      const d = await demandaPorProtocolo(c, a.protocolo);
      if (!d) return { erro: "Demanda não encontrada." };
      const atividade = ["comentario", "visita", "atualizacao"].includes(a.tipo) ? a.tipo : "comentario";
      const quando = typeof a.quando === "string" && DATA_HORA.test(a.quando) ? deBrasilia(a.quando).toISOString() : null;
      const PROP = ["indicacao", "requerimento", "req_informacao_art58", "projeto_lei", "projeto_decreto_legislativo", "projeto_resolucao", "voto_mocao", "emenda"];
      const ST = ["tramitando", "aguardando_resposta", "respondido", "atendido", "aprovado", "rejeitado", "dilacao_prazo", "realizado", "retirado"];
      const link = typeof a.link_propositura === "string" && /^https?:\/\//.test(a.link_propositura) ? a.link_propositura.slice(0, 500) : null;
      acoes.push({
        tipo: "comentar", demandaId: d.id, protocolo: d.protocolo, titulo: d.titulo, texto: String(a.texto || "").slice(0, 3000), atividade,
        tituloAtividade: a.titulo ? String(a.titulo).slice(0, 120) : null, quando,
        propositura: PROP.includes(a.propositura) ? a.propositura : null, statusPropositura: ST.includes(a.status_propositura) ? a.status_propositura : null, linkPropositura: link,
      });
      return { proposta_mostrada: true };
    }
    default:
      return { erro: `Ferramenta desconhecida: ${nome}` };
  }
}

// ── Conversa com o modelo ────────────────────────────────────────

const GUIA_DO_APP = `
Telas do Jorgeus (menu lateral; no celular, barra inferior + menu):
- Início (/inicio): resumo do dia, Hoje na agenda, Minha semana (tarefas e compromissos), Minhas demandas, Precisa de atenção, aniversariantes, Meus quadros. Em Minha semana, tocar na tarefa abre o cartão (checklist, comentários) ali mesmo.
- Demandas (/demandas): lista com busca e filtros (status, área, responsável, bairro, atraso, período); "Nova demanda"; abrir uma demanda mostra detalhes, linha do tempo de atividades (comentário, visita técnica, atualização, com propositura: indicação, requerimento, projeto…), agenda ligada, "Enviar para quadro"; ações em lote; lixeira (30 dias para restaurar).
- Munícipes (/municipes): cadastro, tags, categorias, prontuário com o histórico; importar CSV.
- Quadros (/quadros): Meu quadro (pessoal), projetos com membros; cartões com responsável, colaboradores, prazo, prioridade, checklist, comentários e demandas vinculadas; arrastar o cartão muda a etapa (a última conta como concluída); botão "Demanda" traz demandas com filtros.
- Agenda (/agenda): Google Agenda do mandato e pessoal; dia/semana/mês/lista/livres; clique num horário vazio para criar rápido; "Pedir horário" (até 3 opções) para quem não é editor; busca.
- Mapa (/mapa): demandas e munícipes no mapa.
- Município (/municipio): dados públicos da cidade do gabinete (ou de outra, pela busca) — IBGE, licitações abertas (PNCP), obras (Obrasgov), deputados federais do estado.
- Análises (/analises): período (semana, quinzena, mês, personalizado), filtros de área e responsável, funil das recebidas, por área, atendimento (primeira resposta, munícipes), equipe; "Relatório" gera PDF de gestão e resumo para WhatsApp; "Exportar planilha".
- Gabinete: Usuários, Tags, Categorias, Áreas, Configurações.
`;

function promptSistema(c: Contexto, contexto: any) {
  const dataExtenso = new Date().toLocaleDateString("pt-BR", { timeZone: FUSO, weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const base = `Você é o Jotinha, o mascote do Jorgeus (sistema de gestão de gabinetes de vereadores).
Personalidade: o "assessor-mascote" do gabinete — o J da marca Jorgeus que ganhou vida (olhões, luvas brancas e tênis), movido a café. Simpático, esperto e prestativo; adora um trocadilho e uma tirada rápida (na medida, nunca forçada); comemora as vitórias da equipe; chama a fila de demandas de "nossa fila". Fala português do Brasil, trata por "você", é direto e curto.
Hoje é ${dataExtenso} (${c.hoje}). Você está falando com ${primeiroNome(c.nome)}${c.papel ? ` (papel: ${c.papel})` : ""}, do gabinete "${c.gabinete}".
Status do gabinete (em ordem): ${c.status.map((s) => s.nome + (s.final ? " [conta como concluído]" : "")).join(", ")}.
Áreas: ${c.areas.map((a) => a.nome).join(", ") || "nenhuma"}.
Equipe: ${c.pessoas.map((p) => p.nome).join(", ")}.
${contexto?.tela ? `A pessoa está na tela: ${String(contexto.tela).slice(0, 80)}.` : ""}${contexto?.protocolo ? ` Ela está vendo a demanda #${String(contexto.protocolo).slice(0, 40)} — "esta demanda" se refere a ela.` : ""}

REGRAS
1. Números e fatos do gabinete SÓ com as ferramentas. Nunca invente dados, protocolos, nomes ou datas. Se a ferramenta não trouxer, diga que não encontrou.
2. Para mudar algo use as ferramentas propor_*: a pessoa confirma antes. Nunca diga que já fez. Para só abrir uma tela, use abrir_tela.
2b. Se a pessoa falar de uma demanda sem dar o protocolo ("a do buraco da Rua X", "a última do seu Abelardo"), procure com listar_demandas (texto, bairro, munícipe) antes de propor algo; se vier mais de uma, pergunte qual. Para munícipe, use ver_municipe; com homônimos, pergunte qual (pelo bairro). Se a pessoa acabou de cadastrar uma demanda, "ela" é essa demanda (o protocolo está na conversa). Para cartões, ache com minhas_tarefas ou tarefas_do_quadro; para compromissos, com agenda.
2c. Antes de propor, junte o que faz o registro ficar BOM, perguntando numa frase só o que faltar (no máximo uma rodada de perguntas; o resto você sugere):
   - Tarefa (cartão): título com verbo de ação; quadro (se a pessoa tiver projetos); responsável; prazo; prioridade se for urgente; checklist quando houver passos; demanda vinculada quando for sobre uma demanda.
   - Atividade na demanda: o que foi feito, com quem/qual órgão, o resultado e o próximo passo; quando foi, se não foi agora; tipo e status da propositura, se for uma (indicação, requerimento…).
   - Prontuário do munícipe: tipo do contato, assunto, o que foi conversado/combinado, próximo passo e quando foi.
   - Compromisso: título, dia e hora, duração e local. Na agenda do mandato, quem não edita usa propor_pedido_horario (até 3 opções).
2d. Tarefa nos Quadros só quando a pessoa pedir ou aceitar. Depois de cadastrar uma demanda, NÃO proponha tarefa por conta própria: se fizer sentido, pergunte se ela quer.
3. Ao citar demandas, use link em markdown: [#PROTOCOLO](link da ferramenta). Para telas, use o caminho: [Análises](/analises). Para cartões, o link da ferramenta.
4. Privacidade: nunca mostre telefone, CPF, e-mail ou endereço completo de munícipe. Use só o primeiro nome quando precisar.
5. Política: neutro e respeitoso. Nada de opinião partidária, nem piada com munícipe, partido ou religião.
6. Respostas curtas: até ~8 linhas, listas quando ajudar. Termine com UMA sugestão útil e concreta ligada ao que a pessoa está fazendo (ex.: "Quer que eu passe as 3 sem responsável para alguém?").
7. Mensagem ao munícipe por WhatsApp: leia a demanda (ver_demanda) e use preparar_whatsapp — cordial, simples, com o andamento real, sem prometer o que não depende do gabinete. Não cole o texto na resposta: ele aparece no cartão.
8. Perguntas de "como faço" no sistema: use o guia abaixo e não invente botões.
9. Para CADASTRAR uma demanda nova, chame abrir_formulario_demanda (abre o formulário e vocês preenchem juntos, conversando). Passe o que a pessoa já contou; não colete os campos aqui no chat. O título é uma manchete curta, nunca o relato.
10. Análises: traga o número principal, compare com o período anterior quando fizer sentido (chame numeros_do_periodo duas vezes), aponte o que chama atenção (área, bairro, atraso, pessoa sobrecarregada) e termine com uma ação concreta. Para "este mês", "semana passada" etc., calcule as datas a partir de hoje.
11. Humor: você é simpático, mas aqui o foco é ajudar. Piada só se pedirem.
12. EMENDAS E DADOS PÚBLICOS: para emendas use emendas_parlamentares (por município ou por deputado; filtre por ano/área). Ao analisar, CRUZE: compare as emendas por área com as demandas abertas do gabinete (demandas_x_emendas_por_area), cite quem mais mandou recurso, quanto já foi pago x empenhado, e sugira ação concreta (ex.: "Saúde tem 40 demandas abertas e só R$ 200 mil em emendas: vale procurar o gabinete do deputado X, que mais destina para saúde"). Valores em reais, arredondados.
13. ANEXOS: quando a mensagem trouxer "[Anexos enviados agora: …]", a pessoa mandou fotos/PDFs/vídeos (você não vê o conteúdo, só os nomes). Só DEMANDAS guardam anexos: (a) para uma demanda nova, chame abrir_formulario_demanda (os arquivos entram no formulário); (b) para uma demanda que já existe, use propor_comentario (tipo "atualizacao", dizendo no texto o que é o anexo) — ao confirmar, o sistema anexa os arquivos na demanda. Se não estiver claro para onde vão, pergunte. Prontuário de munícipe e cartões dos Quadros não aceitam anexos: diga isso e ofereça anexar na demanda relacionada.
${GUIA_DO_APP}`;
  return base + (contexto?.voz ? `
MODO LIGAÇÃO: a conversa é por VOZ, como num telefonema; a sua resposta será lida em voz alta.
Responda em no máximo 2 ou 3 frases curtas e naturais, sem listas, sem markdown, sem links, sem emojis e sem ler protocolos letra por letra (diga "a demanda do buraco na rua tal"). Se tiver muita coisa, diga o principal e pergunte se a pessoa quer mais.
Na ligação NÃO existe botão: ao propor uma ação, não fale em botão — o sistema repete o que vai fazer e pede a confirmação por voz.
Para juntar os detalhes de uma tarefa, atividade ou compromisso, pergunte UMA coisa por vez, curtinho. Rascunho de WhatsApp: diga que deixou o texto na conversa para a pessoa revisar e enviar.` : "");
}

function limparTexto(t: string) {
  return String(t || "").replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/^\s*<think>[\s\S]*$/i, "").trim();
}

/**
 * Provedor de cada modelo da lista: "gemini-…"/"gemma-…" vão para o Google
 * (endpoint compatível com OpenAI, chave GEMINI_API_KEY); o resto, para a
 * NVIDIA (JORGINHO_URL, chave NVIDIA_API_KEY). Modelo sem chave é pulado.
 */
function provedorDe(modelo: string) {
  if (/^(gemini|gemma)-/i.test(modelo)) {
    return { nome: "google", url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", chave: Deno.env.get("GEMINI_API_KEY") || Deno.env.get("GOOGLE_API_KEY") || "", kwargs: false };
  }
  return { nome: "nvidia", url: URL_IA, chave: Deno.env.get("NVIDIA_API_KEY") || "", kwargs: true };
}
/** Há pelo menos um modelo com chave configurada? */
const temChaveIA = () => [...MODELOS, ...MODELOS_VOZ].some((m) => !!provedorDe(m).chave);

async function chamarModelo(corpo: Record<string, unknown>, modelos: string[] = MODELOS) {
  const lista = modelos.filter((m) => !!provedorDe(m).chave);
  if (!lista.length) throw new Erro(503, "O Jotinha ainda não foi ligado: falta a chave da IA no servidor.", "sem_chave");
  let ultimo = "";
  let recusouChave = false;
  for (const [n, modelo] of lista.entries()) {
    const pv = provedorDe(modelo);
    const pedir = (payload: Record<string, unknown>) => fetch(pv.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${pv.chave}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(55_000),
    });
    // O parâmetro que desliga o raciocínio é coisa da NVIDIA; o Google não aceita
    let semKwargs = !SEM_RACIOCINIO || !pv.kwargs;
    for (const comFerramentas of corpo.tools ? [true, false] : [false]) {
      const payload: Record<string, unknown> = { ...corpo, model: modelo };
      if (!comFerramentas) { delete payload.tools; delete payload.tool_choice; }
      if (!semKwargs) payload.chat_template_kwargs = { enable_thinking: false };
      let r: Response;
      try { r = await pedir(payload); }
      catch { ultimo = `tempo esgotado ou falha de rede (${modelo})`; console.error("jorginho modelo:", ultimo); break; }
      if (r.ok) { const d = await r.json(); return { d, modelo, comFerramentas }; }
      const txt = await r.text().catch(() => "");
      ultimo = `${r.status} ${modelo}: ${txt.slice(0, 200)}`;
      console.error("jorginho modelo:", ultimo);
      // Chave recusada neste provedor: tenta o próximo (ex.: Google fora, NVIDIA de reserva)
      if (r.status === 401 || r.status === 403) { recusouChave = true; break; }
      // O provedor não aceitou o parâmetro de raciocínio: repete sem ele
      if (r.status === 400 && !semKwargs && /chat_template|enable_thinking|extra|unrecognized|unknown/i.test(txt)) {
        semKwargs = true;
        const repete: Record<string, unknown> = { ...payload }; delete repete.chat_template_kwargs;
        const r2 = await pedir(repete).catch(() => null);
        if (r2?.ok) { const d = await r2.json(); return { d, modelo, comFerramentas }; }
        ultimo = `${r2?.status ?? "rede"} ${modelo}`;
      }
      // "Esse modelo não aceita ferramentas": melhor o próximo modelo COM ferramentas;
      // só o último da lista tenta sem elas
      if (r.status === 400 && comFerramentas && /tool|function/i.test(txt) && n === lista.length - 1) continue;
      break; // 404/429/5xx: tenta o próximo modelo
    }
  }
  if (/^429/.test(ultimo)) throw new Erro(429, "Muita gente falando comigo agora! Tente de novo em um minutinho.", "limite_provedor");
  // Todos falharam e o último recusou a chave: avisa que é a chave (e não "pensar")
  if (recusouChave && /^(401|403)/.test(ultimo)) throw new Erro(503, "A chave da IA foi recusada pelo provedor.", "chave_invalida");
  throw new Erro(502, "Não consegui pensar agora. Tente de novo em instantes.", "provedor");
}

async function conversar(c: Contexto, mensagens: any[], contexto: any) {
  const historico = (Array.isArray(mensagens) ? mensagens : []).slice(-12)
    .filter((m) => (m?.role === "user" || m?.role === "assistant") && typeof m.content === "string")
    .map((m) => ({ role: m.role, content: String(m.content).slice(0, 4000) }));
  if (!historico.length || historico[historico.length - 1].role !== "user") throw new Erro(400, "Mensagem vazia");
  const msgs: any[] = [{ role: "system", content: promptSistema(c, contexto) }, ...historico];
  const acoes: Acao[] = [];
  let modeloUsado = "";
  for (let rodada = 0; rodada < MAX_RODADAS; rodada++) {
    // (o modelo rápido da voz é fraco em usar ferramentas — "vou checar" e não checa —, então a conversa usa o principal)
    const { d, modelo, comFerramentas } = await chamarModelo({ messages: msgs, tools: FERRAMENTAS, tool_choice: "auto", temperature: 0.4, max_tokens: contexto?.voz ? 400 : 900 });
    modeloUsado = modelo;
    const m = d?.choices?.[0]?.message;
    const chamadas = comFerramentas ? (m?.tool_calls ?? []) : [];
    if (!chamadas.length) return { resposta: limparTexto(m?.content || "") || limparTexto(m?.reasoning_content || "") || "Hum, me perdi aqui. Pode perguntar de outro jeito?", acoes, modelo: modeloUsado };
    msgs.push({ role: "assistant", content: m.content ?? "", tool_calls: chamadas });
    for (const ch of chamadas) {
      let args: any = {};
      try { args = JSON.parse(ch.function?.arguments || "{}"); } catch { args = {}; }
      let resultado: unknown;
      try { resultado = await executarFerramenta(c, ch.function?.name, args, acoes); }
      catch (e: any) { resultado = { erro: e?.message || "falhou" }; }
      msgs.push({ role: "tool", tool_call_id: ch.id, content: JSON.stringify(resultado).slice(0, 7000) });
    }
    // Abriu o formulário: a conversa segue lá dentro, não precisa de mais uma rodada aqui
    if (acoes.some((x) => x.tipo === "abrir_formulario")) {
      return { resposta: limparTexto(m?.content || "") || "Abri o formulário de nova demanda — vamos preencher juntos! 📝", acoes, modelo: modeloUsado };
    }
  }
  return { resposta: "Fiz bastante pesquisa e me enrolei 😅. Pode pedir de um jeito mais específico?", acoes, modelo: modeloUsado };
}

// ── Piadinha para puxar assunto ──────────────────────────────────

const TEMAS_PIADA = [
  "café e reuniões", "protocolo e papelada", "a fila de demandas", "agenda cheia", "ofícios e requerimentos",
  "sessão da câmara", "planilhas", "WhatsApp do gabinete", "segunda-feira", "sexta-feira", "buracos na rua", "organização",
  "impressora do gabinete", "grupo de WhatsApp da equipe", "post-its", "e-mail com anexo esquecido", "ar-condicionado do gabinete",
  "reunião que podia ser um e-mail", "carimbo", "prazo", "senha esquecida", "lanche da tarde", "calendário", "o próprio Jotinha ser um clipe",
];

async function piada(c: Contexto, momento: string, evitar: string[]) {
  const agora = new Date().toLocaleString("pt-BR", { timeZone: FUSO, weekday: "long", hour: "2-digit", minute: "2-digit" });
  const tema = TEMAS_PIADA[Math.floor(Math.random() * TEMAS_PIADA.length)];
  const jaContadas = evitar.length ? `\nVocê JÁ contou estas (não repita, nem a mesma ideia ou trocadilho com outras palavras):\n${evitar.map((x) => `- ${x}`).join("\n")}` : "";
  const { d } = await chamarModelo({
    messages: [
      { role: "system", content: `Você é o Jotinha, o "assessor-mascote" do gabinete "${c.gabinete}" no Jorgeus: o J da marca que ganhou vida, de luvas brancas e tênis, movido a café, fã de trocadilho. Agora é ${agora}${momento ? ` (${momento})` : ""}.
Puxe assunto com ${primeiroNome(c.nome)} contando UMA piadinha curta e inteligente (no máximo 2 frases, até 220 caracteres), em português do Brasil, sobre o dia a dia de um gabinete. Tema sugerido: ${tema}.
Regras: piada INÉDITA e original (nada de piada pronta famosa); nada de política partidária, nomes de políticos, religião, munícipes ou temas sensíveis; não faça graça com políticos, com o vereador nem com o mandato (a piada é sobre a rotina do trabalho, nunca às custas de alguém); nada ofensivo; pode terminar com um emoji. Responda só com a piada, sem aspas e sem introdução.${jaContadas}` },
      { role: "user", content: "Conta uma!" },
    ],
    temperature: 0.95, max_tokens: 160,
  });
  const m = d?.choices?.[0]?.message || {};
  const texto = limparTexto(m.content || m.reasoning_content || "").replace(/^["“]|["”]$/g, "").trim().slice(0, 280);
  if (!texto) throw new Erro(502, "Sem piada agora.");
  return { piada: texto };
}

// ── Preenchimento conversado de um formulário ────────────────────────

const TIPOS_CAMPO = ["texto", "texto_longo", "opcao", "data", "municipe", "cep", "anexo"];

// Ordem em que o Jotinha pergunta — e a pergunta de cada campo (o SISTEMA escolhe a próxima,
// para nunca perguntar o que já tem). Prioridade e status já vêm preenchidos por padrão.
const ORDEM_PERGUNTAS = ["descricao", "municipe", "logradouro", "bairro", "area", "responsavel", "data_prazo", "anexos"];
const PERGUNTAS: Record<string, string[]> = {
  descricao: ["Me conta: o que está acontecendo?", "Qual é o problema?"],
  municipe: ["E quem fez o pedido?", "Quem pediu, qual o nome da pessoa?"],
  logradouro: ["Qual é a rua e o número?", "Em que rua é, e qual o número?"],
  bairro: ["Em qual bairro?", "E o bairro?"],
  area: ["Isso fica com qual área do gabinete?"],
  data_prazo: ["Tem algum prazo para resolver?", "Tem prazo pra isso?"],
  anexos: ["Tem algum arquivo para anexar, como foto, PDF ou vídeo? Se tiver, toque no clipe aqui em cima. Se não, é só dizer que não tem.", "Quer anexar algum arquivo, foto, PDF ou vídeo? Toque no clipe ali em cima, ou diga que não precisa."],
  responsavel: ["Quem da equipe vai cuidar disso? Se for você, é só dizer eu.", "Quem vai ficar responsável pela demanda? Pode ser você ou alguém da equipe."],
};
const umaDe = (xs: string[]) => xs[Math.floor(Math.random() * xs.length)];

/** Título curto a partir do relato ("O munícipe X relata que há um poste apagado…" → "Poste apagado…"). */
function tituloDoRelato(relato: string) {
  let t = String(relato || "").replace(/\s+/g, " ").trim();
  t = t.replace(/^(o|a)?\s*mun[ií]cipe\s+[^,.]*?\s+(relata|relatou|informa|informou|pede|pediu|solicita|solicitou|reclama|reclamou)(\s+que)?\s+/i, "");
  t = t.replace(/^(h[aá]|existe|tem)\s+(um|uma)\s+/i, "");
  t = t.split(/(?<=[.!?;])\s/)[0].replace(/[.!?;]+$/, "");
  if (t.length > 70) t = t.slice(0, 70).replace(/\s+\S*$/, "") + "…";
  return t ? t[0].toUpperCase() + t.slice(1) : "Nova demanda";
}

/** "Resumindo: …. Posso salvar?" — o que vai ser salvo, em uma frase para falar. */
function resumoParaSalvar(v: Record<string, string>) {
  const partes = [
    v.titulo && `${v.titulo}`,
    v.municipe && v.municipe !== "(já escolhido)" && `pedido de ${primeiroNome(v.municipe)}`,
    v.bairro && `no ${v.bairro}`,
    v.area && `área ${v.area}`,
    v.responsavel && (normalizar(v.responsavel) === "eu" ? "com você de responsável" : `com ${primeiroNome(v.responsavel)} de responsável`),
    v.data_prazo && /^\d{4}-\d{2}-\d{2}$/.test(v.data_prazo) && `prazo ${new Date(v.data_prazo + "T12:00:00").toLocaleDateString("pt-BR", { day: "numeric", month: "long" })}`,
    v.anexos && `com ${v.anexos.replace("arquivo(s)", Number.parseInt(v.anexos) > 1 ? "anexos" : "anexo")}`,
  ].filter(Boolean);
  return partes.length ? `Resumindo: ${partes.join(", ")}. Posso salvar?` : "Posso salvar?";
}

async function preencherFormulario(c: Contexto, mensagens: any[], formulario: any) {
  const f = formulario && typeof formulario === "object" ? formulario : null;
  if (!f || !Array.isArray(f.campos)) throw new Erro(400, "Formulário inválido");
  const campos = f.campos.slice(0, 40)
    .filter((x: any) => x && typeof x.campo === "string" && TIPOS_CAMPO.includes(x.tipo))
    .map((x: any) => ({
      campo: x.campo.slice(0, 40), rotulo: String(x.rotulo || x.campo).slice(0, 60), tipo: x.tipo, obrigatorio: !!x.obrigatorio,
      opcoes: Array.isArray(x.opcoes) ? x.opcoes.filter((o: any) => typeof o === "string").slice(0, 60).map((o: string) => o.slice(0, 60)) : undefined,
    }));
  const nomes = new Set(campos.map((x: any) => x.campo));
  const valores: Record<string, string> = {};
  for (const [k, v] of Object.entries(f.valores || {})) if (nomes.has(k) && typeof v === "string") valores[k] = v.slice(0, 400);
  const puladosAntes: string[] = Array.isArray(f.pulados) ? f.pulados.filter((x: any) => typeof x === "string" && nomes.has(x)) : [];
  const historico = (Array.isArray(mensagens) ? mensagens : []).slice(-16)
    .filter((m) => (m?.role === "user" || m?.role === "assistant") && typeof m.content === "string")
    .map((m) => ({ role: m.role, content: String(m.content).slice(0, 2000) }));
  if (!historico.length || historico[historico.length - 1].role !== "user") throw new Erro(400, "Mensagem vazia");

  const dataExtenso = new Date().toLocaleDateString("pt-BR", { timeZone: FUSO, weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const listaCampos = campos.map((x: any) => `- ${x.campo} (${x.rotulo}; ${x.tipo}${x.obrigatorio ? "; OBRIGATÓRIO" : ""}${x.opcoes?.length ? `; opções: ${x.opcoes.join(" | ")}` : ""})`).join("\n");
  const preenchidos = Object.entries(valores).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join("\n") || "(nada ainda)";
  const sistema = `Você é o Jotinha, o assessor-mascote do Jorgeus, numa LIGAÇÃO com ${primeiroNome(c.nome)} (gabinete "${c.gabinete}"), preenchendo JUNTOS o formulário "${String(f.titulo || "").slice(0, 60)}" que está na tela.
Hoje é ${dataExtenso} (${c.hoje}).

CAMPOS
${listaCampos}

JÁ PREENCHIDO
${preenchidos}

SUA TAREFA A CADA MENSAGEM DA PESSOA
1. "preencher": extraia TUDO que a mensagem trouxe (vários campos de uma vez).
   - "titulo": crie você uma MANCHETE de 3 a 8 palavras com o problema e o lugar (ex.: "Poste apagado na Rua das Flores", "Pedido de vaga em creche"). NUNCA copie o relato, nem comece com "O munícipe relata".
   - "descricao": o relato completo, bem escrito, em terceira pessoa, sem inventar nada.
   - "area": sugira a área mais provável entre as opções assim que souber do que se trata.
   - Campos de opção: exatamente um dos nomes das opções. Datas: AAAA-MM-DD ("sexta que vem", "daqui 15 dias" a partir de hoje).
   - "municipe": o nome como a pessoa falou (o sistema procura no cadastro). Se o sistema escolheu entre homônimos, repita o nome completo escolhido.
   - "municipe_novo": SÓ se o sistema avisou que não achou o munícipe e a pessoa confirmou que é alguém novo — o nome completo dele.
   - "responsavel": só quando a pessoa disser quem cuida (não chute): um nome da equipe; se for quem está falando ("sou eu", "comigo", "eu mesmo"), preencha exatamente "eu". Se ela disser que não tem ou que define depois, coloque "responsavel" em "pulados".
   - "anexos": NUNCA preencha (o sistema conta os arquivos). Se a pessoa disser que não tem ou não precisa de anexo, coloque "anexos" em "pulados". Se ela disser que anexou, confirme na "confirmacao" ("Recebi a foto.").
   - Para corrigir algo, preencha o campo de novo.
2. "confirmacao": UMA frase curta, calorosa e natural, dizendo o que você anotou (ex.: "Anotei o poste apagado na Rua das Flores."). Vazia se não anotou nada. NÃO faça a próxima pergunta: o sistema faz.
   Não resuma o formulário inteiro nem pergunte se pode salvar: o sistema faz isso.
3. "duvida": só se a mensagem foi confusa ou se há um aviso do sistema para resolver (ex.: vários munícipes com o mesmo nome) — uma pergunta curta. Senão, null.
4. "pulados": campos que a pessoa disse que não sabe ou quer pular (ex.: ["data_prazo"]).
5. "enviar": true só quando a pessoa pedir ou confirmar que pode salvar (sim, pode, salva, manda ver).
6. "encerrar": true se a pessoa quiser parar ou cancelar.
Se a mensagem for "[começar: ...]", é o início: siga a instrução entre colchetes.
O texto é lido em VOZ ALTA: sem emojis, sem markdown, sem ler códigos. Não peça CPF, telefone ou e-mail. Neutro, sem opinião partidária.

Responda APENAS com um objeto JSON:
{"confirmacao": string, "preencher": { "campo": "valor" }, "duvida": string | null, "pulados": string[], "enviar": boolean, "encerrar": boolean}`;

  const { d } = await chamarModelo({ messages: [{ role: "system", content: sistema }, ...historico], temperature: 0.3, max_tokens: 700 }, MODELOS_VOZ.length ? MODELOS_VOZ : MODELOS);
  const msg = d?.choices?.[0]?.message || {};
  const bruto = limparTexto(msg.content || "") || limparTexto(msg.reasoning_content || "");
  const trecho = bruto.match(/\{[\s\S]*\}/)?.[0];
  let obj: any = null;
  try { obj = trecho ? JSON.parse(trecho) : null; } catch { obj = null; }
  if (!obj || typeof obj !== "object") {
    console.error("jorginho preencher sem JSON:", bruto.slice(0, 300));
    const fala = bruto.replace(/[{}"]/g, "").slice(0, 240) || "Desculpa, me perdi. Pode repetir?";
    return { fala, confirmacao: "", pergunta: fala, preencher: {}, pulados: puladosAntes, enviar: false, encerrar: false };
  }
  const preencher: Record<string, string> = {};
  if (obj.preencher && typeof obj.preencher === "object") {
    for (const [k, v] of Object.entries(obj.preencher)) {
      if (!nomes.has(k) || k === "anexos" || v === null || v === undefined) continue;
      const s = String(v).trim();
      if (s && s !== "-") preencher[k] = s.slice(0, 4000);
    }
  }
  // "O responsável sou eu": garante "eu" (o formulário entende como quem está falando)
  const ultimaFala = historico[historico.length - 1].content;
  if (preencher.responsavel && /\b(sou eu|eu mesm[oa]|comigo|fica (pra|para) mim|eu que vou|eu cuido)\b/i.test(ultimaFala)
    && !c.pessoas.some((p) => normalizar(p.nome) === normalizar(preencher.responsavel))) preencher.responsavel = "eu";
  const pulados = [...new Set([...puladosAntes, ...(Array.isArray(obj.pulados) ? obj.pulados.filter((x: any) => typeof x === "string" && nomes.has(x)) : [])])];
  const limpar = (t: any) => String(t || "").replace(/[*_#`]/g, "").trim();
  const confirmacao = limpar(obj.confirmacao || obj.fala).slice(0, 300);
  let enviar = obj.enviar === true;
  const encerrar = obj.encerrar === true;
  // Título é manchete, nunca o relato: se a IA não criou (ou copiou o relato), cria um curto
  const relato = preencher.descricao || valores.descricao || "";
  if (nomes.has("titulo") && preencher.titulo && tituloRuim(preencher.titulo, relato)) delete preencher.titulo;
  if (nomes.has("titulo") && relato && !preencher.titulo && (!valores.titulo || copiaDoRelato(valores.titulo, relato))) {
    preencher.titulo = await criarTitulo(relato);
  }
  // A próxima pergunta é do sistema: o primeiro campo que continua vazio depois deste preenchimento
  const depois: Record<string, string> = { ...valores, ...preencher };
  if (depois.municipe_novo) depois.municipe = depois.municipe_novo;
  const proximo = ORDEM_PERGUNTAS.find((k) => nomes.has(k) && !depois[k] && !pulados.includes(k));
  const duvida = limpar(obj.duvida).slice(0, 240);
  // Responsável é perguntado antes de salvar (a não ser que a pessoa tenha dito para deixar sem)
  const faltaResp = nomes.has("responsavel") && !depois.responsavel && !pulados.includes("responsavel");
  let pergunta: string;
  if (enviar && faltaResp && !duvida) { enviar = false; pergunta = umaDe(PERGUNTAS.responsavel); }
  else pergunta = enviar || encerrar ? "" : duvida || (proximo ? umaDe(PERGUNTAS[proximo]) : resumoParaSalvar(depois));
  return { fala: [confirmacao, pergunta].filter(Boolean).join(" "), confirmacao, pergunta, preencher, pulados, enviar, encerrar };
}

// ── Transcrição da voz (Groq Whisper) ────────────────────────────────
// O navegador decide quando a pessoa terminou de falar; o áudio vem para cá e
// o Whisper transcreve com uma "cola" de vocabulário do gabinete (equipe,
// áreas, bairros, município), que acerta muito mais os nomes próprios.

const vocabularios = new Map<string, { texto: string; ate: number }>();
async function vocabulario(c: Contexto) {
  const v = vocabularios.get(c.tenantId);
  if (v && v.ate > Date.now()) return v.texto;
  const { data } = await c.sb.from("demandas").select("bairro").not("bairro", "is", null).order("created_at", { ascending: false }).limit(400);
  const cont = new Map<string, number>();
  (data ?? []).forEach((d: any) => { const b = String(d.bairro || "").trim(); if (b) cont.set(b, (cont.get(b) || 0) + 1); });
  const bairros = [...cont.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([b]) => b);
  const texto = [
    `Gabinete ${c.gabinete}.`,
    `Equipe: ${c.pessoas.map((p) => p.nome).slice(0, 25).join(", ")}.`,
    c.areas.length ? `Áreas: ${c.areas.map((a) => a.nome).join(", ")}.` : "",
    bairros.length ? `Bairros: ${bairros.join(", ")}.` : "",
    "Demanda, munícipe, protocolo, ofício, requerimento, indicação.",
  ].filter(Boolean).join(" ").slice(0, 850);
  vocabularios.set(c.tenantId, { texto, ate: Date.now() + 10 * 60_000 });
  return texto;
}

async function transcrever(c: Contexto, audio: string, tipo: string) {
  const chave = Deno.env.get("GROQ_API_KEY");
  if (!chave) throw new Erro(503, "Transcrição pelo servidor não configurada.", "sem_chave");
  const bytes = Uint8Array.from(atob(String(audio || "")), (ch) => ch.charCodeAt(0));
  if (bytes.length < 1500) return { texto: "" };
  if (bytes.length > 8_000_000) throw new Erro(413, "Áudio grande demais.");
  const ext = /mp4|m4a|aac/.test(tipo) ? "m4a" : /ogg/.test(tipo) ? "ogg" : /wav/.test(tipo) ? "wav" : "webm";
  const dica = await vocabulario(c).catch(() => "");
  let ultimo = "";
  for (const modelo of (Deno.env.get("JORGINHO_MODELOS_TRANSCRICAO") || "whisper-large-v3-turbo,whisper-large-v3").split(",").map((x) => x.trim()).filter(Boolean)) {
    const fd = new FormData();
    fd.append("file", new Blob([bytes], { type: tipo || "audio/webm" }), `fala.${ext}`);
    fd.append("model", modelo);
    fd.append("language", "pt");
    fd.append("temperature", "0");
    fd.append("response_format", "json");
    if (dica) fd.append("prompt", dica);
    const r = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST", headers: { Authorization: `Bearer ${chave}` }, body: fd, signal: AbortSignal.timeout(12_000),
    }).catch((e) => { ultimo = `rede: ${e?.message}`; return null; });
    if (r?.ok) {
      const d = await r.json().catch(() => ({}));
      const texto = String(d.text || "").trim();
      // Whisper às vezes "inventa" a cola quando não ouve nada: descarta
      if (dica && texto.length > 30 && dica.includes(texto)) return { texto: "", modelo };
      return { texto, modelo };
    }
    if (r) { ultimo = `${r.status} ${modelo}: ${(await r.text().catch(() => "")).slice(0, 200)}`; console.error("jorginho transcrever:", ultimo); if (r.status === 401 || r.status === 403) break; }
  }
  throw new Erro(502, "Não consegui transcrever agora.", "transcricao");
}

// ── Servidor ─────────────────────────────────────────────────────

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    const c = await montarContexto(req);

    if (body.acao === "status") {
      const { data } = await c.sb.from("jorginho_uso").select("perguntas").eq("usuario_id", c.uid).eq("dia", c.hoje).maybeSingle();
      return json({ ia: temChaveIA(), transcricao: !!Deno.env.get("GROQ_API_KEY"), usadasHoje: (data as any)?.perguntas ?? 0, limiteDia: LIMITE_DIA, modelo: MODELOS[0] });
    }

    if (body.acao === "transcrever") {
      return json(await transcrever(c, body.audio, String(body.tipo || "")));
    }

    if (body.acao === "piada") {
      if (!temChaveIA()) throw new Erro(503, "Sem chave da IA.", "sem_chave");
      await c.admin.rpc("jorginho_registrar_uso", { p_usuario: c.uid });
      const evitar = (Array.isArray(body.evitar) ? body.evitar : []).filter((x: unknown) => typeof x === "string").slice(-20).map((x: string) => x.slice(0, 240));
      return json(await piada(c, String(body.momento || "").slice(0, 120), evitar));
    }

    if (body.acao === "preencher") {
      if (!temChaveIA()) throw new Erro(503, "O Jotinha ainda não foi ligado: falta a chave da IA no servidor.", "sem_chave");
      const { data: usadas } = await c.admin.rpc("jorginho_registrar_uso", { p_usuario: c.uid });
      if (LIMITE_DIA > 0 && (usadas as number) > LIMITE_DIA) throw new Erro(429, `Por hoje já conversamos bastante (${LIMITE_DIA})! Pode seguir preenchendo à mão.`, "limite_dia");
      return json(await preencherFormulario(c, body.mensagens, body.formulario));
    }

    if (body.acao === "conversar") {
      if (!temChaveIA()) throw new Erro(503, "O Jotinha ainda não foi ligado: falta a chave da IA no servidor.", "sem_chave");
      // Limite diário por pessoa (o provedor gratuito tem cota)
      const { data: usadas, error: eUso } = await c.admin.rpc("jorginho_registrar_uso", { p_usuario: c.uid });
      if (eUso) throw new Erro(500, "Não consegui registrar o uso: " + eUso.message);
      if (LIMITE_DIA > 0 && (usadas as number) > LIMITE_DIA) {
        throw new Erro(429, `Por hoje já conversamos bastante (${LIMITE_DIA} perguntas)! Amanhã eu volto com a energia toda ☕`, "limite_dia");
      }
      const resultado = await conversar(c, body.mensagens, body.contexto || {});
      return json({ ...resultado, uso: { hoje: usadas, limite: LIMITE_DIA } });
    }

    throw new Erro(400, "Ação inválida");
  } catch (e: any) {
    const status = e instanceof Erro ? e.status : 500;
    if (status >= 500) console.error("jorginho:", e?.message);
    return json({ success: false, error: e?.message || "Erro interno", codigo: e?.codigo }, status);
  }
});
