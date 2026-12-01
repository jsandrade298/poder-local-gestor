import { useMemo, useState } from "react";
import { ArrowRightLeft, ChevronRight, Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { formatarNumero, formatarReais, type Emenda, type EmendasDeputado, type EmendasMunicipio, type Pix, type Soma } from "@/hooks/useDadosPublicos";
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

function ListaPix({ itens, mostrarDestino }: { itens: Pix[]; mostrarDestino?: boolean }) {
  const [todas, setTodas] = useState(false);
  if (!itens.length) return <p className="text-sm text-muted-foreground">Nenhuma emenda Pix com esse filtro.</p>;
  return (
    <>
      <ul className="divide-y">
        {(todas ? itens : itens.slice(0, 10)).map((x, k) => (
          <li key={`${x.plano}-${k}`} className={cn("py-1.5 text-sm", x.do_municipio && "bg-primary/5 -mx-2 px-2 rounded")}>
            <div className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 truncate">{mostrarDestino ? `${x.beneficiario.replace(/^MUNICIPIO DE /i, "")}/${x.uf}` : x.parlamentar}{x.do_municipio && <span className="ml-1.5 rounded bg-primary px-1 text-[10px] font-semibold text-primary-foreground">nossa cidade</span>}</span>
              <span className="shrink-0 text-xs font-semibold tabular-nums">{formatarReais(x.valor)}</span>
            </div>
            <p className="text-[11px] text-muted-foreground">{[x.ano, x.areas.join(", "), x.situacao.toLowerCase(), x.investimento && x.custeio ? `investimento ${formatarReais(x.investimento, true)} + custeio ${formatarReais(x.custeio, true)}` : x.investimento ? "investimento" : x.custeio ? "custeio" : ""].filter(Boolean).join(" · ")}{x.impedimento ? ` · impedimento: ${x.impedimento}` : ""}</p>
          </li>
        ))}
      </ul>
      {itens.length > 10 && <button type="button" onClick={() => setTodas((v) => !v)} className="mt-1 w-full py-1 text-xs text-muted-foreground hover:text-foreground">{todas ? "Mostrar menos" : `Ver mais ${itens.length - 10}`}</button>}
    </>
  );
}

const paraBarra = (x: { nome: string; valor: number; n: number }) => ({ nome: x.nome, empenhado: x.valor, liquidado: 0, pago: 0, n: x.n });

export function EmendasDoMunicipio({ dados, municipio, carregando, onAbrirDeputado, deputados }: {
  dados: EmendasMunicipio | null | undefined; municipio: string; carregando: boolean;
  onAbrirDeputado: (id: number) => void; deputados: { id: number; nome: string }[];
}) {
  const [ano, setAno] = useState<number | null>(null);
  const [funcao, setFuncao] = useState<string | null>(null);
  const [texto, setTexto] = useState("");
  const t = normalizar(texto.trim());
  const filtrando = !!(ano || funcao || t);
  const filtradas = useMemo(() => (dados?.lista ?? []).filter((e) => (!ano || e.ano === ano) && (!funcao || e.funcao === funcao) && (!t || normalizar(`${e.autor} ${e.funcao} ${e.subfuncao} ${e.tipo}`).includes(t))), [dados, ano, funcao, t]);
  const pixFiltrado = useMemo(() => (dados?.pix?.lista ?? []).filter((x) => (!ano || x.ano === ano) && (!funcao || x.areas.includes(funcao)) && (!t || normalizar(`${x.parlamentar} ${x.areas.join(" ")} ${x.situacao}`).includes(t))), [dados, ano, funcao, t]);
  const ranking = useMemo(() => {
    if (!dados) return [];
    if (!filtrando) return dados.quem_mandou.map((q) => ({ nome: q.nome, empenhado: q.total, liquidado: 0, pago: q.pago, n: q.n, extra: [q.partido, q.pix ? `Pix ${formatarReais(q.pix, true)}` : ""].filter(Boolean).join(" · ") }));
    const g = new Map<string, number>();
    filtradas.forEach((e) => g.set(e.autor, (g.get(e.autor) || 0) + e.empenhado));
    pixFiltrado.forEach((x) => g.set(x.parlamentar, (g.get(x.parlamentar) || 0) + x.valor));
    return [...g.entries()].map(([nome, v]) => ({ nome, empenhado: v, liquidado: 0, pago: 0, n: 0 })).sort((a, b) => b.empenhado - a.empenhado);
  }, [dados, filtradas, pixFiltrado, filtrando]);

  if (!dados) {
    return carregando
      ? <div className="space-y-2"><p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin text-primary" /> Buscando as emendas no Portal da Transparência e no Transferegov…</p>{[1, 2].map((i) => <Skeleton key={i} className="h-16" />)}</div>
      : <p className="text-sm text-muted-foreground">Sem dados de emendas agora.</p>;
  }
  const abrir = (nome: string) => {
    const d = deputados.find((x) => normalizar(x.nome) === normalizar(nome)) ?? dados.quem_mandou.find((x) => x.id && normalizar(x.nome) === normalizar(nome));
    if (d?.id) onAbrirDeputado(d.id);
  };
  const funcoes = [...new Set([...dados.pix.por_area.map((f) => f.nome), ...dados.por_funcao.map((f) => f.nome)])].filter((f) => f !== "Não informado");
  const anos = [...new Set([...dados.anos, ...dados.pix.por_ano.map((a) => Number(a.nome)).filter(Boolean)])].sort((a, b) => b - a).slice(0, 6);
  const somaPix = pixFiltrado.reduce((s, x) => s + x.valor, 0);
  const somaPortal = filtradas.reduce((s, e) => s + e.empenhado, 0);
  return (
    <div className="space-y-4">
      {(!dados.completo || dados.pix.atualizando) && (
        <div className="space-y-1">
          <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin text-primary" /> {dados.pix.atualizando ? "Buscando as emendas Pix no Transferegov… " : ""}{!dados.completo ? `Consultando os deputados no Portal: ${dados.progresso.feitos} de ${dados.progresso.total} (o Portal limita as consultas por minuto; a tela se atualiza sozinha).` : ""}</p>
          {!dados.completo && <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary transition-all" style={{ width: `${pct(dados.progresso.feitos, dados.progresso.total)}%` }} /></div>}
        </div>
      )}
      <Filtros anos={anos} ano={ano} setAno={setAno} funcoes={funcoes} funcao={funcao} setFuncao={setFuncao} texto={texto} setTexto={setTexto} placeholder="Filtrar: parlamentar, área, situação…" />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {([["Total destinado", formatarReais(somaPix + somaPortal, true)], ["Emendas Pix (prefeitura)", formatarReais(somaPix, true)], ["Com local na cidade", formatarReais(somaPortal, true)], ["Parlamentares", formatarNumero(ranking.length)]] as const).map(([r, v]) => (
          <div key={r} className="rounded-lg border bg-card px-3 py-2"><div className="text-[11px] text-muted-foreground">{r}</div><div className="text-base font-bold tabular-nums">{v}</div></div>
        ))}
      </div>
      {dados.para_o_estado.n > 0 && !filtrando && <p className="text-[11px] text-muted-foreground">Os deputados do estado ainda têm {formatarReais(dados.para_o_estado.empenhado, true)} em emendas para o estado inteiro e muitas marcadas como "múltiplo" — o destino final dessas não aparece no Portal.</p>}

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <h4 className="mb-2 text-xs font-semibold text-muted-foreground">Quem mais destinou para {municipio}</h4>
          {ranking.length ? <Barras itens={ranking} onClique={abrir} /> : <p className="text-sm text-muted-foreground">Nenhum parlamentar com emendas para a cidade nesse filtro.</p>}
          {ranking.length > 0 && <p className="mt-1.5 text-[11px] text-muted-foreground">Soma das emendas Pix e das que têm a cidade como local. Toque num deputado para abrir a ficha.</p>}
        </div>
        <div>
          <h4 className="mb-2 text-xs font-semibold text-muted-foreground">Emendas Pix por área</h4>
          {dados.pix.por_area.length ? <Barras itens={(filtrando ? Object.entries(pixFiltrado.reduce((g: Record<string, number>, x) => { x.areas.forEach((a) => { g[a] = (g[a] || 0) + x.valor; }); return g; }, {})).map(([nome, valor]) => ({ nome, valor, n: 0 })).sort((a, b) => b.valor - a.valor) : dados.pix.por_area).map(paraBarra)} onClique={(f) => setFuncao(funcao === f ? null : f)} />
            : <p className="text-sm text-muted-foreground">Sem emendas Pix para a prefeitura.</p>}
        </div>
      </div>

      {dados.cruzamento.length > 0 && !filtrando && (
        <div>
          <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground"><ArrowRightLeft className="h-3.5 w-3.5" /> Demandas do gabinete × emendas, por área</h4>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[460px] text-xs">
              <thead className="bg-muted/50 text-left text-muted-foreground"><tr><th className="px-2.5 py-1.5 font-medium">Área do gabinete</th><th className="px-2.5 py-1.5 text-right font-medium">Demandas abertas</th><th className="px-2.5 py-1.5 text-right font-medium">Emendas Pix</th><th className="px-2.5 py-1.5 text-right font-medium">Com local na cidade</th></tr></thead>
              <tbody className="divide-y">
                {dados.cruzamento.slice(0, 12).map((c) => (
                  <tr key={c.area} className={cn(c.demandas_abertas >= 5 && !c.n && !c.pix_n && "bg-amber-50 dark:bg-amber-950/20")}>
                    <td className="px-2.5 py-1.5">{c.area}{c.funcao ? <span className="text-muted-foreground"> · {c.funcao}</span> : null}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">{formatarNumero(c.demandas_abertas)}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">{c.pix_n ? formatarReais(c.pix, true) : "—"}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">{c.n ? formatarReais(c.empenhado, true) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">Em amarelo: áreas com muitas demandas e nenhuma emenda — bom ponto para buscar recursos com os parlamentares.</p>
        </div>
      )}

      <div>
        <h4 className="mb-1 text-xs font-semibold text-muted-foreground">Emendas Pix para a prefeitura · {formatarNumero(pixFiltrado.length)} <span className="font-normal">(Transferegov)</span></h4>
        {dados.pix.erro && <p className="text-xs text-amber-700 dark:text-amber-400">{dados.pix.erro}</p>}
        <ListaPix itens={pixFiltrado} />
      </div>
      <div>
        <h4 className="mb-1 text-xs font-semibold text-muted-foreground">Emendas com {municipio} como local do gasto · {formatarNumero(filtradas.length)} <span className="font-normal">(Portal da Transparência)</span></h4>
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
  if (!dados.totais.n && !dados.pix?.totais.n) return <p className="text-sm text-muted-foreground">Nenhuma emenda encontrada.</p>;
  const filtrando = !!(ano || funcao || texto.trim() || soCidade);
  return (
    <div className="space-y-3">
      {dados.para_o_municipio && (
        <button type="button" onClick={() => setSoCidade((v) => !v)} aria-pressed={soCidade}
          className={cn("flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-sm", soCidade ? "border-primary bg-primary/10" : "border-primary/30 bg-primary/5 hover:bg-primary/10")}>
          <span>Para <strong>{dados.para_o_municipio.municipio}</strong>: {formatarReais(dados.para_o_municipio.empenhado + (dados.pix?.para_o_municipio?.valor ?? 0))} em {dados.para_o_municipio.n + (dados.pix?.para_o_municipio?.n ?? 0)} emenda(s){dados.pix?.para_o_municipio?.n ? ` (${formatarReais(dados.pix.para_o_municipio.valor, true)} em Pix)` : ""}</span>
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
      {dados.pix?.totais.n > 0 && (
        <div className="space-y-2 border-t pt-3">
          <h4 className="text-xs font-semibold text-muted-foreground">Emendas Pix (transferências especiais) · {formatarReais(dados.pix.totais.valor, true)} em {dados.pix.totais.n}</h4>
          {dados.pix.para_o_municipio && dados.pix.para_o_municipio.n > 0 && <p className="text-sm">Para a nossa cidade: <strong>{formatarReais(dados.pix.para_o_municipio.valor)}</strong> em {dados.pix.para_o_municipio.n} emenda(s).</p>}
          <h5 className="text-[11px] font-medium text-muted-foreground">Principais destinos</h5>
          <Barras itens={dados.pix.por_destino.map(paraBarra)} max={6} />
          <ListaPix itens={(ano ? dados.pix.lista.filter((x) => x.ano === ano) : dados.pix.lista).filter((x) => !soCidade || x.do_municipio)} mostrarDestino />
        </div>
      )}
      <p className="text-[11px] text-muted-foreground">Fontes: <a href={dados.link} target="_blank" rel="noopener noreferrer" className="underline">Portal da Transparência</a> ({dados.anos.join(" e ")}) e Transferegov (emendas Pix).</p>
    </div>
  );
}
