import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Banknote, Building, ChevronDown, ExternalLink, FileText, Loader2, Mail, MapPin, Phone, Search } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  dataCurta, formatarNumero, formatarReais, useEmendasParlamentar, useFichaDeputado, useMunicipioDoGabinete, useProposicoesParlamentar, useSenador,
  type EmendasCompletas, type Favorecido, type ItemProposicao,
} from "@/hooks/useDadosPublicos";
import { cn } from "@/lib/utils";

/**
 * Página do parlamentar (deputado federal ou senador): resumo, TODAS as emendas
 * (4 anos, com filtros e busca inclusive por quem recebeu — ex.: "UFABC"),
 * TODAS as proposições (filtros e páginas) e o que tem a ver com a nossa cidade.
 */

const normalizar = (t: string) => (t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
/** "UFABC" também acha "Universidade Federal do ABC"; "UBS", "unidade básica" etc. */
function termosDeBusca(t: string) {
  const n = normalizar(t.trim());
  if (!n) return [];
  const m = n.match(/^uf([a-z]{2,6})$/);
  return m ? [n, `universidade federal do ${m[1]}`, `universidade federal de ${m[1]}`, `universidade federal da ${m[1]}`] : [n];
}
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

function Numero({ rotulo, valor, detalhe }: { rotulo: string; valor: ReactNode; detalhe?: ReactNode }) {
  return <div className="rounded-lg border bg-card px-3 py-2"><div className="text-[11px] text-muted-foreground">{rotulo}</div><div className="text-base font-bold tabular-nums md:text-lg">{valor}</div>{detalhe && <div className="text-[11px] text-muted-foreground">{detalhe}</div>}</div>;
}
const chip = (ativo: boolean) => cn("shrink-0 rounded-full border px-2.5 py-0.5 text-[11px]", ativo ? "border-foreground bg-foreground text-background" : "hover:bg-muted");

// ── Emendas ──────────────────────────────────────────────────────

function Favorecidos({ lista, valorEmenda }: { lista: Favorecido[] | null; valorEmenda: number }) {
  if (lista === null) return <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> buscando quem recebeu…</p>;
  if (!lista.length) return <p className="text-[11px] text-muted-foreground">Sem empenho registrado ainda (o dinheiro não foi comprometido).</p>;
  return (
    <ul className="space-y-0.5">
      {lista.map((f) => <li key={f.nome} className="flex justify-between gap-2 text-xs"><span className="min-w-0 truncate">{f.nome}{f.uf ? <span className="text-muted-foreground"> · {f.uf}</span> : null}</span><span className="shrink-0 tabular-nums text-muted-foreground">{formatarReais(f.valor)}{valorEmenda ? ` (${pct(f.valor, valorEmenda)}%)` : ""}</span></li>)}
    </ul>
  );
}

function AbaEmendas({ dados, carregando, erro, soCidadeInicial }: { dados?: EmendasCompletas; carregando: boolean; erro?: string; soCidadeInicial?: boolean }) {
  const [ano, setAno] = useState<number | null>(null);
  const [area, setArea] = useState<string | null>(null);
  const [tipo, setTipo] = useState<string | null>(null);
  const [texto, setTexto] = useState("");
  const [soCidade, setSoCidade] = useState(!!soCidadeInicial);
  const [aberta, setAberta] = useState<string | null>(null);
  const [limite, setLimite] = useState(25);
  const termos = termosDeBusca(texto);
  const emendas = useMemo(() => (dados?.emendas ?? []).filter((e) => (!ano || e.ano === ano) && (!area || e.funcao === area) && (!tipo || e.tipo === tipo) && (!soCidade || e.do_municipio)
    && (!termos.length || termos.some((t) => normalizar(`${e.local} ${e.funcao} ${e.subfuncao} ${e.tipo} ${e.numero} ${(e.favorecidos ?? []).map((f) => f.nome).join(" ")}`).includes(t)))), [dados, ano, area, tipo, soCidade, texto]); // eslint-disable-line react-hooks/exhaustive-deps
  const pix = useMemo(() => (dados?.pix ?? []).filter((x) => (!ano || x.ano === ano) && (!area || x.areas.includes(area)) && (!soCidade || x.do_municipio)
    && (!termos.length || termos.some((t) => normalizar(`${x.beneficiario} ${x.areas.join(" ")} ${x.situacao}`).includes(t)))), [dados, ano, area, soCidade, texto]); // eslint-disable-line react-hooks/exhaustive-deps
  if (carregando) return <div className="space-y-2"><p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin text-primary" /> Buscando as emendas no Portal da Transparência e no Transferegov…</p>{[1, 2, 3].map((i) => <Skeleton key={i} className="h-14" />)}</div>;
  if (erro || !dados) return <p className="text-sm text-muted-foreground">{erro || "Sem dados de emendas agora."}</p>;
  const anos = [...new Set([...dados.anos, ...dados.pix.map((x) => x.ano)])].filter(Boolean).sort((a, b) => b - a).slice(0, 6);
  const areas = [...new Set([...dados.emendas.map((e) => e.funcao), ...dados.pix.flatMap((x) => x.areas)])].filter(Boolean).sort();
  const tipos = [...new Set(dados.emendas.map((e) => e.tipo))].filter(Boolean);
  const total = emendas.reduce((s, e) => s + e.empenhado, 0), pago = emendas.reduce((s, e) => s + e.pago_total, 0), totalPix = pix.reduce((s, x) => s + x.valor, 0);
  const prog = dados.favorecidos_progresso;
  return (
    <div className="space-y-3">
      <div className="sticky top-0 z-10 -mx-1 space-y-2 bg-background/95 px-1 py-2 backdrop-blur">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Buscar: quem recebeu (ex.: UFABC, Santa Casa), cidade, área…" className="h-9 pl-8" aria-label="Buscar emendas" />
        </div>
        <div className="flex gap-1.5 overflow-x-auto pb-0.5">
          {dados.municipio && <button type="button" className={cn(chip(soCidade), soCidade && "border-primary bg-primary")} onClick={() => setSoCidade((v) => !v)}><MapPin className="mr-0.5 inline h-3 w-3" /> Só {dados.municipio}</button>}
          <button type="button" className={chip(ano === null)} onClick={() => setAno(null)}>Todos os anos</button>
          {anos.map((a) => <button key={a} type="button" className={chip(ano === a)} onClick={() => setAno(ano === a ? null : a)}>{a}</button>)}
        </div>
        <div className="flex flex-wrap gap-1.5">
          <select value={area ?? ""} onChange={(e) => setArea(e.target.value || null)} className="h-7 rounded-full border bg-background px-2 text-[11px]" aria-label="Área"><option value="">Todas as áreas</option>{areas.map((a) => <option key={a}>{a}</option>)}</select>
          <select value={tipo ?? ""} onChange={(e) => setTipo(e.target.value || null)} className="h-7 rounded-full border bg-background px-2 text-[11px]" aria-label="Tipo"><option value="">Todos os tipos</option>{tipos.map((t) => <option key={t} value={t}>{t.replace(/^Emenda\s*/i, "")}</option>)}</select>
          {(ano || area || tipo || texto || soCidade) && <button type="button" onClick={() => { setAno(null); setArea(null); setTipo(null); setTexto(""); setSoCidade(false); }} className="px-1 text-[11px] text-muted-foreground underline">limpar filtros</button>}
        </div>
      </div>
      {prog.total > 0 && prog.feitos < prog.total && (
        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin text-primary" /> Descobrindo quem recebeu cada emenda: {prog.feitos} de {prog.total} (a busca por favorecido vai ficando completa sozinha).</p>
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Numero rotulo="Emendas" valor={formatarNumero(emendas.length)} />
        <Numero rotulo="Empenhado" valor={formatarReais(total, true)} />
        <Numero rotulo="Pago" valor={formatarReais(pago, true)} detalhe={`${pct(pago, total)}% do empenhado`} />
        <Numero rotulo="Emendas Pix" valor={formatarReais(totalPix, true)} detalhe={`${pix.length} para prefeituras`} />
      </div>
      <ul className="divide-y rounded-lg border">
        {emendas.length === 0 && <li className="p-3 text-sm text-muted-foreground">Nenhuma emenda com esse filtro.</li>}
        {emendas.slice(0, limite).map((e) => {
          const k = `${e.codigo}-${e.ano}`;
          const ab = aberta === k;
          return (
            <li key={k}>
              <button type="button" onClick={() => setAberta(ab ? null : k)} className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-muted/40">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{e.favorecidos?.[0]?.nome ?? e.local}{e.do_municipio && <span className="ml-1.5 rounded bg-primary px-1 text-[10px] font-semibold text-primary-foreground">nossa cidade</span>}</span>
                  <span className="block text-[11px] text-muted-foreground">{[e.ano, e.funcao, e.subfuncao, e.favorecidos?.[0] ? e.local : null, e.tipo.replace(/^Emenda\s*/i, "")].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="shrink-0 text-right"><span className="block text-xs font-semibold tabular-nums">{formatarReais(e.empenhado)}</span><span className="text-[10.5px] text-muted-foreground">pago {pct(e.pago_total, e.empenhado)}%</span></span>
                <ChevronDown className={cn("mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition", ab && "rotate-180")} />
              </button>
              {ab && (
                <div className="space-y-2 bg-muted/30 px-3 pb-3 pt-1 text-xs">
                  <div className="grid grid-cols-3 gap-2">{([["Empenhado", e.empenhado], ["Liquidado", e.liquidado], ["Pago (+ restos)", e.pago_total]] as const).map(([r, v]) => <div key={r} className="rounded bg-background px-2 py-1"><div className="text-[10.5px] text-muted-foreground">{r}</div><div className="font-semibold tabular-nums">{formatarReais(v)}</div></div>)}</div>
                  <div><p className="mb-1 font-medium text-muted-foreground">Quem recebeu</p><Favorecidos lista={e.favorecidos} valorEmenda={e.empenhado} /></div>
                  <p className="text-muted-foreground">Emenda {e.numero || e.codigo} · local do gasto: {e.local} · <a href={`https://portaldatransparencia.gov.br/emendas/detalhe?codigoEmenda=${e.codigo}`} target="_blank" rel="noopener noreferrer" className="underline">ver no Portal</a></p>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {emendas.length > limite && <button type="button" onClick={() => setLimite((l) => l + 50)} className="w-full rounded-md border border-dashed py-1.5 text-xs text-muted-foreground hover:text-foreground">Ver mais {Math.min(50, emendas.length - limite)} de {emendas.length - limite}</button>}

      <h3 className="pt-2 text-sm font-semibold">Emendas Pix (transferências especiais) · {formatarNumero(pix.length)}</h3>
      <ul className="divide-y rounded-lg border">
        {pix.length === 0 && <li className="p-3 text-sm text-muted-foreground">Nenhuma emenda Pix com esse filtro.</li>}
        {pix.slice(0, 60).map((x, i) => (
          <li key={`${x.plano}-${i}`} className="flex items-start justify-between gap-2 px-3 py-2">
            <span className="min-w-0"><span className="block truncate text-sm">{x.beneficiario.replace(/^MUNICIPIO DE /i, "Prefeitura de ")}/{x.uf}{x.do_municipio && <span className="ml-1.5 rounded bg-primary px-1 text-[10px] font-semibold text-primary-foreground">nossa cidade</span>}</span>
              <span className="block text-[11px] text-muted-foreground">{[x.ano, x.areas.join(", "), x.situacao.toLowerCase()].filter(Boolean).join(" · ")}</span></span>
            <span className="shrink-0 text-xs font-semibold tabular-nums">{formatarReais(x.valor)}</span>
          </li>
        ))}
      </ul>
      <p className="text-[11px] text-muted-foreground">Fontes: Portal da Transparência (emendas e favorecidos dos empenhos) e Transferegov (emendas Pix), {anos.length ? `${anos[anos.length - 1]}–${anos[0]}` : ""}.</p>
    </div>
  );
}

// ── Proposições ──────────────────────────────────────────────────

function AbaProposicoes({ casa, id, textoInicial }: { casa: "camara" | "senado"; id: number; textoInicial?: string }) {
  const [tipo, setTipo] = useState<string | null>(null);
  const [ano, setAno] = useState<number | null>(null);
  const [texto, setTexto] = useState(textoInicial ?? "");
  const [busca, setBusca] = useState(textoInicial ?? "");
  const [pagina, setPagina] = useState(1);
  useEffect(() => { const t = window.setTimeout(() => { setBusca(texto.trim()); setPagina(1); }, 500); return () => window.clearTimeout(t); }, [texto]);
  const q = useProposicoesParlamentar(casa, id, { tipo, ano, texto: busca, pagina });
  const d = q.data;
  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Buscar no texto: saúde, Santo André, ônibus…" className="h-9 pl-8" aria-label="Buscar proposições" />
        </div>
        <div className="flex flex-wrap gap-1.5">
          <select value={tipo ?? ""} onChange={(e) => { setTipo(e.target.value || null); setPagina(1); }} className="h-7 rounded-full border bg-background px-2 text-[11px]" aria-label="Tipo">
            <option value="">Todos os tipos{d ? ` (${formatarNumero(d.total_geral)})` : ""}</option>
            {(d?.tipos ?? []).map((t) => <option key={t.tipo} value={t.tipo}>{t.tipo} ({t.n})</option>)}
          </select>
          <select value={ano ?? ""} onChange={(e) => { setAno(Number(e.target.value) || null); setPagina(1); }} className="h-7 rounded-full border bg-background px-2 text-[11px]" aria-label="Ano">
            <option value="">Todos os anos</option>{(d?.anos ?? []).map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
          {q.isFetching && <Loader2 className="h-4 w-4 animate-spin text-primary" />}
        </div>
      </div>
      {q.isLoading ? <div className="space-y-2">{[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-12" />)}</div> : q.isError ? <p className="text-sm text-destructive">{(q.error as Error)?.message}</p> : (
        <>
          <p className="text-xs text-muted-foreground">{formatarNumero(d?.total)} {d?.total === 1 ? "proposição" : "proposições"}{tipo || ano || busca ? " com esses filtros" : ""}</p>
          <ul className="divide-y rounded-lg border">
            {(d?.itens ?? []).length === 0 && <li className="p-3 text-sm text-muted-foreground">Nada encontrado.</li>}
            {(d?.itens ?? []).map((p: ItemProposicao) => (
              <li key={p.id}>
                <a href={p.link} target="_blank" rel="noopener noreferrer" className="group block px-3 py-2 hover:bg-muted/40">
                  <p className="text-sm"><span className="font-semibold">{p.tipo} {p.numero}/{p.ano}</span> <span className="text-muted-foreground group-hover:text-foreground">— {p.ementa}</span><ExternalLink className="ml-1 inline h-3 w-3 opacity-0 group-hover:opacity-100" /></p>
                  {(p.situacao || p.data) && <p className="text-[11px] text-muted-foreground">{[p.data ? dataCurta(p.data) : null, p.situacao?.toLowerCase()].filter(Boolean).join(" · ")}{p.tramitando ? " · tramitando" : ""}</p>}
                </a>
              </li>
            ))}
          </ul>
          {(d?.paginas ?? 1) > 1 && (
            <div className="flex items-center justify-between text-xs">
              <button type="button" disabled={pagina <= 1} onClick={() => setPagina((p) => p - 1)} className="rounded-md border px-3 py-1 disabled:opacity-40">Anterior</button>
              <span className="text-muted-foreground">Página {pagina} de {d?.paginas}</span>
              <button type="button" disabled={pagina >= (d?.paginas ?? 1)} onClick={() => setPagina((p) => p + 1)} className="rounded-md border px-3 py-1 disabled:opacity-40">Próxima</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ── Página ───────────────────────────────────────────────────────

export default function ParlamentarPage() {
  const { casa: casaUrl, id: idUrl } = useParams();
  const [params, setParams] = useSearchParams();
  const casa = casaUrl === "senado" ? "senado" : "camara";
  const id = Number(idUrl) || null;
  const gab = useMunicipioDoGabinete();
  const ibge = Number(params.get("ibge") || 0) || gab.data?.municipio?.id || null;
  const cidade = gab.data?.municipio && (!params.get("ibge") || Number(params.get("ibge")) === gab.data.municipio.id) ? gab.data.municipio.nome : undefined;
  const dep = useFichaDeputado(casa === "camara" ? id : null, cidade);
  const sen = useSenador(casa === "senado" ? id : null);
  const p = casa === "camara" ? dep.data : sen.data;
  const nome = p?.nome;
  const emendas = useEmendasParlamentar(nome, ibge);
  const aba = params.get("aba") || "resumo";
  const mudarAba = (a: string) => { const n = new URLSearchParams(params); n.set("aba", a); setParams(n, { replace: true }); };
  const e = emendas.data;
  const daCidade = e ? e.emendas.filter((x) => x.do_municipio) : [];
  const pixCidade = e ? e.pix.filter((x) => x.do_municipio) : [];
  const voltar = params.get("ibge") ? `/municipio?ibge=${params.get("ibge")}&aba=parlamentares` : "/municipio?aba=parlamentares";

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <Link to={voltar} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5" /> Município</Link>
      <Card className="border shadow-sm">
        <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center">
          {p?.foto ? <img src={p.foto} alt="" className="h-20 w-20 shrink-0 rounded-full bg-muted object-cover" /> : <Skeleton className="h-20 w-20 rounded-full" />}
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{casa === "senado" ? "Senador(a)" : "Deputado(a) federal"}</p>
            <h1 className="text-xl font-bold md:text-2xl">{nome ?? <Skeleton className="h-7 w-56" />}</h1>
            {p && <p className="text-sm text-muted-foreground">{p.partido}/{p.uf}{casa === "camara" && dep.data?.nascimento?.local ? ` · nasceu em ${dep.data.nascimento.local}` : ""}</p>}
            <div className="mt-2 flex flex-wrap gap-2 text-xs">
              {(casa === "camara" ? dep.data?.gabinete?.telefone : sen.data?.telefone) && <a href={`tel:+55${(casa === "camara" ? dep.data!.gabinete!.telefone! : sen.data!.telefone!).replace(/\D/g, "")}`} className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 hover:bg-muted"><Phone className="h-3 w-3" /> {casa === "camara" ? dep.data!.gabinete!.telefone : sen.data!.telefone}</a>}
              {(casa === "camara" ? dep.data?.gabinete?.email : sen.data?.email) && <a href={`mailto:${casa === "camara" ? dep.data!.gabinete!.email : sen.data!.email}`} className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 hover:bg-muted"><Mail className="h-3 w-3" /> {casa === "camara" ? dep.data!.gabinete!.email : sen.data!.email}</a>}
              {p?.link && <a href={p.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 hover:bg-muted"><ExternalLink className="h-3 w-3" /> Página oficial</a>}
            </div>
          </div>
          {e && cidade && (
            <div className="rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm sm:max-w-[220px]">
              <p className="text-[11px] text-muted-foreground">Para {cidade}</p>
              <p className="text-lg font-bold tabular-nums">{formatarReais(daCidade.reduce((s, x) => s + x.empenhado, 0) + pixCidade.reduce((s, x) => s + x.valor, 0), true)}</p>
              <p className="text-[11px] text-muted-foreground">{daCidade.length + pixCidade.length} emenda(s) (inclui Pix)</p>
            </div>
          )}
        </CardContent>
      </Card>

      <Tabs value={aba} onValueChange={mudarAba}>
        <TabsList className="w-full justify-start overflow-x-auto">
          <TabsTrigger value="resumo">Resumo</TabsTrigger>
          <TabsTrigger value="emendas" className="gap-1"><Banknote className="h-3.5 w-3.5" /> Emendas</TabsTrigger>
          <TabsTrigger value="proposicoes" className="gap-1"><FileText className="h-3.5 w-3.5" /> Proposições</TabsTrigger>
          {cidade && <TabsTrigger value="cidade" className="gap-1"><MapPin className="h-3.5 w-3.5" /> {cidade}</TabsTrigger>}
        </TabsList>

        <TabsContent value="resumo" className="space-y-4">
          {e ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Numero rotulo={`Emendas (${e.anos[e.anos.length - 1]}–${e.anos[0]})`} valor={formatarNumero(e.emendas.length)} detalhe={formatarReais(e.emendas.reduce((s, x) => s + x.empenhado, 0), true)} />
              <Numero rotulo="Pago" valor={formatarReais(e.emendas.reduce((s, x) => s + x.pago_total, 0), true)} />
              <Numero rotulo="Emendas Pix" valor={formatarReais(e.pix.reduce((s, x) => s + x.valor, 0), true)} detalhe={`${e.pix.length} prefeituras/planos`} />
              <Numero rotulo={cidade ? `Para ${cidade}` : "Para a cidade"} valor={formatarReais(daCidade.reduce((s, x) => s + x.empenhado, 0) + pixCidade.reduce((s, x) => s + x.valor, 0), true)} />
            </div>
          ) : <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin text-primary" /> Somando as emendas…</p>}
          {casa === "camara" && dep.data && (
            <Card className="border shadow-sm"><CardContent className="space-y-2 p-4">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold"><Building className="h-4 w-4 text-muted-foreground" /> Comissões atuais · {dep.data.comissoes.length}</h3>
              <ul className="grid gap-1 sm:grid-cols-2">{dep.data.comissoes.map((c) => <li key={c.sigla} className="text-sm"><span className={cn("mr-1.5 rounded px-1.5 py-0.5 text-[10.5px] font-medium", /suplente/i.test(c.cargo) ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary")}>{c.cargo}</span>{c.nome.length > 70 ? `${c.nome.slice(0, 70)}…` : c.nome}</li>)}</ul>
              {dep.data.gabinete && <p className="text-xs text-muted-foreground">Gabinete {dep.data.gabinete.sala}, anexo {dep.data.gabinete.predio}, {dep.data.gabinete.andar}º andar — Câmara dos Deputados</p>}
            </CardContent></Card>
          )}
          {casa === "senado" && sen.data && <p className="text-sm text-muted-foreground">Nome civil: {sen.data.nome_civil}</p>}
          <p className="text-xs text-muted-foreground">Use as abas para ver todas as emendas (com quem recebeu) e todas as proposições, com filtros e busca.</p>
        </TabsContent>

        <TabsContent value="emendas"><AbaEmendas dados={e} carregando={emendas.isLoading || (!nome && (dep.isLoading || sen.isLoading))} erro={emendas.isError ? (emendas.error as Error)?.message : undefined} /></TabsContent>
        <TabsContent value="proposicoes">{id && <AbaProposicoes casa={casa} id={id} />}</TabsContent>
        {cidade && (
          <TabsContent value="cidade" className="space-y-5">
            <section><h3 className="mb-2 text-sm font-semibold">Emendas para {cidade}</h3><AbaEmendas dados={e} carregando={emendas.isLoading} soCidadeInicial /></section>
            <section><h3 className="mb-2 text-sm font-semibold">Proposições que citam {cidade}</h3>{id && <AbaProposicoes casa={casa} id={id} textoInicial={cidade} />}</section>
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
