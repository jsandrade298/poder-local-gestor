import { Link } from "react-router-dom";
import { Banknote, ChevronRight, Gavel, HardHat, Landmark, Loader2, Users } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatarNumero, formatarReais, useMunicipioDoGabinete, usePainelMunicipio } from "@/hooks/useDadosPublicos";

/**
 * "Nosso município" no Início: os números da cidade do gabinete (IBGE),
 * licitações abertas, obras e deputados federais do estado — com atalho para
 * a tela Município. Sem município definido, convida a escolher.
 */
export function NossoMunicipio() {
  const gab = useMunicipioDoGabinete();
  const temMunicipio = !!gab.data?.municipio;
  const painel = usePainelMunicipio(null, temMunicipio);
  const p = painel.data;

  if (gab.isLoading) return null;
  if (!temMunicipio) {
    return (
      <Card className="border border-dashed shadow-none">
        <CardContent className="flex items-center gap-3 py-3">
          <Landmark className="h-5 w-5 shrink-0 text-muted-foreground" />
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">Defina o município do gabinete para ver aqui população, licitações abertas e obras da cidade.</p>
          <Button asChild size="sm" variant="outline" className="shrink-0"><Link to="/municipio">Definir</Link></Button>
        </CardContent>
      </Card>
    );
  }

  const linha = (Icone: typeof Gavel, rotulo: string, valor: React.ReactNode, carregando?: boolean) => (
    <li className="flex items-center gap-2 py-1.5 text-sm">
      <Icone className="h-4 w-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 text-muted-foreground">{rotulo}</span>
      <span className="font-semibold tabular-nums">{carregando ? <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" /> : valor}</span>
    </li>
  );
  return (
    <Card className="border shadow-sm">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="flex min-w-0 items-center gap-2 text-base font-semibold">
          <Landmark className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{gab.data?.municipio ? `${gab.data.municipio.nome}/${gab.data.municipio.uf}` : "Nosso município"}</span>
        </CardTitle>
        <Button asChild variant="ghost" size="sm" className="h-8 shrink-0 gap-1 text-xs"><Link to="/municipio">Ver <ChevronRight className="h-3.5 w-3.5" /></Link></Button>
      </CardHeader>
      <CardContent className="pt-0">
        {painel.isLoading ? <div className="space-y-2">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-6" />)}</div> : (
          <>
            {p?.ibge && (
              <div className="mb-2 grid grid-cols-2 gap-2">
                <div className="rounded-lg bg-muted/40 px-2.5 py-2"><div className="text-[11px] text-muted-foreground">População</div><div className="text-base font-bold tabular-nums">{formatarNumero(p.ibge.populacao_estimada?.valor ?? p.ibge.populacao_censo?.valor)}</div></div>
                <div className="rounded-lg bg-muted/40 px-2.5 py-2"><div className="text-[11px] text-muted-foreground">PIB por habitante</div><div className="text-base font-bold tabular-nums">{formatarReais(p.ibge.pib_per_capita)}</div></div>
              </div>
            )}
            <ul className="divide-y">
              {linha(Gavel, "Licitações com proposta aberta", formatarNumero(p?.licitacoes?.total), !p?.licitacoes && !!p?.atualizando?.includes("licitacoes"))}
              {linha(HardHat, "Obras registradas (Obrasgov)", formatarNumero(p?.obras?.total), !p?.obras && !!p?.atualizando?.includes("obras"))}
              {p?.emendas && linha(Banknote, `Emendas para a cidade (${p.emendas.anos.join("–")})`, formatarReais(p.emendas.totais.empenhado, true), !p.emendas.completo && !p.emendas.totais.n)}
              {linha(Users, `Deputados federais (${p?.deputados?.uf ?? "UF"})`, formatarNumero(p?.deputados?.total))}
            </ul>
            <p className="mt-1 text-[11px] text-muted-foreground">Fontes: IBGE, PNCP, Obrasgov, Câmara e Portal da Transparência.</p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
