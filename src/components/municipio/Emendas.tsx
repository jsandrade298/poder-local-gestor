import { useMemo, useState } from "react";
import { ArrowRightLeft, ChevronRight, Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { formatarNumero, formatarReais, type Emenda, type EmendasDeputado, type EmendasMunicipio, type Soma } from "@/hooks/useDadosPublicos";
import { cn } from "@/lib/utils";

/** Emendas parlamentares (Portal da Transparência) — no município e na ficha do deputado. */

const normalizar = (t: string) => (t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const somar = (xs: Emenda[]): Soma => xs.reduce((t, e) => ({ empenhado: t.empenhado + e.empenhado, liquidado: t.liquidado + e.liquidado, pago: t.pago + e.pago_total, n: t.n + 1 }), { empenhado: 0, liquidado: 0, pago: 0, n: 0 });
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

function Totais({ t, rotuloExtra }: { t: Soma; rotuloExtra?: string }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {([["Empenhado", formatarReais(t.empenhado, true)], ["Pago", formatarReais(t.pago, true)], ["% pago", `${pct(t.pago, t.empenhado)}%`], [rotuloExtra || "Emendas", formatarNumero(t.n)]] as const).map(([r, v]) => (
        <div key={r} className="rounded-lg border bg-card px-3 py-2"><div className="text-[11px] text-muted-foreground">{r}</div><div className="text-base font-bold tabular-nums">{v}</div></div>
      ))}
    </div>
  );
}

/** Barras horizontais simples (valor empenhado, com o pago por dentro). */
function Barras({ itens, onClique, max = 8 }: { itens: (Soma & { nome: string; extra?: string })[]; onClique?: (nome: string) => void; max?: number }) {
  const maior = Math.max(1, ...itens.map((i) => i.empenhado));
  return (
    <ul className="space-y-1.5">
      {itens.slice(0, max).map((i) => (
        <li key={i.nome}>
          <button type="button" disabled={!onClique} onClick={() => onClique?.(i.nome)} className={cn("w-full text-left", onClique && "group")}>
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="min-w-0 truncate group-hover:underline">{i.nome}{i.extra ? <span className="text-muted-foreground"> · {i.extra}</span> : null}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">{formatarReais(i.empenhado, true)}</span>
            </div>
            <div className="mt-0.5 h-2 overflow-hidden rounded-full bg-muted">
              <div className="relative h-full rounded-full bg-primary/35" style={{ width: `${(i.empenhado / maior) * 100}%` }}>
                <div className="absolute inset-y-0 left-0 rounded-full bg-primary" style={{ width: `${pct(i.pago, i.empenhado)}%` }} />
              </div>
            </div>
          </button>
        </li>
      ))}
    </ul>
  );
}

function ListaEmendas({ itens, mostrarAutor, destacar }: { itens: Emenda[]; mostrarAutor?: boolean; destacar?: boolean }) {
  const [todas, setTodas] = useState(false);
  if (!itens.length) return <p className="text-sm text-muted-foreground">Nenhuma emenda com esse filtro.</p>;
  return (
    <>
      <ul className="divide-y">
        {(todas ? itens : itens.slice(0, 10)).map((e, k) => (
          <li key={`${e.codigo}-${k}`} className={cn("py-1.5 text-sm", destacar && e.do_municipio && "bg-primary/5 -mx-2 px-2 rounded")}>
            <div className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 truncate">{mostrarAutor ? e.autor : e.local}{destacar && e.do_municipio && <span className="ml-1.5 rounded bg-primary px-1 text-[10px] font-semibold text-primary-foreground">nossa cidade</span>}</span>
              <span className="shrink-0 text-xs font-semibold tabular-nums">{formatarReais(e.empenhado)}</span>
            </div>
            <p className="text-[11px] text-muted-foreground">{[e.ano, e.funcao, e.subfuncao, e.tipo.replace(/^Emenda\s*/i, "")].filter(Boolean).join(" · ")} · pago {formatarReais(e.pago_total)} ({pct(e.pago_total, e.empenhado)}%)</p>
          </li>
        ))}
      </ul>
      {itens.length > 10 && <button type="button" onClick={() => setTodas((v) => !v)} className="mt-1 w-full py-1 text-xs text-muted-foreground hover:text-foreground">{todas ? "Mostrar menos" : `Ver mais ${itens.length - 10}`}</button>}
    </>
  );
}

function Filtros({ anos, ano, setAno, funcoes, funcao, setFuncao, texto, setTexto, placeholder }: {
  anos: number[]; ano: number | null; setAno: (a: number | null) => void; funcoes: string[]; funcao: string | null; setFuncao: (f: string | null) => void; texto: string; setTexto: (t: string) => void; placeholder: string;
}) {
  const chip = (ativo: boolean) => cn("rounded-full border px-2.5 py-0.5 text-[11px]", ativo ? "border-foreground bg-foreground text-background" : "hover:bg-muted");
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={chip(ano === null)} onClick={() => setAno(null)}>Todos os anos</button>
        {anos.map((a) => <button key={a} type="button" className={chip(ano === a)} onClick={() => setAno(ano === a ? null : a)}>{a}</button>)}
        <Input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder={placeholder} className="ml-auto h-8 w-full text-xs sm:w-56" aria-label="Filtrar emendas" />
      </div>
      {funcoes.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {funcoes.slice(0, 12).map((f) => <button key={f} type="button" className={chip(funcao === f)} onClick={() => setFuncao(funcao === f ? null : f)}>{f}</button>)}
        </div>
      )}
    </div>
  );
}

export function EmendasDoMunicipio({ dados, municipio, carregando, onAbrirDeputado, deputados }: {
  dados: EmendasMunicipio | null | undefined; municipio: string; carregando: boolean;
  onAbrirDeputado: (id: number) => void; deputados: { id: number; nome: string }[];
}) {
  const [ano, setAno] = useState<number | null>(null);
  const [funcao, setFuncao] = useState<string | null>(null);
  const [texto, setTexto] = useState("");
  const filtradas = useMemo(() => {
    const t = normalizar(texto.trim());
    return (dados?.lista ?? []).filter((e) => (!ano || e.ano === ano) && (!funcao || e.funcao === funcao) && (!t || normalizar(`${e.autor} ${e.funcao} ${e.subfuncao} ${e.tipo}`).includes(t)));
  }, [dados, ano, funcao, texto]);
  const filtrando = !!(ano || funcao || texto.trim());
  const ranking = useMemo(() => {
    if (!dados) return [];
    if (!filtrando) return dados.por_autor.map((a) => ({ ...a, extra: a.partido }));
    const g = new Map<string, Emenda[]>();
    filtradas.forEach((e) => g.set(e.autor, [...(g.get(e.autor) ?? []), e]));
    return [...g.entries()].map(([nome, es]) => ({ nome, ...somar(es) })).sort((a, b) => b.empenhado - a.empenhado);
  }, [dados, filtradas, filtrando]);
  const porFuncao = useMemo(() => {
    const g = new Map<string, Emenda[]>();
    filtradas.forEach((e) => g.set(e.funcao || "Não informado", [...(g.get(e.funcao || "Não informado") ?? []), e]));
    return [...g.entries()].map(([nome, es]) => ({ nome, ...somar(es) })).sort((a, b) => b.empenhado - a.empenhado);
  }, [filtradas]);

  if (!dados) {
    return carregando
      ? <div className="space-y-2"><p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin text-primary" /> Buscando as emendas de cada deputado no Portal da Transparência…</p>{[1, 2].map((i) => <Skeleton key={i} className="h-16" />)}</div>
      : <p className="text-sm text-muted-foreground">Sem dados de emendas agora.</p>;
  }
  const abrir = (nome: string) => {
    const d = deputados.find((x) => normalizar(x.nome) === normalizar(nome)) ?? dados.por_autor.find((x) => normalizar(x.nome) === normalizar(nome));
    if (d) onAbrirDeputado(d.id);
  };
  const funcoes = dados.por_funcao.map((f) => f.nome);
  const total = filtrando ? somar(filtradas) : dados.totais;
  return (
    <div className="space-y-4">
      {!dados.completo && (
        <div className="space-y-1">
          <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin text-primary" /> Consultando os deputados no Portal da Transparência: {dados.progresso.feitos} de {dados.progresso.total} (o Portal limita as consultas por minuto; a tela se atualiza sozinha).</p>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary transition-all" style={{ width: `${pct(dados.progresso.feitos, dados.progresso.total)}%` }} /></div>
        </div>
      )}
      <Filtros anos={dados.anos} ano={ano} setAno={setAno} funcoes={funcoes} funcao={funcao} setFuncao={setFuncao} texto={texto} setTexto={setTexto} placeholder="Filtrar: deputado, área, tipo…" />
      <Totais t={total} />
      {dados.para_o_estado.n > 0 && !filtrando && <p className="text-[11px] text-muted-foreground">Além disso, {formatarReais(dados.para_o_estado.empenhado, true)} em emendas destinadas ao estado inteiro (que podem chegar à cidade por programas estaduais).</p>}

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <h4 className="mb-2 text-xs font-semibold text-muted-foreground">Quem mais destinou para {municipio}</h4>
          {ranking.length ? <Barras itens={ranking} onClique={abrir} /> : <p className="text-sm text-muted-foreground">Nenhum deputado com emendas para a cidade nesse filtro.</p>}
          {ranking.length > 0 && <p className="mt-1.5 text-[11px] text-muted-foreground">Barra clara = empenhado; escura = já pago. Toque num nome para abrir a ficha.</p>}
        </div>
        <div>
          <h4 className="mb-2 text-xs font-semibold text-muted-foreground">Por área do orçamento</h4>
          {porFuncao.length ? <Barras itens={porFuncao} onClique={(f) => setFuncao(funcao === f ? null : f)} /> : <p className="text-sm text-muted-foreground">Sem emendas nesse filtro.</p>}
        </div>
      </div>

      {dados.cruzamento.length > 0 && !filtrando && (
        <div>
          <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground"><ArrowRightLeft className="h-3.5 w-3.5" /> Demandas do gabinete × emendas, por área</h4>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[420px] text-xs">
              <thead className="bg-muted/50 text-left text-muted-foreground"><tr><th className="px-2.5 py-1.5 font-medium">Área do gabinete</th><th className="px-2.5 py-1.5 text-right font-medium">Demandas abertas</th><th className="px-2.5 py-1.5 text-right font-medium">Emendas (empenhado)</th><th className="px-2.5 py-1.5 text-right font-medium">Pago</th></tr></thead>
              <tbody className="divide-y">
                {dados.cruzamento.slice(0, 12).map((c) => (
                  <tr key={c.area} className={cn(c.demandas_abertas >= 5 && !c.n && "bg-amber-50 dark:bg-amber-950/20")}>
                    <td className="px-2.5 py-1.5">{c.area}{c.funcao ? <span className="text-muted-foreground"> · {c.funcao}</span> : null}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">{formatarNumero(c.demandas_abertas)}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">{c.n ? formatarReais(c.empenhado, true) : "—"}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">{c.n ? formatarReais(c.pago, true) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">Em amarelo: áreas com muitas demandas e nenhuma emenda — bom ponto para buscar recursos com os deputados.</p>
        </div>
      )}

      <div>
        <h4 className="mb-1 text-xs font-semibold text-muted-foreground">Emendas · {formatarNumero(filtradas.length)}</h4>
        <ListaEmendas itens={filtradas} mostrarAutor />
      </div>
      <p className="text-[11px] text-muted-foreground">{dados.obs}</p>
    </div>
  );
}

export function EmendasNaFicha({ dados, carregando, erro }: { dados: EmendasDeputado | undefined; carregando: boolean; erro?: string }) {
  const [ano, setAno] = useState<number | null>(null);
  const [funcao, setFuncao] = useState<string | null>(null);
  const [texto, setTexto] = useState("");
  const [soCidade, setSoCidade] = useState(false);
  const filtradas = useMemo(() => {
    const t = normalizar(texto.trim());
    return (dados?.lista ?? []).filter((e) => (!ano || e.ano === ano) && (!funcao || e.funcao === funcao) && (!soCidade || e.do_municipio) && (!t || normalizar(`${e.local} ${e.funcao} ${e.subfuncao} ${e.tipo}`).includes(t)));
  }, [dados, ano, funcao, texto, soCidade]);
  if (carregando) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin text-primary" /> Buscando as emendas no Portal da Transparência…</p>;
  if (erro || !dados) return <p className="text-sm text-muted-foreground">{erro || "Sem dados de emendas agora."}</p>;
  if (!dados.totais.n) return <p className="text-sm text-muted-foreground">Nenhuma emenda encontrada em {dados.anos.join(" e ")}.</p>;
  const filtrando = !!(ano || funcao || texto.trim() || soCidade);
  return (
    <div className="space-y-3">
      {dados.para_o_municipio && (
        <button type="button" onClick={() => setSoCidade((v) => !v)} aria-pressed={soCidade}
          className={cn("flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-sm", soCidade ? "border-primary bg-primary/10" : "border-primary/30 bg-primary/5 hover:bg-primary/10")}>
          <span>Para <strong>{dados.para_o_municipio.municipio}</strong>: {formatarReais(dados.para_o_municipio.empenhado)} em {dados.para_o_municipio.n} emenda(s) · pago {formatarReais(dados.para_o_municipio.pago)}</span>
          <ChevronRight className={cn("h-4 w-4 shrink-0 transition", soCidade && "rotate-90")} />
        </button>
      )}
      <Filtros anos={dados.anos} ano={ano} setAno={setAno} funcoes={dados.por_funcao.map((f) => f.nome)} funcao={funcao} setFuncao={setFuncao} texto={texto} setTexto={setTexto} placeholder="Filtrar: cidade, área…" />
      <Totais t={filtrando ? somar(filtradas) : dados.totais} />
      {!filtrando && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div><h4 className="mb-2 text-xs font-semibold text-muted-foreground">Principais destinos</h4><Barras itens={dados.por_local} max={6} /></div>
          <div><h4 className="mb-2 text-xs font-semibold text-muted-foreground">Áreas</h4><Barras itens={dados.por_funcao} onClique={setFuncao} max={6} /></div>
        </div>
      )}
      <ListaEmendas itens={filtradas} destacar />
      <p className="text-[11px] text-muted-foreground">Fonte: <a href={dados.link} target="_blank" rel="noopener noreferrer" className="underline">Portal da Transparência</a> · {dados.anos.join(" e ")}.</p>
    </div>
  );
}
