/**
 * Falas do Jotinha que NÃO usam a IA (não gastam cota): cumprimentos,
 * dicas da tela em que a pessoa está, comemorações e "gracinhas" leves.
 * Regras do tom: nada partidário, nada sobre munícipes, sem cobrança.
 */

const sorteio = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

export function cumprimento(nome: string) {
  const h = new Date().getHours();
  const n = nome ? `, ${nome}` : "";
  if (h < 5) return sorteio([`Madrugada${n}? Eu também não durmo, mas eu sou um mascote 😴`, `Tá tarde${n}! Que tal deixar o resto para amanhã?`]);
  if (h < 12) return sorteio([`Bom dia${n}! ☀️ Bora fazer a cidade andar?`, `Bom dia${n}! Café na mão e demanda na fila ☕`, `Bom dia${n}! Se precisar, é só me chamar.`]);
  if (h < 18) return sorteio([`Boa tarde${n}! Como está o ritmo por aí?`, `Boa tarde${n}! Me pergunte qualquer coisa do gabinete.`, `Boa tarde${n}! Precisando de uma mão, tô aqui 👋`]);
  return sorteio([`Boa noite${n}! Ainda no batente? 🌙`, `Boa noite${n}! Que tal um resumo do dia antes de sair?`]);
}

/**
 * Dica por tela: o Jotinha chega oferecendo ajuda com o que dá para fazer ali
 * (no máximo uma vez por dia em cada tela). `pergunta` vira um botão que já
 * pergunta para ele.
 */
export interface Dica { texto: string; pergunta?: string; acao?: string }
export const DICAS: Record<string, Dica[]> = {
  "/inicio": [
    { texto: "Quer um resumo do seu dia? Eu junto agenda, tarefas e o que está vencendo.", pergunta: "Me dá um resumo do meu dia: agenda, tarefas e o que vence hoje", acao: "Resumir meu dia" },
    { texto: "Posso te dizer o que precisa de atenção hoje: atrasadas, sem responsável e prazos chegando.", pergunta: "O que precisa da minha atenção hoje?", acao: "O que é urgente?" },
    { texto: "Quer saber como foi a semana do gabinete? Eu comparo com a anterior.", pergunta: "Como foi esta semana comparada com a anterior?", acao: "Ver a semana" },
  ],
  "/demandas": [
    { texto: "Quer cadastrar uma demanda conversando? Você conta, eu preencho o formulário.", pergunta: "Quero cadastrar uma demanda", acao: "Cadastrar comigo" },
    { texto: "Posso listar as atrasadas e sugerir para quem passar cada uma.", pergunta: "Quais demandas estão atrasadas e quem poderia assumir?", acao: "Ver atrasadas" },
    { texto: "Tem demanda sem responsável? Eu acho e te ajudo a distribuir.", pergunta: "Quais demandas estão sem responsável?", acao: "Sem responsável" },
    { texto: "Abrindo uma demanda, eu resumo a linha do tempo e rascunho o WhatsApp para o munícipe.", pergunta: "Como funciona o rascunho de WhatsApp de uma demanda?" },
  ],
  "/municipes": [
    { texto: "Me diz um nome que eu abro o prontuário e conto o histórico da pessoa.", pergunta: "Quero ver o prontuário de um munícipe", acao: "Ver prontuário" },
    { texto: "Falou com alguém agora? Eu registro a ligação ou o atendimento no prontuário.", pergunta: "Quero registrar um atendimento no prontuário", acao: "Registrar contato" },
  ],
  "/quadros": [
    { texto: "Quer ver o que está atrasado nos quadros? Também concluo ou movo cartões por você.", pergunta: "Quais tarefas minhas estão atrasadas?", acao: "Minhas atrasadas" },
    { texto: "Me diga \"cria uma tarefa para sexta\" que eu monto o cartão com responsável, prazo e checklist.", pergunta: "Quero criar uma tarefa", acao: "Criar tarefa" },
  ],
  "/agenda": [
    { texto: "Posso marcar, remarcar ou desmarcar compromissos — e pedir horário na agenda do mandato.", pergunta: "O que eu tenho nesta semana?", acao: "Minha semana" },
    { texto: "Quer saber os horários livres de amanhã? Eu olho para você.", pergunta: "Quais horários estão livres amanhã?", acao: "Horários livres" },
  ],
  "/analises": [
    { texto: "Quer que eu compare este mês com o anterior e aponte o que chama atenção?", pergunta: "Compare este mês com o anterior e me diga o que chama atenção", acao: "Comparar meses" },
    { texto: "Posso dizer quem da equipe está mais sobrecarregado e quais áreas atrasam mais.", pergunta: "Quem da equipe está mais sobrecarregado e quais áreas têm mais atrasos?", acao: "Ver gargalos" },
  ],
  "/municipio": [
    { texto: "Posso procurar licitações abertas por assunto — asfalto, escola, saúde — e cruzar com as demandas.", pergunta: "Quais licitações abertas na cidade têm a ver com as nossas demandas?", acao: "Cruzar com demandas" },
    { texto: "Quer saber das obras em execução na cidade? Eu trago a lista com valor e previsão.", pergunta: "Quais obras estão em execução no município?", acao: "Obras em execução" },
    { texto: "Posso cruzar as emendas que chegaram à cidade com as nossas demandas por área e dizer onde falta recurso.", pergunta: "Cruze as emendas parlamentares para a cidade com as nossas demandas por área", acao: "Cruzar emendas" },
  ],
  "/mapa": [
    { texto: "Quer saber quais bairros concentram mais demandas abertas?", pergunta: "Quais bairros têm mais demandas abertas?", acao: "Ranking de bairros" },
  ],
};

export function dicaDaTela(caminho: string): Dica | null {
  const chave = Object.keys(DICAS).find((k) => caminho === k || caminho.startsWith(k + "/"));
  return chave ? sorteio(DICAS[chave]) : null;
}

/** Brincadeiras leves para quando a pessoa clica nele sem pedir nada. */
export const GRACINHAS = [
  "Eu ia contar uma piada sobre burocracia, mas ela ainda está em análise. 📎",
  "Fato: toda demanda resolvida faz um munícipe sorrir. E um mascote também 😄",
  "Se eu tivesse um protocolo, seria #JORGINHO-001.",
  "Eu não tomo café, mas torço por quem toma ☕",
  "Organização é tipo academia: ninguém gosta no começo, todo mundo ama o resultado 💪",
  "Já pensou num quadro chamado \"coisas que eu juro que vou fazer hoje\"? Eu teria vários cartões.",
  "Meu hobby? Contar demandas concluídas. Meu sonho? Zerar as atrasadas.",
];

export const COMEMORACOES = {
  tarefa: ["Tarefa concluída! 🎉 Mais uma pra conta.", "Mandou bem! ✅ Uma a menos na lista.", "Isso aí! Riscou mais uma 🙌"],
  demanda: ["Demanda resolvida! Um munícipe mais feliz hoje 🎉", "Concluída! O gabinete agradece 👏"],
  cartao: ["Cartão na etapa final! 🏁", "Chegou lá! Mais um cartão concluído 🎯"],
};

export const comemorar = (tipo: keyof typeof COMEMORACOES) => sorteio(COMEMORACOES[tipo]);
export const gracinha = () => sorteio(GRACINHAS);
