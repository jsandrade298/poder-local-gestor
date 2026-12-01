/**
 * Nomes parecidos: acha "Juan Silva" quando a voz entendeu "Ruan Silva".
 * Busca no banco por QUALQUER pedaço do nome (ex.: o sobrenome) e ordena pela
 * semelhança do nome inteiro — sem extensão no banco, respeitando o acesso de
 * quem pergunta. (A função jorginho tem uma cópia desta lógica.)
 */

/** Minúsculas, sem acento e com grafias que soam igual unificadas (Luiz/Luís, Thaís/Taís, Ph/F, Y/I). */
export function chaveNome(t: string) {
  return (t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z ]/g, " ")
    .replace(/ph/g, "f").replace(/th/g, "t").replace(/y/g, "i").replace(/w/g, "v").replace(/k/g, "c")
    .replace(/\bh/g, "").replace(/z\b/g, "s").replace(/ç/g, "s").replace(/([a-z])\1+/g, "$1")
    .replace(/\s+/g, " ").trim();
}

function distancia(a: string, b: string) {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let ant = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(ant[j] + 1, cur[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    ant = cur;
  }
  return ant[n];
}

/** 0 a 1: quão parecido é o nome cadastrado com o que foi dito (palavras ditas que faltam pesam pouco). */
export function semelhanca(dito: string, cadastrado: string) {
  const a = chaveNome(dito), b = chaveNome(cadastrado);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const sem = (x: string) => x.split(" ").filter((w) => !["da", "de", "do", "das", "dos", "e"].includes(w));
  const pa = sem(a), pb = sem(b);
  if (!pa.length || !pb.length) return 0;
  // Cada palavra dita casa com a mais parecida do nome cadastrado
  const porPalavra = pa.map((w) => Math.max(...pb.map((v) => 1 - distancia(w, v) / Math.max(w.length, v.length))));
  const media = porPalavra.reduce((s, x) => s + x, 0) / pa.length;
  // Começar igual conta (primeiro nome)
  const primeiro = 1 - distancia(pa[0], pb[0]) / Math.max(pa[0].length, pb[0].length);
  return Math.round((media * 0.75 + primeiro * 0.25) * 100) / 100;
}

/** Pedaços para buscar no banco (palavras de 3+ letras, sem "da/de/dos"). */
export function pedacosDoNome(t: string) {
  const fora = new Set(["da", "de", "do", "das", "dos", "e"]);
  return [...new Set((t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z ]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !fora.has(w)))].slice(0, 4);
}

export function ordenarParecidos<T extends { nome: string }>(dito: string, lista: T[], minimo = 0.72) {
  return lista.map((x) => ({ ...x, semelhanca: semelhanca(dito, x.nome) }))
    .filter((x) => x.semelhanca >= minimo)
    .sort((x, y) => y.semelhanca - x.semelhanca);
}
