import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/** Chamadas à função `jorginho` (o servidor fala com a IA e com o banco). */

type Demandinha = { id: string; protocolo: string; titulo: string };
export type AcaoJorginho =
  | { tipo: "criar_tarefa"; titulo: string; prazo?: string | null; descricao?: string | null; boardId?: string | null; quadroNome?: string | null; colunaId?: string | null; etapaNome?: string | null; demandaId?: string | null; protocolo?: string | null; responsavelId?: string | null; responsavelNome?: string | null; colaboradores?: { id: string; nome: string }[]; prioridade?: string | null; checklist?: string[] }
  /** Concluir/mover um cartão, mudar prazo, responsável, prioridade ou incluir checklist */
  | { tipo: "atualizar_cartao"; cardId: string; cardTitulo: string; boardId: string; quadroNome: string; colunaId?: string | null; etapaNome?: string | null; concluir?: boolean; prazo?: string | null; responsavelId?: string | null; responsavelNome?: string | null; prioridade?: string | null; checklist?: string[] }
  | { tipo: "alterar_demanda"; demandas: Demandinha[]; status?: { slug: string; nome: string }; prioridade?: string; area?: { id: string; nome: string } }
  | { tipo: "registrar_prontuario"; municipeId: string; municipeNome: string; atividade: string; titulo: string; texto: string; quando?: string | null }
  | { tipo: "criar_municipe"; nome: string; bairro?: string | null }
  | { tipo: "criar_compromisso"; titulo: string; inicio: string; fim: string; local?: string | null; agenda: "pessoal" | "mandato"; demandaId?: string | null; protocolo?: string | null }
  | { tipo: "editar_compromisso"; origem: "pessoal" | "mandato"; calendarId: string; eventId: string; tituloAtual: string; inicioAtual: string; titulo: string; inicio: string; fim: string; local: string; descricao: string; diaInteiro: boolean }
  | { tipo: "desmarcar_compromisso"; origem: "pessoal" | "mandato"; calendarId: string; eventId: string; titulo: string; inicio: string; convidados: number }
  /** "Pedir horário" na agenda do mandato (quem não edita) */
  | { tipo: "pedir_horario"; titulo: string; opcoes: { inicio: string; fim: string }[]; local?: string | null; descricao?: string | null; demandaId?: string | null; protocolo?: string | null }
  /** Rascunho de WhatsApp: não muda nada; a pessoa revisa, copia ou abre no WhatsApp */
  | { tipo: "whatsapp"; protocolo: string; demandaId: string; municipeNome: string; telefone: string | null; mensagem: string }
  /** Abre uma tela (não muda nada: executa na hora) */
  | { tipo: "navegar"; link: string; rotulo: string }
  | { tipo: "mudar_responsavel"; demandas: Demandinha[]; pessoaId: string; pessoaNome: string }
  | { tipo: "mudar_prazo"; demandaId: string; protocolo: string; titulo: string; prazo: string }
  | { tipo: "comentar"; demandaId: string; protocolo: string; titulo: string; texto: string; atividade?: string; tituloAtividade?: string | null; quando?: string | null; propositura?: string | null; statusPropositura?: string | null; linkPropositura?: string | null }
  /** Abre o formulário na tela e o Jotinha preenche junto (não salva nada sozinho) */
  | { tipo: "abrir_formulario"; formulario: "nova_demanda"; valores?: Record<string, string> }
  /** Botões de resposta rápida (ex.: escolher entre homônimos); não muda nada */
  | { tipo: "opcoes"; opcoes: { rotulo: string; enviar: string }[] };

export interface RespostaConversa { resposta: string; acoes: AcaoJorginho[]; uso?: { hoje: number; limite: number }; modelo?: string }

export class ErroJorginho extends Error {
  constructor(message: string, public codigo?: string) { super(message); }
}

async function chamar<T>(acao: string, corpo: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke("jorginho", { body: { acao, ...corpo } });
  if (error) {
    let msg = "O Jotinha não respondeu. Tente de novo.", codigo: string | undefined;
    try { const c = await (error as any)?.context?.json(); msg = c?.error || msg; codigo = c?.codigo; } catch { /* sem corpo */ }
    throw new ErroJorginho(msg, codigo);
  }
  if (data?.success === false) throw new ErroJorginho(data.error || "Não deu certo.", data.codigo);
  return data as T;
}

export const conversarComJorginho = (mensagens: { role: "user" | "assistant"; content: string }[], contexto: Record<string, unknown>) =>
  chamar<RespostaConversa>("conversar", { mensagens, contexto });


/** Transcreve a fala no servidor (Whisper, com o vocabulário do gabinete). */
export const pedirTranscricao = (audio: string, tipo: string) => chamar<{ texto: string; modelo?: string }>("transcrever", { audio, tipo });

/** Piadinha para o Jotinha puxar assunto sozinho. */
export const pedirPiada = (momento: string, evitar: string[] = []) => chamar<{ piada: string }>("piada", { momento, evitar });

/** Uma rodada do preenchimento conversado: a IA diz o que falar e o que preencher. */
export const pedirPreenchimento = (
  mensagens: { role: "user" | "assistant"; content: string }[],
  formulario: { id: string; titulo: string; campos: unknown[]; valores: Record<string, string>; pulados?: string[] },
) => chamar<{
  fala: string;
  /** O que ele anotou (dito enquanto os campos se preenchem) */
  confirmacao?: string;
  /** A próxima pergunta, escolhida pelo sistema (o primeiro campo ainda vazio) */
  pergunta?: string;
  preencher: Record<string, string>; pulados?: string[]; enviar: boolean; encerrar: boolean;
}>("preencher", { mensagens, formulario });

export function useStatusJorginho(habilitado = true) {
  return useQuery({
    queryKey: ["jorginho-status"],
    enabled: habilitado,
    queryFn: () => chamar<{ ia: boolean; usadasHoje: number; limiteDia: number; modelo: string }>("status"),
    staleTime: 60_000,
    retry: false,
  });
}
