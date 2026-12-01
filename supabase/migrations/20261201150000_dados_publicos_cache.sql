-- ============================================================
-- Cache dos dados públicos (IBGE, PNCP, Obrasgov, Câmara) usados na tela
-- Município e pelo Jotinha. Dados públicos, iguais para todo gabinete:
-- só a função dados-publicos (service role) lê e grava; o app nunca acessa
-- a tabela direto (RLS ligada e sem políticas).
-- O município de cada gabinete fica em configuracoes, chave
-- "gabinete.municipio_ibge" (código IBGE de 7 dígitos).
-- ============================================================
CREATE TABLE IF NOT EXISTS public.dados_publicos_cache (
  chave         text PRIMARY KEY,
  dados         jsonb NOT NULL,
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.dados_publicos_cache ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.dados_publicos_cache FROM anon, authenticated;
