import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { CartaoProjetoDrawer } from "@/components/quadros/CartaoProjetoDrawer";
import { useKanbanBoardCards, useKanbanBoardColunas } from "@/hooks/useKanbanBoards";
import { useBoardCardChecklist } from "@/hooks/useBoardCardExtras";
import { cn } from "@/lib/utils";

/**
 * O cartão completo (detalhes, checklist, comentários, demandas, histórico)
 * aberto direto do Início — a mesma gaveta do quadro, sem sair da tela.
 * Só aparece para tarefas com a pessoa (responsável ou colaborando), que
 * podem editar o próprio cartão; o banco confere de novo.
 */
export function CartaoNoInicio({ boardId, boardNome, cardId, onFechar }: {
  boardId: string; boardNome: string; cardId: string; onFechar: () => void;
}) {
  const qc = useQueryClient();
  const { cards } = useKanbanBoardCards(boardId);
  const { colunas } = useKanbanBoardColunas(boardId);
  const card = cards.find((c) => c.id === cardId) ?? null;
  return (
    <CartaoProjetoDrawer
      boardId={boardId} boardNome={boardNome} card={card} colunas={colunas} editavel foraDoQuadro
      onOpenChange={(aberto) => {
        if (aberto) return;
        // O que mudou na gaveta (prazo, etapa, título) aparece no Início
        qc.invalidateQueries({ queryKey: ["inicio-minhas-tarefas"] });
        onFechar();
      }}
    />
  );
}

/** Checklist do cartão para marcar ali mesmo, na lista de tarefas. */
export function ChecklistRapido({ cardId }: { cardId: string }) {
  const { items, isLoading, addItem, toggleItem } = useBoardCardChecklist(cardId);
  const [novo, setNovo] = useState("");
  if (isLoading) return <div className="space-y-1.5 py-1"><Skeleton className="h-5 w-3/4" /><Skeleton className="h-5 w-2/3" /></div>;
  return (
    <div className="space-y-0.5 py-1">
      {items.map((i) => (
        <label key={i.id} className="flex cursor-pointer items-start gap-2 rounded px-1 py-1 text-[13px] hover:bg-muted/60">
          <Checkbox checked={i.concluido} onCheckedChange={(v) => toggleItem.mutate({ itemId: i.id, concluido: !!v })} className="mt-0.5" />
          <span className={cn("min-w-0 flex-1 [overflow-wrap:anywhere]", i.concluido && "text-muted-foreground line-through")}>{i.texto}</span>
        </label>
      ))}
      <form className="flex items-center gap-2 px-1 pt-1" onSubmit={(e) => { e.preventDefault(); const t = novo.trim(); if (!t) return; addItem.mutate(t); setNovo(""); }}>
        <Plus className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <Input value={novo} onChange={(e) => setNovo(e.target.value)} placeholder="Adicionar item…" className="h-7 text-xs" aria-label="Novo item do checklist" />
      </form>
    </div>
  );
}
