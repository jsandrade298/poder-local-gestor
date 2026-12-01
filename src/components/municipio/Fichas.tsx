import type { ReactNode } from "react";
import { AlertTriangle, Building, CalendarRange, ExternalLink, FileText, Loader2, Mail, MapPin, Phone, Users } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { dataCurta, formatarNumero, formatarReais, useEmendasDeputado, useFichaDeputado, useFichaObra, type Proposicao } from "@/hooks/useDadosPublicos";
import { EmendasNaFicha } from "./Emendas";
import { Banknote } from "lucide-react";
import { cn } from "@/lib/utils";

/** Fichas de detalhe da tela Município: obra (Obrasgov) e deputado federal (Câmara). */

function Bloco({ titulo, icone: Icone, children }: { titulo: string; icone?: typeof FileText; children: ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{Icone && <Icone className="h-3.5 w-3.5" />} {titulo}</h3>
      {children}
    </section>
  );
}
/** "Comissão Especial destinada a proferir parecer ao Projeto de Lei nº 2338, de 2023, …" → "Comissão Especial · PL 2338/2023" */
function nomeComissao(n: string) {
  if (!/^Comiss[aã]o Especial/i.test(n)) return n;
  const m = n.match(/(Projeto de Lei Complementar|Projeto de Lei|Proposta de Emenda à Constituição|Medida Provisória|Projeto de Decreto Legislativo)\s+n[ºo°]\s*([\d.]+),?\s+de\s+(\d{4})/i);
  const sigla: Record<string, string> = { "projeto de lei complementar": "PLP", "projeto de lei": "PL", "proposta de emenda à constituição": "PEC", "medida provisória": "MPV", "projeto de decreto legislativo": "PDL" };
  return m ? `Comissão Especial · ${sigla[m[1].toLowerCase()] ?? m[1]} ${m[2]}/${m[3]}` : n.replace(/,?\s+que\s+.*$/i, "").slice(0, 90);
}
const Linha = ({ rotulo, valor }: { rotulo: string; valor: ReactNode }) => (valor ? <p className="text-sm"><span className="text-muted-foreground">{rotulo}: </span>{valor}</p> : null);
const Carregando = ({ texto }: { texto: string }) => (
  <div className="space-y-3 p-5">
    <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin text-primary" /> {texto}</p>
    {[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-14" />)}
  </div>
);

export function ListaProposicoes({ itens, vazio }: { itens: Proposicao[]; vazio: string }) {
  if (!itens.length) return <p className="text-sm text-muted-foreground">{vazio}</p>;
  return (
    <ul className="divide-y">
      {itens.map((p) => (
        <li key={p.id} className="py-1.5">
          <a href={p.link} target="_blank" rel="noopener noreferrer" className="group block text-sm">
            <span className="font-semibold">{p.tipo} {p.numero}{p.ano ? `/${p.ano}` : ""}</span> <span className="text-muted-foreground group-hover:text-foreground">— {p.ementa}</span>
            <ExternalLink className="ml-1 inline h-3 w-3 opacity-0 group-hover:opacity-100" />
          </a>
        </li>
      ))}
    </ul>
  );
}

export function FichaObra({ id, onFechar }: { id: string | null; onFechar: () => void }) {
  const { data: o, isLoading, isError, error } = useFichaObra(id);
  const total = o?.investimentos.reduce((s, i) => s + i.valor, 0) || 0;
  const pct = o?.execucao?.percentual ?? null;
  return (
    <Sheet open={!!id} onOpenChange={(v) => !v && onFechar()}>
      <SheetContent className="flex w-full flex-col gap-0 overflow-y-auto p-0 sm:max-w-xl">
        <SheetHeader className="space-y-1 border-b px-5 pb-3 pt-5 text-left">
          <SheetDescription className="text-[11px] uppercase tracking-wide">Obra · Obrasgov.br</SheetDescription>
          <SheetTitle className="pr-6 text-base leading-snug">{o?.nome || (isLoading ? "Carregando…" : "Obra")}</SheetTitle>
          {o && <p className="text-xs text-muted-foreground">{[o.situacao, o.especie, o.natureza].filter((x) => x && x !== "Outros").join(" · ")} · código {o.id}</p>}
        </SheetHeader>
        {isLoading ? <Carregando texto="Buscando a obra no Obrasgov…" /> : isError ? <p className="p-5 text-sm text-destructive">{(error as Error)?.message}</p> : o && (
          <div className="space-y-5 p-5">
            {o.execucao && (
              <Bloco titulo="Execução" icone={CalendarRange}>
                <div className="flex items-center gap-3">
                  <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, pct ?? 0)}%` }} /></div>
                  <span className="text-sm font-bold tabular-nums">{pct != null ? `${pct}%` : "–"}</span>
                </div>
                <p className="text-xs text-muted-foreground">{[o.execucao.instrumento, o.execucao.forma, o.execucao.atualizado && `atualizado em ${dataCurta(o.execucao.atualizado)}`].filter(Boolean).join(" · ")}</p>
              </Bloco>
            )}
            <Bloco titulo="Prazos" icone={CalendarRange}>
              <div className="grid grid-cols-2 gap-2 text-sm">
                <div className="rounded-md bg-muted/40 px-2.5 py-1.5"><div className="text-[11px] text-muted-foreground">Início</div>{dataCurta(o.datas.inicio_efetivo || o.datas.inicio_previsto)}{!o.datas.inicio_efetivo && o.datas.inicio_previsto ? <span className="text-[11px] text-muted-foreground"> (previsto)</span> : null}</div>
                <div className="rounded-md bg-muted/40 px-2.5 py-1.5"><div className="text-[11px] text-muted-foreground">Término</div>{dataCurta(o.datas.fim_efetivo || o.datas.fim_previsto)}{!o.datas.fim_efetivo && o.datas.fim_previsto ? <span className="text-[11px] text-muted-foreground"> (previsto)</span> : null}</div>
              </div>
            </Bloco>
            {(o.descricao || o.meta) && (
              <Bloco titulo="O que é" icone={FileText}>
                {o.descricao && <p className="text-sm">{o.descricao}</p>}
                {o.meta && <p className="text-xs text-muted-foreground">Meta: {o.meta}</p>}
                {o.endereco && <p className="flex items-center gap-1 text-xs text-muted-foreground"><MapPin className="h-3 w-3" /> {o.endereco}</p>}
              </Bloco>
            )}
            <Bloco titulo="Dinheiro" icone={Building}>
              <Linha rotulo="Investimento previsto" valor={total ? formatarReais(total) : null} />
              {o.investimentos.length > 1 && <ul className="text-xs text-muted-foreground">{o.investimentos.map((i, k) => <li key={k}>{i.fonte}: {formatarReais(i.valor)}</li>)}</ul>}
              {o.investimentos.length === 1 && <p className="text-xs text-muted-foreground">Fonte: {o.investimentos[0].fonte}</p>}
              {o.empenhos && (
                <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                  {([["Empenhado", o.empenhos.empenhado], ["Liquidado", o.empenhos.liquidado], ["Pago", o.empenhos.pago]] as const).map(([r, v]) => (
                    <div key={r} className="rounded-md bg-muted/40 px-1.5 py-1.5"><div className="text-[11px] text-muted-foreground">{r}</div><div className="text-sm font-semibold tabular-nums">{formatarReais(v, true)}</div></div>
                  ))}
                </div>
              )}
              {o.empenhos?.com_emenda ? <p className="text-xs text-primary">{o.empenhos.com_emenda} empenho(s) ligados a emenda parlamentar.</p> : null}
              {!total && !o.empenhos && <p className="text-sm text-muted-foreground">Sem valores informados.</p>}
            </Bloco>
            <Bloco titulo="Quem está envolvido" icone={Users}>
              <Linha rotulo="Responsável" valor={o.responsavel} />
              <Linha rotulo="Repassa o recurso" valor={o.repassadores.join(", ")} />
              <Linha rotulo="Executa" valor={o.executores.join(", ")} />
              <Linha rotulo="Recebe" valor={o.tomadores.join(", ")} />
              <Linha rotulo="População beneficiada" valor={o.populacao_beneficiada ? `${formatarNumero(o.populacao_beneficiada)}${o.desc_populacao ? ` (${o.desc_populacao})` : ""}` : null} />
              <Linha rotulo="Empregos gerados" valor={o.empregos ? formatarNumero(o.empregos) : null} />
            </Bloco>
            {o.contratos.length > 0 && (
              <Bloco titulo={`Contratos · ${o.contratos.length}`} icone={FileText}>
                <ul className="divide-y">
                  {o.contratos.map((c, k) => (
                    <li key={k} className="py-1.5 text-sm">
                      <p className="line-clamp-2">{c.objeto || `Contrato ${c.numero}`}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {[c.fornecedor, c.valor ? formatarReais(c.valor) : null, c.vigencia[1] ? `até ${dataCurta(c.vigencia[1])}` : null, c.situacao].filter(Boolean).join(" · ")}
                        {c.link && <> · <a href={c.link} target="_blank" rel="noopener noreferrer" className="underline">transparência</a></>}
                      </p>
                    </li>
                  ))}
                </ul>
              </Bloco>
            )}
            {o.paralisacoes.length > 0 && (
              <Bloco titulo="Paralisações e cancelamentos" icone={AlertTriangle}>
                <ul className="space-y-1.5">{o.paralisacoes.map((h, k) => <li key={k} className="rounded-md bg-amber-50 px-2.5 py-1.5 text-xs dark:bg-amber-950/30"><strong>{dataCurta(h.data)}</strong> · {h.descricao}{h.justificativa ? ` — ${h.justificativa}` : ""}</li>)}</ul>
              </Bloco>
            )}
            {o.observacoes && <Bloco titulo="Observações"><p className="text-sm">{o.observacoes}</p></Bloco>}
            <p className="text-[11px] text-muted-foreground">Fonte: <a href={o.link} target="_blank" rel="noopener noreferrer" className="underline">Obrasgov.br</a> — procure pelo código {o.id}.</p>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

export function FichaDeputado({ id, municipio, ibge, onFechar }: { id: number | null; municipio?: string; ibge?: number | null; onFechar: () => void }) {
  const { data: d, isLoading, isError, error } = useFichaDeputado(id, municipio);
  const emendas = useEmendasDeputado(id ? d?.nome : null, ibge);
  return (
    <Sheet open={!!id} onOpenChange={(v) => !v && onFechar()}>
      <SheetContent className="flex w-full flex-col gap-0 overflow-y-auto p-0 sm:max-w-xl">
        <SheetHeader className="border-b px-5 pb-3 pt-5 text-left">
          <div className="flex items-center gap-3 pr-6">
            {d?.foto ? <img src={d.foto} alt="" className="h-14 w-14 shrink-0 rounded-full bg-muted object-cover" /> : <Skeleton className="h-14 w-14 rounded-full" />}
            <div className="min-w-0">
              <SheetDescription className="text-[11px] uppercase tracking-wide">Deputado(a) federal · Câmara</SheetDescription>
              <SheetTitle className="text-base leading-snug">{d?.nome || (isLoading ? "Carregando…" : "Deputado")}</SheetTitle>
              {d && <p className="text-xs text-muted-foreground">{d.partido}/{d.uf} · {d.situacao}{d.condicao ? ` (${d.condicao.toLowerCase()})` : ""}</p>}
            </div>
          </div>
        </SheetHeader>
        {isLoading ? <Carregando texto="Buscando na Câmara: contato, comissões e proposições…" /> : isError ? <p className="p-5 text-sm text-destructive">{(error as Error)?.message}</p> : d && (
          <div className="space-y-5 p-5">
            <Bloco titulo="Falar com o gabinete" icone={Phone}>
              {d.gabinete ? (
                <div className="flex flex-wrap gap-2">
                  {d.gabinete.telefone && <a href={`tel:+55${d.gabinete.telefone.replace(/\D/g, "")}`} className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm hover:bg-muted"><Phone className="h-3.5 w-3.5" /> {d.gabinete.telefone}</a>}
                  {d.gabinete.email && <a href={`mailto:${d.gabinete.email}`} className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm hover:bg-muted"><Mail className="h-3.5 w-3.5" /> {d.gabinete.email}</a>}
                  <p className="w-full text-xs text-muted-foreground">Gabinete {d.gabinete.sala}, anexo {d.gabinete.predio}, {d.gabinete.andar}º andar — Câmara dos Deputados, Brasília</p>
                </div>
              ) : <p className="text-sm text-muted-foreground">Sem contato informado.</p>}
              {d.redes.length > 0 && <div className="flex flex-wrap gap-x-3 gap-y-1 pt-1 text-xs">{d.redes.map((r) => <a key={r} href={r} target="_blank" rel="noopener noreferrer" className="text-primary underline-offset-2 hover:underline">{r.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}</a>)}</div>}
            </Bloco>
            <Bloco titulo="Perfil" icone={Users}>
              <Linha rotulo="Nome civil" valor={d.nome_civil} />
              <Linha rotulo="Nasceu em" valor={[d.nascimento.local, d.nascimento.data ? dataCurta(d.nascimento.data) : null].filter(Boolean).join(", ")} />
              <Linha rotulo="Escolaridade" valor={d.escolaridade} />
            </Bloco>
            <Bloco titulo="Emendas parlamentares" icone={Banknote}>
              <EmendasNaFicha dados={emendas.data} carregando={emendas.isLoading} erro={emendas.isError ? (emendas.error as Error)?.message : undefined} />
            </Bloco>
            {municipio && (
              <Bloco titulo={`Proposições que citam ${municipio}`} icone={MapPin}>
                <ListaProposicoes itens={d.citam_municipio} vazio={`Nenhuma proposição recente dele(a) cita ${municipio}.`} />
              </Bloco>
            )}
            <Bloco titulo={`Comissões atuais · ${d.comissoes.length}`} icone={Building}>
              {d.comissoes.length ? (
                <ul className="space-y-1">{d.comissoes.slice(0, 12).map((c) => <li key={c.sigla} className="text-sm"><span className={cn("mr-1.5 rounded px-1.5 py-0.5 text-[10.5px] font-medium", /suplente/i.test(c.cargo) ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary")}>{c.cargo}</span><span title={c.nome}>{nomeComissao(c.nome)}</span></li>)}</ul>
              ) : <p className="text-sm text-muted-foreground">Sem comissões no momento.</p>}
            </Bloco>
            <Bloco titulo="Proposições recentes" icone={FileText}>
              <ListaProposicoes itens={d.proposicoes} vazio="Nenhuma proposição recente." />
            </Bloco>
            <p className="text-[11px] text-muted-foreground">Fonte: <a href={d.link} target="_blank" rel="noopener noreferrer" className="underline">página na Câmara dos Deputados</a>.</p>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
