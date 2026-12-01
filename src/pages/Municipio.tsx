import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { Building2, ChevronRight, ExternalLink, FileText, Gavel, HardHat, Landmark, Loader2, MapPin, Phone, RefreshCw, Search, Star, Users } from "lucide-react";
import { FichaObra, ListaProposicoes } from "@/components/municipio/Fichas";
import { EmendasDoMunicipio } from "@/components/municipio/Emendas";
import { Banknote } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/contexts/AuthContext";
import {
  dataCurta, formatarNumero, formatarReais, useBuscaMunicipios, useSenadores, useDefinirMunicipio, useMunicipioDoGabinete, usePainelMunicipio, type Municipio as TMunicipio, type Painel,
} from "@/hooks/useDadosPublicos";
import { cn } from "@/lib/utils";

/**
 * Município — dados públicos da cidade do gabinete (ou de outra, pela busca):
 * IBGE (população, área, PIB), licitações com proposta aberta (PNCP), obras
 * com recursos públicos (Obrasgov) e deputados federais do estado (Câmara).
 */

function Secao({ titulo, icone: Icone, fonte, atualizado, link, carregando, erro, children, extra }: {
  titulo: string; icone: typeof Gavel; fonte?: string; atualizado?: string | null; link?: string; carregando?: boolean; erro?: string; children: ReactNode; extra?: ReactNode;
}) {
  return (
    <Card className="border shadow-sm">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0 pb-2">
        <div className="min-w-0">
          <CardTitle className="flex items-center gap-2 text-base font-semibold"><Icone className="h-4 w-4 text-muted-foreground" /> {titulo}</CardTitle>
          {(fonte || carregando) && (
            <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-muted-foreground">
              {fonte && <>Fonte: {link ? <a href={link} target="_blank" rel="noopener noreferrer" className="underline-offset-2 hover:underline">{fonte}</a> : fonte}</>}
              {atualizado && <span>· atualizado {new Date(atualizado).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>}
              {carregando && <span className="inline-flex items-center gap-1 text-primary"><Loader2 className="h-3 w-3 animate-spin" /> buscando dados novos…</span>}
              {erro && <span className="text-amber-700 dark:text-amber-400">· {erro}</span>}
            </p>
          )}
        </div>
        {extra}
      </CardHeader>
      <CardContent className="pt-0">{children}</CardContent>
    </Card>
  );
}

function Numero({ rotulo, valor, detalhe }: { rotulo: string; valor: ReactNode; detalhe?: ReactNode }) {
  return (
    <div className="rounded-lg border bg-card px-3 py-2.5">
      <div className="text-[11px] text-muted-foreground">{rotulo}</div>
      <div className="mt-0.5 text-lg font-bold leading-tight tabular-nums md:text-xl">{valor}</div>
      {detalhe && <div className="mt-0.5 text-[11px] text-muted-foreground">{detalhe}</div>}
    </div>
  );
}

const normalizar = (t: string) => (t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const corSituacao = (s: string) => (/execu/i.test(s) ? "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300" : /paralis|cancel/i.test(s) ? "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300" : /conclu/i.test(s) ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" : "bg-muted text-muted-foreground");

/** Busca de município com sugestões (digite o nome; "Campinas - SP" filtra o estado). */
function BuscaMunicipio({ onEscolher }: { onEscolher: (m: TMunicipio) => void }) {
  const [texto, setTexto] = useState("");
  const [aberto, setAberto] = useState(false);
  const { data = [], isFetching } = useBuscaMunicipios(texto);
  const caixa = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const fora = (e: MouseEvent) => { if (!caixa.current?.contains(e.target as Node)) setAberto(false); };
    document.addEventListener("mousedown", fora);
    return () => document.removeEventListener("mousedown", fora);
  }, []);
  return (
    <div ref={caixa} className="relative w-full sm:w-80">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input value={texto} onChange={(e) => { setTexto(e.target.value); setAberto(true); }} onFocus={() => setAberto(true)}
        placeholder="Buscar outro município…" className="h-9 pl-8" aria-label="Buscar município" />
      {isFetching && <Loader2 className="absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />}
      {aberto && texto.trim().length >= 2 && (
        <div className="absolute z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-md border bg-popover p-1 shadow-lg">
          {data.length === 0 && !isFetching ? <p className="px-2 py-2 text-xs text-muted-foreground">Nenhum município encontrado.</p> : data.map((m) => (
            <button key={m.id} type="button" onClick={() => { onEscolher(m); setTexto(""); setAberto(false); }}
              className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-sm hover:bg-muted">
              <span className="truncate">{m.nome}</span><span className="ml-2 shrink-0 text-xs text-muted-foreground">{m.uf}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Visão geral: os números que importam e o que pede atenção, com atalho para cada aba. */
function VisaoGeral({ p, carregando, onAba, onParlamentar }: { p?: Painel; carregando: boolean; onAba: (a: string) => void; onParlamentar: (id: number) => void }) {
  if (carregando || !p) return <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-24" />)}</div>;
  const em = p.emendas;
  const totalEmendas = em ? em.quem_mandou.reduce((s, q) => s + q.total, 0) : null;
  const hoje = new Date().toISOString().slice(0, 10), em7 = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
  const encerrando = (p.licitacoes?.lista ?? []).filter((l) => l.encerra && l.encerra.slice(0, 10) >= hoje && l.encerra.slice(0, 10) <= em7);
  const emExecucao = p.obras?.situacoes.find((x) => /execu/i.test(x.situacao))?.n ?? 0;
  const paradas = (p.obras?.situacoes ?? []).filter((x) => /paralis/i.test(x.situacao)).reduce((s, x) => s + x.n, 0);
  const carentes = (em?.cruzamento ?? []).filter((c) => c.demandas_abertas >= 3 && !c.n && !c.pix_n).slice(0, 4);
  const Cartao = ({ icone: I, titulo, valor, detalhe, aba }: { icone: typeof Gavel; titulo: string; valor: ReactNode; detalhe?: ReactNode; aba: string }) => (
    <button type="button" onClick={() => onAba(aba)} className="group rounded-xl border bg-card p-3 text-left shadow-sm transition hover:border-primary/40">
      <div className="flex items-center justify-between text-[11px] text-muted-foreground"><span className="flex items-center gap-1.5"><I className="h-3.5 w-3.5" /> {titulo}</span><ChevronRight className="h-3.5 w-3.5 opacity-0 group-hover:opacity-100" /></div>
      <div className="mt-1 text-xl font-bold tabular-nums">{valor}</div>
      {detalhe && <div className="mt-0.5 text-[11px] text-muted-foreground">{detalhe}</div>}
    </button>
  );
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Cartao icone={Banknote} titulo="Emendas para a cidade" valor={totalEmendas == null ? "–" : formatarReais(totalEmendas, true)} detalhe={em ? `${em.quem_mandou.length} parlamentares · inclui Pix` : "Portal da Transparência"} aba="emendas" />
        <Cartao icone={Gavel} titulo="Licitações abertas" valor={formatarNumero(p.licitacoes?.total)} detalhe={encerrando.length ? `${encerrando.length} encerram em 7 dias` : "PNCP"} aba="licitacoes" />
        <Cartao icone={HardHat} titulo="Obras em execução" valor={formatarNumero(emExecucao)} detalhe={paradas ? `${paradas} paralisada(s) na amostra` : `${formatarNumero(p.obras?.total)} registros no Obrasgov`} aba="obras" />
        <Cartao icone={Users} titulo="Parlamentares do estado" valor={formatarNumero(p.deputados?.total)} detalhe={`deputados${p.deputados?.nascidos_aqui ? ` · ${p.deputados.nascidos_aqui} nascidos aqui` : ""} + senadores`} aba="parlamentares" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="border shadow-sm"><CardContent className="space-y-2 p-4">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold"><Banknote className="h-4 w-4 text-muted-foreground" /> Quem mais destinou recursos</h3>
          {!em ? <p className="text-sm text-muted-foreground">Carregando emendas…</p> : em.quem_mandou.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma emenda identificada para a cidade.</p> : (
            <ul className="divide-y">{em.quem_mandou.slice(0, 5).map((q, i) => (
              <li key={q.nome}><button type="button" disabled={!q.id} onClick={() => q.id && onParlamentar(q.id)} className="flex w-full items-center gap-2 py-1.5 text-left text-sm hover:underline disabled:no-underline">
                <span className="w-5 text-xs text-muted-foreground">{i + 1}º</span><span className="min-w-0 flex-1 truncate">{q.nome}{q.partido ? <span className="text-muted-foreground"> · {q.partido}</span> : null}</span><span className="shrink-0 tabular-nums">{formatarReais(q.total, true)}</span>
              </button></li>
            ))}</ul>
          )}
          <button type="button" onClick={() => onAba("emendas")} className="text-xs text-primary hover:underline">Ver todas as emendas →</button>
        </CardContent></Card>
        <Card className="border shadow-sm"><CardContent className="space-y-2 p-4">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold"><MapPin className="h-4 w-4 text-muted-foreground" /> Pede atenção</h3>
          <ul className="space-y-1.5 text-sm">
            {carentes.map((c) => <li key={c.area} className="rounded-md bg-amber-50 px-2.5 py-1.5 dark:bg-amber-950/30"><strong>{c.area}</strong>: {c.demandas_abertas} demandas abertas e nenhuma emenda — busque recursos com os parlamentares.</li>)}
            {encerrando.slice(0, 2).map((l, i) => <li key={i} className="rounded-md bg-muted/50 px-2.5 py-1.5"><span className="text-amber-700 dark:text-amber-400">Encerra {dataCurta(l.encerra)}:</span> {l.objeto.slice(0, 110)}{l.objeto.length > 110 ? "…" : ""}</li>)}
            {paradas > 0 && <li className="rounded-md bg-muted/50 px-2.5 py-1.5">{paradas} obra(s) paralisada(s) — veja na aba Obras.</li>}
            {!carentes.length && !encerrando.length && !paradas && <li className="text-muted-foreground">Nada urgente nos dados públicos agora.</li>}
          </ul>
        </CardContent></Card>
      </div>
    </div>
  );
}

export default function MunicipioPage() {
  const { roleNoTenant } = useAuth();
  const [params, setParams] = useSearchParams();
  const ibgeUrl = Number(params.get("ibge") || 0) || null;
  const doGabinete = useMunicipioDoGabinete();
  const meu = doGabinete.data?.municipio ?? null;
  const alvo = ibgeUrl ?? meu?.id ?? null;
  const painel = usePainelMunicipio(alvo, !!alvo);
  const definir = useDefinirMunicipio();
  const p: Painel | undefined = painel.data;
  const m = p?.municipio;
  const ehDoGabinete = !!m && m.id === meu?.id;
  const podeDefinir = roleNoTenant !== "representante";
  const [filtroLic, setFiltroLic] = useState("");
  const [verTodasLic, setVerTodasLic] = useState(false);
  const [verTodasObras, setVerTodasObras] = useState(false);
  const [obraAberta, setObraAberta] = useState<string | null>(null);
  const irPara = useNavigate();
  const aba = params.get("aba") || "geral";
  const mudarAba = (a: string) => { const n = new URLSearchParams(params); n.set("aba", a); setParams(n, { replace: true }); };
  const senadores = useSenadores(ibgeUrl, !!alvo);
  const abrirParlamentar = (casa: "camara" | "senado", id: number) => irPara(`/parlamentar/${casa}/${id}${ibgeUrl ? `?ibge=${ibgeUrl}` : ""}`);
  const [deputadoAberto, setDeputadoAberto] = useState<number | null>(null);
  const [filtroObra, setFiltroObra] = useState("");
  const [situacoesObra, setSituacoesObra] = useState<Set<string>>(new Set());
  const [filtroDep, setFiltroDep] = useState("");
  const [partidoDep, setPartidoDep] = useState<string | null>(null);
  const [soNascidos, setSoNascidos] = useState(false);
  const [soComEmenda, setSoComEmenda] = useState(false);
  const [ordemDep, setOrdemDep] = useState<"nome" | "emendas">("nome");

  const escolher = (x: TMunicipio) => setParams(x.id === meu?.id ? { aba } : { ibge: String(x.id), aba });
  const fixar = async (x: TMunicipio) => {
    try { await definir.mutateAsync(x.id); toast.success(`${x.nome}/${x.uf} é agora o município do gabinete`); setParams({}); }
    catch (e: any) { toast.error(e?.message || "Não foi possível salvar"); }
  };
  const atualizando = (s: string) => !!p?.atualizando?.includes(s);

  const obras = useMemo(() => {
    const f = normalizar(filtroObra.trim());
    return (p?.obras?.lista ?? []).filter((o) => (!situacoesObra.size || situacoesObra.has(o.situacao)) && (!f || normalizar(`${o.nome} ${o.descricao} ${o.responsavel} ${o.tipo}`).includes(f)));
  }, [p?.obras, filtroObra, situacoesObra]);
  const deputados = useMemo(() => {
    const f = normalizar(filtroDep.trim());
    const aqui = m ? normalizar(`${m.nome}/${m.uf}`) : "";
    const l = (p?.deputados?.lista ?? []).filter((d) => (!partidoDep || d.partido === partidoDep) && (!soNascidos || normalizar(d.nascimento || "") === aqui) && (!soComEmenda || !!d.emendas_cidade?.n) && (!f || normalizar(`${d.nome} ${d.nascimento || ""}`).includes(f)));
    return ordemDep === "emendas" ? [...l].sort((a, b) => (b.emendas_cidade?.empenhado ?? 0) - (a.emendas_cidade?.empenhado ?? 0)) : l;
  }, [p?.deputados, filtroDep, partidoDep, soNascidos, soComEmenda, ordemDep, m]);
  const comEmenda = (p?.deputados?.lista ?? []).filter((d) => d.emendas_cidade?.n).length;

  const licitacoes = useMemo(() => {
    const l = p?.licitacoes?.lista ?? [];
    const f = normalizar(filtroLic.trim());
    return f ? l.filter((x) => normalizar(`${x.objeto} ${x.orgao} ${x.unidade}`).includes(f)) : l;
  }, [p?.licitacoes, filtroLic]);

  // Sem município do gabinete e sem busca: escolher
  if (!alvo && !doGabinete.isLoading) {
    const sug = doGabinete.data?.sugestoes ?? [];
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <div>
          <h1 className="text-xl font-bold md:text-2xl">Município</h1>
          <p className="text-sm text-muted-foreground">Dados públicos da cidade: IBGE, licitações abertas, obras e deputados federais do estado.</p>
        </div>
        <Card className="border shadow-sm">
          <CardContent className="space-y-3 pt-5">
            <p className="text-sm font-medium">Qual é o município do gabinete?</p>
            {sug.length > 0 && (
              <div className="flex flex-wrap gap-2">
                <span className="w-full text-xs text-muted-foreground">Pelas demandas cadastradas, parece ser:</span>
                {sug.map((x) => <Button key={x.id} size="sm" variant="outline" disabled={!podeDefinir || definir.isPending} onClick={() => fixar(x)} className="gap-1.5"><Star className="h-3.5 w-3.5" /> {x.nome}/{x.uf}</Button>)}
              </div>
            )}
            <BuscaMunicipio onEscolher={(x) => (podeDefinir ? fixar(x) : escolher(x))} />
            <p className="text-[11px] text-muted-foreground">Escolha uma vez; o Início passa a mostrar os dados da cidade. Depois dá para consultar qualquer outro município pela busca.</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const ib = p?.ibge;
  return (
    <div className="max-w-[1400px] space-y-4 md:container md:mx-auto md:space-y-5 md:px-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-bold md:text-2xl">
            <Landmark className="h-5 w-5 text-muted-foreground" />
            {m ? `${m.nome}/${m.uf}` : <Skeleton className="h-7 w-48" />}
            {ehDoGabinete && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">município do gabinete</span>}
          </h1>
          <p className="text-sm text-muted-foreground">Dados públicos da cidade: emendas, parlamentares, licitações, obras e o que se fala dela no Congresso.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {m && !ehDoGabinete && meu && <Button size="sm" variant="ghost" asChild><Link to="/municipio">Voltar para {meu.nome}</Link></Button>}
          {m && !ehDoGabinete && podeDefinir && <Button size="sm" variant="outline" className="gap-1.5" disabled={definir.isPending} onClick={() => fixar(m)}><Star className="h-3.5 w-3.5" /> Definir como do gabinete</Button>}
          <BuscaMunicipio onEscolher={escolher} />
        </div>
      </div>

      {(painel.isLoading || (p?.atualizando?.length ?? 0) > 0) && (
        <div className="flex items-center gap-2 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-sm" role="status" aria-live="polite">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
          <span>{painel.isLoading
            ? "Buscando os dados públicos do município (IBGE, PNCP, Obrasgov e Câmara)… pode levar alguns segundos."
            : `Ainda atualizando ${p!.atualizando!.map((x) => (x === "licitacoes" ? "as licitações (PNCP)" : x === "obras" ? "as obras (Obrasgov)" : x === "deputados" ? "os dados dos deputados" : x === "camara_municipio" ? "as proposições na Câmara" : x === "emendas" ? "as emendas (Portal da Transparência)" : x)).join(" e ")} — essas fontes são lentas; a tela se atualiza sozinha.`}</span>
        </div>
      )}

      <Tabs value={aba} onValueChange={mudarAba}>
        <TabsList className="h-auto w-full justify-start gap-0.5 overflow-x-auto p-1">
          {([["geral", "Visão geral"], ["emendas", "Emendas"], ["parlamentares", "Parlamentares"], ["licitacoes", "Licitações"], ["obras", "Obras"], ["camara", "Na Câmara"]] as const).map(([v, r]) => (
            <TabsTrigger key={v} value={v} className="shrink-0 text-xs sm:text-sm">{r}</TabsTrigger>
          ))}
        </TabsList>

      <TabsContent value="geral" className="space-y-4">
      <VisaoGeral p={p} carregando={painel.isLoading} onAba={mudarAba} onParlamentar={(id) => abrirParlamentar("camara", id)} />
      {/* IBGE */}
      <Secao titulo="O município em números" icone={MapPin} fonte="IBGE" link={ib?.link} atualizado={ib?.atualizado_em} erro={ib?.erro}>
        {painel.isLoading ? <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">{[1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-16" />)}</div> : !ib ? <p className="text-sm text-muted-foreground">Sem dados do IBGE agora.</p> : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            <Numero rotulo="População estimada" valor={formatarNumero(ib.populacao_estimada?.valor)} detalhe={ib.populacao_estimada ? `estimativa ${ib.populacao_estimada.ano}` : undefined} />
            <Numero rotulo="População no Censo" valor={formatarNumero(ib.populacao_censo?.valor)} detalhe={ib.populacao_censo ? `Censo ${ib.populacao_censo.ano}` : undefined} />
            <Numero rotulo="Área" valor={ib.area_km2 ? `${ib.area_km2.valor.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} km²` : "–"} detalhe={ib.densidade ? `${ib.densidade.valor.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} hab/km²` : undefined} />
            <Numero rotulo="PIB" valor={formatarReais(ib.pib?.valor, true)} detalhe={ib.pib ? `ano ${ib.pib.ano}` : undefined} />
            <Numero rotulo="PIB por habitante" valor={formatarReais(ib.pib_per_capita)} />
          </div>
        )}
      </Secao>

      </TabsContent>

      <TabsContent value="licitacoes">
        {/* PNCP */}
        <Secao titulo={`Licitações com proposta aberta${p?.licitacoes ? ` · ${formatarNumero(p.licitacoes.total)}` : ""}`} icone={Gavel} fonte="PNCP" link={p?.licitacoes?.link}
          atualizado={p?.licitacoes?.atualizado_em} carregando={atualizando("licitacoes")} erro={p?.licitacoes?.erro}
          extra={p?.licitacoes?.lista?.length ? <Input value={filtroLic} onChange={(e) => setFiltroLic(e.target.value)} placeholder="Filtrar: asfalto, escola…" className="h-8 w-full text-xs sm:w-44" aria-label="Filtrar licitações" /> : undefined}>
          {!p?.licitacoes ? (
            atualizando("licitacoes") || painel.isLoading
              ? <div className="space-y-2">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-14" />)}<p className="text-xs text-muted-foreground">O PNCP demora para responder; os dados aparecem aqui em alguns instantes.</p></div>
              : <p className="text-sm text-muted-foreground">Sem dados do PNCP agora.</p>
          ) : licitacoes.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma licitação {filtroLic ? "com esse termo" : "com proposta aberta"}.</p> : (
            <ul className="divide-y">
              {(verTodasLic ? licitacoes : licitacoes.slice(0, 8)).map((l, i) => (
                <li key={`${l.link}-${i}`} className="py-2">
                  <a href={l.link} target="_blank" rel="noopener noreferrer" className="group block">
                    <p className="line-clamp-2 text-sm group-hover:underline">{l.objeto}</p>
                    <p className="mt-0.5 flex flex-wrap gap-x-2 text-[11px] text-muted-foreground">
                      <span className="truncate">{l.orgao}{l.esfera ? ` (${l.esfera})` : ""}</span>
                      <span>· {l.modalidade}</span>
                      {l.valor_estimado ? <span>· {formatarReais(l.valor_estimado)}</span> : null}
                      {l.encerra && <span className="text-amber-700 dark:text-amber-400">· propostas até {dataCurta(l.encerra)}</span>}
                      <ExternalLink className="h-3 w-3 opacity-0 group-hover:opacity-100" />
                    </p>
                  </a>
                </li>
              ))}
            </ul>
          )}
          {licitacoes.length > 8 && <button type="button" onClick={() => setVerTodasLic((v) => !v)} className="mt-1 w-full py-1 text-xs text-muted-foreground hover:text-foreground">{verTodasLic ? "Mostrar menos" : `Ver mais ${Math.min(licitacoes.length, 60) - 8}`}</button>}
          {p?.licitacoes && p.licitacoes.total > (p.licitacoes.lista?.length ?? 0) && <p className="mt-1 text-[11px] text-muted-foreground">Mostrando as {p.licitacoes.lista.length} que encerram primeiro. A lista completa está no <a href={p.licitacoes.link} target="_blank" rel="noopener noreferrer" className="underline">PNCP</a>.</p>}
        </Secao>

      </TabsContent>

      <TabsContent value="obras">
        {/* Obrasgov */}
        <Secao titulo={`Obras com recursos públicos${p?.obras ? ` · ${formatarNumero(p.obras.total)} registros` : ""}`} icone={HardHat} fonte="Obrasgov.br" link={p?.obras?.link}
          atualizado={p?.obras?.atualizado_em} carregando={atualizando("obras")} erro={p?.obras?.erro}
          extra={p?.obras?.lista?.length ? <Input value={filtroObra} onChange={(e) => setFiltroObra(e.target.value)} placeholder="Filtrar: escola, UBS…" className="h-8 w-full text-xs sm:w-44" aria-label="Filtrar obras" /> : undefined}>
          {!p?.obras ? (
            atualizando("obras") || painel.isLoading ? <div className="space-y-2">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-14" />)}</div> : <p className="text-sm text-muted-foreground">Sem dados do Obrasgov agora.</p>
          ) : p.obras.lista.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma obra cadastrada para o município.</p> : (
            <>
              <div className="mb-2 flex flex-wrap gap-1.5" role="group" aria-label="Filtrar por situação">
                {p.obras.situacoes.map((x) => {
                  const ativo = situacoesObra.has(x.situacao);
                  return (
                    <button key={x.situacao} type="button" aria-pressed={ativo}
                      onClick={() => setSituacoesObra((st) => { const n = new Set(st); if (n.has(x.situacao)) n.delete(x.situacao); else n.add(x.situacao); return n; })}
                      className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium ring-offset-background transition", corSituacao(x.situacao), ativo ? "ring-2 ring-primary ring-offset-1" : situacoesObra.size ? "opacity-50 hover:opacity-100" : "")}>
                      {x.situacao}: {x.n}
                    </button>
                  );
                })}
                {(situacoesObra.size > 0 || filtroObra) && <button type="button" onClick={() => { setSituacoesObra(new Set()); setFiltroObra(""); }} className="px-1 text-[11px] text-muted-foreground underline">limpar</button>}
              </div>
              {obras.length === 0 ? <p className="py-2 text-sm text-muted-foreground">Nenhuma obra com esse filtro.</p> : (
                <ul className="divide-y">
                  {(verTodasObras ? obras : obras.slice(0, 8)).map((o) => (
                    <li key={o.id}>
                      <button type="button" onClick={() => setObraAberta(o.id)} className="group flex w-full items-start gap-2 py-2 text-left">
                        <span className="min-w-0 flex-1">
                          <span className="line-clamp-2 text-sm group-hover:underline">{o.nome}</span>
                          <span className="mt-0.5 flex flex-wrap gap-x-2 text-[11px] text-muted-foreground">
                            {o.responsavel && <span className="truncate">{o.responsavel}</span>}
                            {o.valor_previsto ? <span>· {formatarReais(o.valor_previsto)}{o.fontes.length ? ` (${o.fontes.join(", ").toLowerCase()})` : ""}</span> : null}
                            {o.fim_previsto && <span>· previsão {dataCurta(o.fim_previsto)}</span>}
                          </span>
                        </span>
                        <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium", corSituacao(o.situacao))}>{o.situacao}</span>
                        <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {obras.length > 8 && <button type="button" onClick={() => setVerTodasObras((v) => !v)} className="mt-1 w-full py-1 text-xs text-muted-foreground hover:text-foreground">{verTodasObras ? "Mostrar menos" : `Ver mais ${obras.length - 8}`}</button>}
              <p className="mt-1 text-[11px] text-muted-foreground">Toque numa obra para ver execução, prazos, valores e contratos. Amostra de {p.obras.amostra} obras (em execução primeiro); consulta completa no <a href={p.obras.link} target="_blank" rel="noopener noreferrer" className="underline">Obrasgov.br</a>.</p>
            </>
          )}
        </Secao>
      </TabsContent>

      <TabsContent value="parlamentares" className="space-y-4">
      {/* Senado: senadores do estado */}
      <Secao titulo={`Senadores${senadores.data?.length ? ` de ${senadores.data[0].uf} · ${senadores.data.length}` : ""}`} icone={Landmark} fonte="Senado Federal" link="https://www25.senado.leg.br/web/senadores">
        {senadores.isLoading ? <Skeleton className="h-16" /> : !senadores.data?.length ? <p className="text-sm text-muted-foreground">Sem dados do Senado agora.</p> : (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {senadores.data.map((sn) => (
              <button key={sn.id} type="button" onClick={() => abrirParlamentar("senado", sn.id)} className="flex items-center gap-2.5 rounded-lg border p-2 text-left hover:border-primary/40 hover:bg-muted/40">
                <img src={sn.foto} alt="" loading="lazy" className="h-11 w-11 shrink-0 rounded-full bg-muted object-cover" />
                <span className="min-w-0 flex-1 leading-tight"><span className="block truncate text-sm font-medium">{sn.nome}</span><span className="block truncate text-[11px] text-muted-foreground">{sn.partido} · senador(a)</span>{sn.telefone && <span className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground"><Phone className="h-3 w-3" /> {sn.telefone}</span>}</span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
              </button>
            ))}
          </div>
        )}
      </Secao>

      {/* Câmara: deputados do estado */}
      <Secao titulo={`Deputados federais${p?.deputados ? ` de ${p.deputados.uf} · ${p.deputados.total}` : ""}`} icone={Users} fonte="Câmara dos Deputados" link="https://www.camara.leg.br/deputados/quem-sao"
        atualizado={p?.deputados?.atualizado_em} carregando={atualizando("deputados")} erro={p?.deputados?.erro}
        extra={p?.deputados ? <Input value={filtroDep} onChange={(e) => setFiltroDep(e.target.value)} placeholder="Buscar nome ou cidade natal…" className="h-8 w-full text-xs sm:w-52" aria-label="Buscar deputado" /> : undefined}>
        {!p?.deputados ? (painel.isLoading ? <Skeleton className="h-24" /> : <p className="text-sm text-muted-foreground">Sem dados da Câmara agora.</p>) : (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filtrar por partido">
              {m && (p.deputados.nascidos_aqui ?? 0) > 0 && (
                <button type="button" aria-pressed={soNascidos} onClick={() => setSoNascidos((v) => !v)}
                  className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium", soNascidos ? "border-primary bg-primary text-primary-foreground" : "border-primary/40 text-primary hover:bg-primary/10")}>
                  <MapPin className="h-3 w-3" /> Nascidos em {m.nome}: {p.deputados.nascidos_aqui}
                </button>
              )}
              {p.deputados.por_partido.map((x) => (
                <button key={x.partido} type="button" aria-pressed={partidoDep === x.partido} onClick={() => setPartidoDep((v) => (v === x.partido ? null : x.partido))}
                  className={cn("rounded-full border px-2 py-0.5 text-[11px]", partidoDep === x.partido ? "border-foreground bg-foreground text-background" : "hover:bg-muted")}>
                  {x.partido} <strong className="tabular-nums">{x.n}</strong>
                </button>
              ))}
              {comEmenda > 0 && (
                <button type="button" aria-pressed={soComEmenda} onClick={() => setSoComEmenda((v) => !v)}
                  className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium", soComEmenda ? "border-emerald-600 bg-emerald-600 text-white" : "border-emerald-600/40 text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/30")}>
                  <Banknote className="h-3 w-3" /> Mandaram emendas para a cidade: {comEmenda}
                </button>
              )}
              {comEmenda > 0 && (
                <select value={ordemDep} onChange={(e) => setOrdemDep(e.target.value as "nome" | "emendas")} className="h-7 rounded-full border bg-background px-2 text-[11px]" aria-label="Ordenar deputados">
                  <option value="nome">Ordem: nome</option>
                  <option value="emendas">Ordem: mais emendas para a cidade</option>
                </select>
              )}
              {(partidoDep || soNascidos || soComEmenda || filtroDep) && <button type="button" onClick={() => { setPartidoDep(null); setSoNascidos(false); setSoComEmenda(false); setFiltroDep(""); }} className="px-1 text-[11px] text-muted-foreground underline">limpar</button>}
            </div>
            {deputados.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum deputado com esse filtro.</p> : (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {deputados.map((d) => (
                  <button key={d.id} type="button" onClick={() => abrirParlamentar("camara", d.id)} className="flex items-center gap-2.5 rounded-lg border p-2 text-left hover:border-primary/40 hover:bg-muted/40">
                    <img src={d.foto} alt="" loading="lazy" className="h-11 w-11 shrink-0 rounded-full bg-muted object-cover" />
                    <span className="min-w-0 flex-1 leading-tight">
                      <span className="block truncate text-sm font-medium">{d.nome}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">{d.partido}{d.nascimento ? ` · nasceu em ${d.nascimento}` : ""}</span>
                      {d.emendas_cidade?.n ? <span className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400"><Banknote className="h-3 w-3" /> {formatarReais(d.emendas_cidade.empenhado, true)} para a cidade</span>
                        : d.telefone && <span className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground"><Phone className="h-3 w-3" /> {d.telefone}</span>}
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                  </button>
                ))}
              </div>
            )}
            <p className="mt-2 text-[11px] text-muted-foreground">Toque num deputado para ver contato do gabinete, comissões, proposições recentes e as que citam {m?.nome ?? "o município"}.</p>
          </>
        )}
      </Secao>

      </TabsContent>

      <TabsContent value="emendas">
      {/* Emendas parlamentares (Portal da Transparência) */}
      <Secao titulo={`Emendas parlamentares para ${m?.nome ?? "o município"}`} icone={Banknote} fonte="Portal da Transparência (CGU)" link={p?.emendas?.link}
        atualizado={p?.emendas?.atualizado_em} carregando={atualizando("emendas")} erro={p?.emendas?.erro}>
        <EmendasDoMunicipio dados={p?.emendas} municipio={m?.nome ?? "a cidade"} carregando={painel.isLoading || atualizando("emendas")}
          onAbrirDeputado={(id) => abrirParlamentar("camara", id)} deputados={p?.deputados?.lista ?? []} />
      </Secao>

      </TabsContent>

      <TabsContent value="camara">
      {/* Câmara: proposições que citam a cidade */}
      <Secao titulo={`Na Câmara sobre ${m?.nome ?? "o município"}`} icone={FileText} fonte="Câmara dos Deputados" link={p?.camara_municipio?.link}
        atualizado={p?.camara_municipio?.atualizado_em} carregando={atualizando("camara_municipio")} erro={p?.camara_municipio?.erro}>
        {!p?.camara_municipio ? (
          atualizando("camara_municipio") || painel.isLoading ? <Skeleton className="h-20" /> : <p className="text-sm text-muted-foreground">Sem dados da Câmara agora.</p>
        ) : <ListaProposicoes itens={p.camara_municipio.lista} vazio={`Nenhuma proposição recente cita ${m?.nome ?? "o município"}.`} />}
        {p?.camara_municipio && <p className="mt-1 text-[11px] text-muted-foreground">Projetos, requerimentos e indicações que mencionam o nome da cidade (pode trazer homônimos de outros estados).</p>}
      </Secao>

      </TabsContent>
      </Tabs>

      <FichaObra id={obraAberta} onFechar={() => setObraAberta(null)} />

      {painel.isError && (
        <div className="flex items-center justify-between rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2 text-sm dark:bg-amber-950/30">
          <span>{(painel.error as Error)?.message}</span>
          <Button size="sm" variant="ghost" className="gap-1" onClick={() => painel.refetch()}><RefreshCw className="h-3.5 w-3.5" /> Tentar de novo</Button>
        </div>
      )}
      <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><Building2 className="h-3.5 w-3.5" /> Dados abertos do governo, guardados por algumas horas para a tela abrir rápido. Pergunte ao Jotinha: "quais licitações de asfalto estão abertas?".</p>
    </div>
  );
}
