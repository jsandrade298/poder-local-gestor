import { supabase } from "@/integrations/supabase/client";
import { avisar, garantirQuadroPessoal } from "@/hooks/useQuadros";
import type { AcaoJorginho } from "@/hooks/useJorginho";

/**
 * Executa uma ação que o Jotinha PROPÔS e a pessoa CONFIRMOU (no botão ou,
 * numa ligação, falando). Roda aqui no app, com o login de quem confirmou —
 * as mesmas regras de acesso de qualquer tela. Mudanças em demandas ficam na
 * linha do tempo, dizendo que vieram do Jotinha.
 */

const primeiro = (n?: string | null) => (n || "").trim().split(/\s+/)[0] || "";
const dataCurta = (iso?: string | null) => (iso ? new Date(iso + "T12:00:00").toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" }).replace(".", "") : "");
const dataFalada = (iso: string) => new Date(iso + "T12:00:00").toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
const quandoFalado = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).replace(",", "").replace(" às ", " às ");
const quandoCurto = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const ATIVIDADE_DEMANDA: Record<string, string> = { comentario: "um comentário", visita: "uma visita técnica", atualizacao: "uma atualização" };
const ATIVIDADE_PRONTUARIO: Record<string, string> = { anotacao: "uma anotação", ligacao: "uma ligação", reuniao: "uma reunião", visita: "uma visita", whatsapp: "um contato por WhatsApp", email: "um e-mail", atendimento: "um atendimento", evento: "um evento" };
const PROPOSITURA: Record<string, string> = { indicacao: "Indicação", requerimento: "Requerimento", req_informacao_art58: "Req. de informação", projeto_lei: "Projeto de Lei", projeto_decreto_legislativo: "Projeto de Decreto Legislativo", projeto_resolucao: "Projeto de Resolução", voto_mocao: "Voto ou Moção", emenda: "Emenda" };
const PRIORIDADE: Record<string, string> = { baixa: "baixa", media: "média", alta: "alta", urgente: "urgente" };
const quandoAtividade = (iso?: string | null) => (iso ? `em ${quandoCurto(iso)}` : "");

/** O que muda num cartão, em palavras ("concluir", "mover para Em progresso", "prazo sex 05/12"…) */
function mudancasCartao(a: Extract<AcaoJorginho, { tipo: "atualizar_cartao" }>, falado = false) {
  return [
    a.concluir ? (falado ? "marcar como concluída" : "concluir") : a.etapaNome && `mover para ${a.etapaNome}`,
    a.prazo && (falado ? `prazo para ${dataFalada(a.prazo)}` : `prazo ${dataCurta(a.prazo)}`),
    a.responsavelNome && `responsável ${falado ? primeiro(a.responsavelNome) : a.responsavelNome}`,
    a.prioridade && `prioridade ${PRIORIDADE[a.prioridade] || a.prioridade}`,
    a.checklist?.length && `${a.checklist.length} ${a.checklist.length === 1 ? "item" : "itens"} no checklist`,
  ].filter(Boolean).join(", ");
}

/** Link do WhatsApp (com o número do munícipe, se houver) */
export function linkWhatsApp(a: Extract<AcaoJorginho, { tipo: "whatsapp" }>, texto = a.mensagem) {
  return `https://wa.me/${a.telefone ? `55${a.telefone}` : ""}?text=${encodeURIComponent(texto)}`;
}

function mudancas(a: Extract<AcaoJorginho, { tipo: "alterar_demanda" }>) {
  return [a.status && `status ${a.status.nome}`, a.prioridade && `prioridade ${a.prioridade === "media" ? "média" : a.prioridade}`, a.area && `área ${a.area.nome}`].filter(Boolean).join(", ");
}

/** Cartão de confirmação (na conversa escrita). */
export function descreverAcao(a: AcaoJorginho) {
  switch (a.tipo) {
    case "criar_tarefa": return {
      titulo: `Criar tarefa ${a.quadroNome ? `no quadro ${a.quadroNome}` : "no Meu quadro"}${a.etapaNome ? ` (${a.etapaNome})` : ""}`,
      detalhe: [
        a.titulo, a.responsavelNome ? `com ${a.responsavelNome}` : "sem responsável", a.prazo ? `prazo ${dataCurta(a.prazo)}` : "sem prazo",
        a.prioridade && a.prioridade !== "media" && `prioridade ${PRIORIDADE[a.prioridade]}`,
        a.colaboradores?.length && `+ ${a.colaboradores.map((c) => primeiro(c.nome)).join(", ")}`,
        a.checklist?.length && `checklist: ${a.checklist.join("; ")}`,
        a.protocolo && `vinculada à #${a.protocolo}`,
      ].filter(Boolean).join(" · "),
    };
    case "atualizar_cartao": return { titulo: a.concluir ? "Concluir tarefa" : "Atualizar tarefa", detalhe: `${a.cardTitulo} (${a.quadroNome}) · ${mudancasCartao(a)}` };
    case "editar_compromisso": return {
      titulo: "Alterar compromisso",
      detalhe: [`${a.tituloAtual} · ${quandoCurto(a.inicioAtual)}`, "→", [a.titulo !== a.tituloAtual && a.titulo, a.inicio !== a.inicioAtual && quandoCurto(a.inicio), a.local].filter(Boolean).join(" · ")].join(" "),
    };
    case "desmarcar_compromisso": return { titulo: "Desmarcar compromisso", detalhe: `${a.titulo} · ${quandoCurto(a.inicio)}${a.convidados ? ` · ${a.convidados} convidado(s) serão avisados` : ""}` };
    case "pedir_horario": return { titulo: "Pedir horário na agenda do mandato", detalhe: [a.titulo, a.opcoes.map((o) => quandoCurto(o.inicio)).join(" ou "), a.local, a.protocolo && `#${a.protocolo}`].filter(Boolean).join(" · ") };
    case "whatsapp": return { titulo: `Rascunho de WhatsApp para ${a.municipeNome}`, detalhe: a.mensagem };
    case "mudar_responsavel": return { titulo: `Passar para ${a.pessoaNome}`, detalhe: a.demandas.map((d) => `#${d.protocolo}`).join(", ") };
    case "mudar_prazo": return { titulo: `Definir prazo: ${dataCurta(a.prazo)}`, detalhe: `#${a.protocolo} · ${a.titulo}` };
    case "alterar_demanda": return { titulo: `Mudar ${mudancas(a)}`, detalhe: a.demandas.map((d) => `#${d.protocolo} · ${d.titulo}`).join("; ") };
    case "comentar": return {
      titulo: `Registrar ${ATIVIDADE_DEMANDA[a.atividade || "comentario"] || "um comentário"} em #${a.protocolo}`,
      detalhe: [a.tituloAtividade, a.propositura && `${PROPOSITURA[a.propositura] || a.propositura}${a.statusPropositura ? ` (${a.statusPropositura.replace(/_/g, " ")})` : ""}`, quandoAtividade(a.quando), a.texto].filter(Boolean).join(" · "),
    };
    case "registrar_prontuario": return { titulo: `Registrar no prontuário de ${a.municipeNome}`, detalhe: [`${ATIVIDADE_PRONTUARIO[a.atividade] || "registro"}: ${a.titulo}`, quandoAtividade(a.quando), a.texto].filter(Boolean).join(" · ") };
    case "criar_municipe": return { titulo: "Cadastrar munícipe novo", detalhe: `${a.nome}${a.bairro ? ` · ${a.bairro}` : ""}` };
    case "criar_compromisso": return { titulo: `Marcar na ${a.agenda === "mandato" ? "agenda do mandato" : "sua agenda"}`, detalhe: [a.titulo, quandoCurto(a.inicio), a.local].filter(Boolean).join(" · ") };
    case "navegar": return { titulo: `Abrir ${a.rotulo}`, detalhe: a.link };
    case "abrir_formulario": return { titulo: "Abrir nova demanda", detalhe: "" };
    case "opcoes": return { titulo: "Escolha", detalhe: a.opcoes.map((o) => o.rotulo).join(" · ") };
  }
}

/** O que o Jotinha fala para pedir a confirmação por voz ("Vou criar a tarefa…"). */
export function falaDaAcao(a: AcaoJorginho): string {
  switch (a.tipo) {
    case "criar_tarefa":
      return `criar a tarefa "${a.titulo}" ${a.quadroNome ? `no quadro ${a.quadroNome}` : "no seu quadro"}${a.responsavelNome ? `, com ${a.responsavelNome === "você" ? "você" : primeiro(a.responsavelNome)} de responsável` : ""}${a.protocolo ? ", vinculada à demanda" : ""}${a.prazo ? `, com prazo para ${dataFalada(a.prazo)}` : ""}${a.checklist?.length ? `, com ${a.checklist.length} passos no checklist` : ""}`;
    case "atualizar_cartao": return `${mudancasCartao(a, true)} na tarefa "${a.cardTitulo}"`;
    case "editar_compromisso": return `mudar "${a.tituloAtual}" para ${quandoFalado(a.inicio)}${a.titulo !== a.tituloAtual ? `, com o título "${a.titulo}"` : ""}`;
    case "desmarcar_compromisso": return `desmarcar "${a.titulo}", de ${quandoFalado(a.inicio)}${a.convidados ? ", e os convidados serão avisados" : ""}`;
    case "pedir_horario": return `pedir horário na agenda do mandato para "${a.titulo}", com ${a.opcoes.length === 1 ? "a opção" : `${a.opcoes.length} opções:`} ${a.opcoes.map((o) => quandoFalado(o.inicio)).join(" ou ")}`;
    case "whatsapp": return `deixar o rascunho de WhatsApp para ${a.municipeNome} na conversa`;
    case "mudar_responsavel": return `passar ${a.demandas.length === 1 ? `a demanda ${a.demandas[0].titulo}` : `${a.demandas.length} demandas`} para ${primeiro(a.pessoaNome)}`;
    case "mudar_prazo": return `colocar o prazo da demanda ${a.titulo} para ${dataFalada(a.prazo)}`;
    case "alterar_demanda": return `mudar ${a.demandas.length === 1 ? `a demanda ${a.demandas[0].titulo}` : `${a.demandas.length} demandas`} para ${mudancas(a)}`;
    case "comentar": return `registrar ${ATIVIDADE_DEMANDA[a.atividade || "comentario"] || "um comentário"}${a.tituloAtividade ? `, "${a.tituloAtividade}",` : ""} na demanda ${a.titulo}`;
    case "registrar_prontuario": return `registrar ${ATIVIDADE_PRONTUARIO[a.atividade] || "um registro"} no prontuário de ${primeiro(a.municipeNome)}`;
    case "criar_municipe": return `cadastrar ${a.nome} como munícipe novo${a.bairro ? `, do ${a.bairro}` : ""}`;
    case "criar_compromisso": return `marcar "${a.titulo}" na ${a.agenda === "mandato" ? "agenda do mandato" : "sua agenda"}, ${quandoFalado(a.inicio)}`;
    case "navegar": return `abrir ${a.rotulo}`;
    case "abrir_formulario": return "abrir o formulário de nova demanda";
    case "opcoes": return `escolher entre ${a.opcoes.map((o) => o.rotulo).join(", ")}`;
  }
}

async function registrar(demandaId: string, uid: string, titulo: string, descricao: string) {
  await (supabase.from("demanda_atividades") as any).insert({ demanda_id: demandaId, created_by: uid, tipo_atividade: "atualizacao", titulo, descricao });
}

/** Chama a função da agenda e devolve a mensagem de erro dela, se houver. */
async function agenda(acao: string, corpo: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("google-agenda", { body: { acao, ...corpo } });
  if (error) {
    let msg = "Não consegui falar com a agenda.";
    try { msg = (await (error as any).context.json())?.error || msg; } catch { /* sem corpo */ }
    throw new Error(msg);
  }
  return data;
}

export async function executarAcao(a: AcaoJorginho, quem: { uid: string; nome?: string | null }): Promise<{ mensagem: string; link?: string }> {
  const porQuem = `Feito pelo Jotinha, a pedido de ${quem.nome || "alguém da equipe"}.`;
  switch (a.tipo) {
    case "criar_tarefa": {
      const boardId = a.boardId || await garantirQuadroPessoal(quem.uid, quem.nome);
      let colunaId = a.colunaId || null;
      if (!colunaId) {
        const { data: col, error: e1 } = await supabase.from("kanban_board_colunas").select("id").eq("board_id", boardId).eq("arquivada", false).order("ordem").limit(1).maybeSingle();
        if (e1 || !col) throw e1 || new Error("O quadro não tem etapas");
        colunaId = col.id;
      }
      const responsavel = a.responsavelId || quem.uid;
      const { data: novo, error } = await supabase.from("kanban_board_cards").insert({
        board_id: boardId, coluna_id: colunaId, titulo: a.titulo, descricao: a.descricao || null, responsavel_id: responsavel, created_by: quem.uid,
        data_prazo: a.prazo || null, prioridade: a.prioridade || "media", cor: "#3b82f6", ordem: 0,
      }).select("id").single();
      if (error) throw error;
      const problemas: string[] = [];
      const extras = await Promise.all([
        a.demandaId ? supabase.from("kanban_board_card_demandas").insert({ card_id: novo.id, demanda_id: a.demandaId }) : null,
        a.checklist?.length ? (supabase.from("kanban_board_card_checklist") as any).insert(a.checklist.map((texto, ordem) => ({ card_id: novo.id, texto, ordem }))) : null,
        a.colaboradores?.length ? supabase.from("kanban_board_card_colaboradores").insert(a.colaboradores.map((c) => ({ card_id: novo.id, usuario_id: c.id }))) : null,
      ]);
      if (extras[0]?.error) problemas.push("não consegui vincular a demanda");
      if (extras[1]?.error) problemas.push("o checklist não entrou");
      if (extras[2]?.error) problemas.push("os colaboradores não entraram");
      const link = `/quadros/${boardId}?cartao=${novo.id}`;
      await avisar({ destinatarios: [responsavel, ...(a.colaboradores ?? []).map((c) => c.id)], remetente: quem.uid, tipo: "tarefa_atribuida", titulo: "Nova tarefa para você", mensagem: `${quem.nome || "Alguém"} criou a tarefa "${a.titulo}"${a.prazo ? ` (prazo ${dataCurta(a.prazo)})` : ""}`, url: link });
      return { mensagem: `Tarefa criada ${a.quadroNome ? `no quadro ${a.quadroNome}` : "no Meu quadro"}${a.demandaId && !extras[0]?.error ? ", vinculada à demanda" : ""} ✅${problemas.length ? ` (mas ${problemas.join(" e ")})` : ""}`, link };
    }
    case "atualizar_cartao": {
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (a.colunaId) { patch.coluna_id = a.colunaId; patch.ordem = 0; }
      if (a.prazo) patch.data_prazo = a.prazo;
      if (a.responsavelId) patch.responsavel_id = a.responsavelId;
      if (a.prioridade) patch.prioridade = a.prioridade;
      const { data, error } = await supabase.from("kanban_board_cards").update(patch).eq("id", a.cardId).select("id");
      if (error) throw error;
      if (!data?.length) throw new Error("Você não pode mexer neste cartão.");
      if (a.checklist?.length) {
        const { data: itens } = await supabase.from("kanban_board_card_checklist").select("ordem").eq("card_id", a.cardId).order("ordem", { ascending: false }).limit(1);
        const base = ((itens?.[0] as any)?.ordem ?? -1) + 1;
        const { error: eC } = await (supabase.from("kanban_board_card_checklist") as any).insert(a.checklist.map((texto, i) => ({ card_id: a.cardId, texto, ordem: base + i })));
        if (eC) throw new Error("O cartão mudou, mas o checklist não entrou: " + eC.message);
      }
      const link = `/quadros/${a.boardId}?cartao=${a.cardId}`;
      if (a.responsavelId) await avisar({ destinatarios: [a.responsavelId], remetente: quem.uid, tipo: "tarefa_atribuida", titulo: "Tarefa passada para você", mensagem: `${quem.nome || "Alguém"} passou a tarefa "${a.cardTitulo}" para você`, url: link });
      return { mensagem: a.concluir ? "Tarefa concluída ✅" : a.etapaNome ? `Cartão movido para ${a.etapaNome} ✅` : "Cartão atualizado ✅", link };
    }
    case "mudar_responsavel": {
      const ids = a.demandas.map((d) => d.id);
      const { data, error } = await supabase.from("demandas").update({ responsavel_id: a.pessoaId }).in("id", ids).select("id");
      if (error) throw error;
      await Promise.all((data ?? []).map((d: any) => registrar(d.id, quem.uid, `Responsável: ${a.pessoaNome}`, porQuem)));
      const n = data?.length ?? 0;
      return { mensagem: n === ids.length ? `${n === 1 ? "Demanda passada" : `${n} demandas passadas`} para ${a.pessoaNome} ✅` : `${n} de ${ids.length} alteradas (as outras você não pode editar).` };
    }
    case "mudar_prazo": {
      const { data, error } = await supabase.from("demandas").update({ data_prazo: a.prazo }).eq("id", a.demandaId).select("id");
      if (error) throw error;
      if (!data?.length) throw new Error("Você não pode editar esta demanda.");
      await registrar(a.demandaId, quem.uid, `Prazo: ${new Date(a.prazo + "T12:00:00").toLocaleDateString("pt-BR")}`, porQuem);
      return { mensagem: "Prazo definido ✅", link: `/demandas?protocolo=${encodeURIComponent(a.protocolo)}` };
    }
    case "alterar_demanda": {
      const ids = a.demandas.map((d) => d.id);
      const patch: Record<string, unknown> = {};
      if (a.status) patch.status = a.status.slug;
      if (a.prioridade) patch.prioridade = a.prioridade;
      if (a.area) patch.area_id = a.area.id;
      const { data, error } = await supabase.from("demandas").update(patch).in("id", ids).select("id");
      if (error) throw error;
      await Promise.all((data ?? []).map((d: any) => registrar(d.id, quem.uid, `Alterado: ${mudancas(a)}`, porQuem)));
      const n = data?.length ?? 0;
      if (!n) throw new Error("Você não pode editar estas demandas.");
      return { mensagem: `${n === 1 ? "Demanda atualizada" : `${n} demandas atualizadas`} ✅`, link: a.demandas.length === 1 ? `/demandas?protocolo=${encodeURIComponent(a.demandas[0].protocolo)}` : undefined };
    }
    case "comentar": {
      const tipo = a.atividade || "comentario";
      const rotulo = tipo === "visita" ? "Visita técnica" : tipo === "atualizacao" ? "Atualização" : "Comentário";
      const { error } = await (supabase.from("demanda_atividades") as any).insert({
        demanda_id: a.demandaId, created_by: quem.uid, tipo_atividade: tipo, titulo: a.tituloAtividade || rotulo, descricao: a.texto,
        data_atividade: a.quando || new Date().toISOString(),
        propositura: a.propositura || null, status_propositura: a.statusPropositura || null, link_propositura: a.linkPropositura || null,
      });
      if (error) throw error;
      return { mensagem: `${rotulo} registrado na demanda ✅`, link: `/demandas?protocolo=${encodeURIComponent(a.protocolo)}` };
    }
    case "registrar_prontuario": {
      const { error } = await (supabase.from("municipe_atividades") as any).insert({
        municipe_id: a.municipeId, created_by: quem.uid, tipo_atividade: a.atividade, titulo: a.titulo, descricao: a.texto, data_atividade: a.quando || new Date().toISOString(),
      });
      if (error) throw error;
      return { mensagem: `Registrado no prontuário de ${primeiro(a.municipeNome)} ✅`, link: `/municipes?abrir=${a.municipeId}&aba=prontuario` };
    }
    case "criar_municipe": {
      const { data, error } = await supabase.from("municipes").insert({ nome: a.nome, bairro: a.bairro || null }).select("id").single();
      if (error) throw error;
      return { mensagem: `${a.nome} cadastrado como munícipe ✅`, link: `/municipes?abrir=${data.id}` };
    }
    case "criar_compromisso": {
      const { data: st, error: e1 } = await supabase.functions.invoke("google-agenda", { body: { acao: "status" } });
      if (e1) throw new Error("Não consegui falar com a agenda.");
      const conta = a.agenda === "mandato" ? st?.mandato : st?.pessoal;
      if (!conta) throw new Error(a.agenda === "mandato" ? "A agenda do mandato não está conectada." : "Sua agenda Google não está conectada (conecte em Agenda).");
      if (a.agenda === "mandato" && !st?.souEditorMandato) throw new Error("Só os editores podem marcar na agenda do mandato — use \"Pedir horário\" na Agenda.");
      const cal = (conta.calendarios || []).find((c: any) => c.papel === "owner" || c.papel === "writer");
      if (!cal) throw new Error("A agenda conectada não permite criar eventos.");
      const { error } = await supabase.functions.invoke("google-agenda", {
        body: { acao: "criar", origem: a.agenda, calendarId: cal.id, evento: { titulo: a.titulo, inicio: a.inicio, fim: a.fim, local: a.local || "", descricao: "Marcado pelo Jotinha.", vinculos: a.demandaId ? { demandaId: a.demandaId } : undefined } },
      });
      if (error) {
        let msg = "Não consegui marcar.";
        try { msg = (await (error as any).context.json())?.error || msg; } catch { /* sem corpo */ }
        throw new Error(msg);
      }
      return { mensagem: "Compromisso marcado na agenda ✅", link: `/agenda?dia=${a.inicio.slice(0, 10)}` };
    }
    case "editar_compromisso": {
      await agenda("editar", { origem: a.origem, calendarId: a.calendarId, eventId: a.eventId, evento: { titulo: a.titulo, inicio: a.inicio, fim: a.fim, local: a.local, descricao: a.descricao, diaInteiro: a.diaInteiro } });
      return { mensagem: "Compromisso alterado ✅", link: `/agenda?dia=${a.inicio.slice(0, 10)}` };
    }
    case "desmarcar_compromisso": {
      await agenda("excluir", { origem: a.origem, calendarId: a.calendarId, eventId: a.eventId });
      return { mensagem: "Compromisso desmarcado ✅", link: `/agenda?dia=${a.inicio.slice(0, 10)}` };
    }
    case "pedir_horario": {
      await agenda("pedido-criar", { titulo: a.titulo, descricao: a.descricao || undefined, local: a.local || undefined, opcoes: a.opcoes, demandaId: a.demandaId || null });
      return { mensagem: "Pedido enviado — quem edita a agenda do mandato foi avisado ✅", link: "/agenda?pedidos=1" };
    }
    case "whatsapp":
      return { mensagem: "Rascunho pronto." };
    case "navegar":
      return { mensagem: `Abri ${a.rotulo}.`, link: a.link };
    case "abrir_formulario":
      return { mensagem: "Abri o formulário." };
    case "opcoes":
      return { mensagem: "" };
  }
}
