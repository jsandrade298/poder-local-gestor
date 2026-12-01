import { useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Plus, Upload, X, MapPin, Loader2, Search, CheckCircle2, Eye } from "lucide-react";
import { HumorSelector, HumorType } from "./HumorSelector";
import { MunicipeCombobox } from "./MunicipeCombobox";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useBrasilAPI, formatarCep, validarCep, geocodificarEndereco } from "@/hooks/useBrasilAPI";
import { useDemandaStatus } from "@/hooks/useDemandaStatus";
import { AnexoPreviewDialog, LocalFileThumbnail, isPreviewable } from "@/components/ui/AnexoPreview";
import { useAuth } from "@/contexts/AuthContext";
import { aplicarBusca, CAMPOS_PADRAO_MUNICIPE } from "@/lib/busca";
import { ordenarParecidos, pedacosDoNome } from "@/lib/nomesParecidos";
import { BarraJotinha } from "@/components/jorginho/BarraJotinha";
import { estadoLigacao, iniciarAssistente, responderAssistente } from "@/components/jorginho/assistente";
import { abrirFormularioComJotinha, avisarFalhaSalvar, avisarSalvo, registrarFormulario, type CampoFormulario, type ResultadoPreencher } from "@/components/jorginho/formulario";

interface NovaDemandaDialogProps {
  /** Botão que abre o diálogo. Sem ele, usa o botão padrão "Nova Demanda". */
  trigger?: React.ReactNode;
  /** Já abre ao aparecer (usado quando o diálogo é carregado só no primeiro toque). */
  abrirAoMontar?: boolean;
  /** Controlado por fora (ex.: o Jotinha abre o formulário); sem botão próprio. */
  aberto?: boolean;
  onAbertoChange?: (aberto: boolean) => void;
  /** Abre já com o Jotinha conversando (e, opcionalmente, com o que ele já sabe). */
  assistente?: { voz: boolean; valores?: Record<string, string>; relato?: string; anexos?: File[] } | null;
}

const ORIGENS = [
  { valor: "whatsapp_mandato", rotulo: "WhatsApp Mandato" },
  { valor: "whatsapp_assessoria", rotulo: "WhatsApp Assessoria" },
  { valor: "whatsapp_parlamentar", rotulo: "WhatsApp Parlamentar" },
  { valor: "instagram", rotulo: "Instagram" },
  { valor: "facebook", rotulo: "Facebook" },
  { valor: "tiktok", rotulo: "Tiktok" },
  { valor: "gabinete", rotulo: "Gabinete" },
  { valor: "em_agenda", rotulo: "Em Agenda" },
  { valor: "outro", rotulo: "Outro" },
];
const PRIORIDADES = [
  { valor: "baixa", rotulo: "Baixa" }, { valor: "media", rotulo: "Média" },
  { valor: "alta", rotulo: "Alta" }, { valor: "urgente", rotulo: "Urgente" },
] as const;
const normalizar = (t: string) => (t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Acha uma opção pelo nome dito (igual, depois "contém"). */
function acharPorNome<T>(lista: T[], nome: string, rotulo: (x: T) => string): T | undefined {
  const n = normalizar(nome);
  if (!n) return undefined;
  return lista.find((x) => normalizar(rotulo(x)) === n)
    || lista.find((x) => normalizar(rotulo(x)).includes(n))
    || lista.find((x) => { const r = normalizar(rotulo(x)); return r.length > 2 && n.includes(r); });
}

export function NovaDemandaDialog({ trigger, abrirAoMontar, aberto, onAbertoChange, assistente }: NovaDemandaDialogProps = {}) {
  const { user, roleNoTenant } = useAuth();
  const isRepresentante = roleNoTenant === "representante";
  const controlado = aberto !== undefined;
  const [openInterno, setOpenInterno] = useState(!!abrirAoMontar);
  const open = controlado ? !!aberto : openInterno;
  const setOpen = (v: boolean) => { if (!controlado) setOpenInterno(v); onAbertoChange?.(v); };
  const [files, setFiles] = useState<File[]>([]);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [coordenadas, setCoordenadas] = useState<{ lat: number | null; lng: number | null; fonte: string | null }>({ lat: null, lng: null, fonte: null });
  const [enderecoPreenchido, setEnderecoPreenchido] = useState(false);
  
  const [formData, setFormData] = useState({
    titulo: "",
    descricao: "",
    municipe_id: "",
    area_id: "",
    prioridade: "media" as "baixa" | "media" | "alta" | "urgente",
    responsavel_id: "",
    representante_id: "",
    status: "solicitada",
    data_prazo: "",
    logradouro: "",
    numero: "",
    bairro: "",
    cidade: "",
    estado: "SP",
    cep: "",
    complemento: "",
    observacoes: "",
    humor: null as HumorType,
    origem: ""
  });

  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { buscarCep, isLoading: isBuscandoCep } = useBrasilAPI();
  const { statusList } = useDemandaStatus();

  const { data: areas = [] } = useQuery({
    queryKey: ['areas'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('areas')
        .select('id, nome')
        .order('nome');
      if (error) throw error;
      return data;
    }
  });

  const { data: usuarios = [] } = useQuery({
    queryKey: ['usuarios-gabinete'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, nome')
        .neq('role_no_tenant', 'representante')
        .order('nome');
      if (error) throw error;
      return data;
    }
  });

  const { data: representantes = [] } = useQuery({
    queryKey: ['representantes'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, nome')
        .eq('role_no_tenant', 'representante')
        .order('nome');
      if (error) throw error;
      return data;
    }
  });

  // Função para buscar CEP e preencher endereço automaticamente (SEM geocodificar)
  // A geocodificação será feita no momento de salvar, quando o número já estiver preenchido
  const handleBuscarCep = async () => {
    if (!validarCep(formData.cep)) {
      toast({
        title: "CEP inválido",
        description: "Digite um CEP válido com 8 dígitos.",
        variant: "destructive"
      });
      return;
    }

    const resultado = await buscarCep(formData.cep);

    if (resultado) {
      setFormData(prev => ({
        ...prev,
        logradouro: resultado.logradouro || prev.logradouro,
        bairro: resultado.bairro || prev.bairro,
        cidade: resultado.cidade || prev.cidade,
        estado: resultado.estado || prev.estado
      }));

      // Não salvar coordenadas aqui - será feito ao salvar com o número preenchido
      setEnderecoPreenchido(true);
      toast({
        title: "Endereço encontrado!",
        description: `${resultado.logradouro}, ${resultado.bairro} - ${resultado.cidade}/${resultado.estado}. Preencha o número para localização precisa.`,
      });
    } else {
      toast({
        title: "CEP não encontrado",
        description: "Verifique o CEP digitado e tente novamente.",
        variant: "destructive"
      });
    }
  };

  // Buscar CEP automaticamente quando tiver 8 dígitos
  const handleCepChange = (value: string) => {
    const cepFormatado = formatarCep(value);
    setFormData(prev => ({ ...prev, cep: cepFormatado }));
    setEnderecoPreenchido(false);
    setCoordenadas({ lat: null, lng: null, fonte: null });
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      const newFiles = Array.from(e.target.files).filter(file => 
        file.type === 'application/pdf' || 
        file.type.startsWith('image/') || 
        file.type.startsWith('video/')
      );
      setFiles(prev => [...prev, ...newFiles]);
    }
  };

  const removeFile = (index: number) => {
    setFiles(prev => prev.filter((_, i) => i !== index));
  };

  const uploadFiles = async (demandaId: string) => {
    for (const file of files) {
      const sanitizedFileName = file.name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9.-]/g, '_');
      
      const fileName = `${demandaId}/${sanitizedFileName}`;
      const { error } = await supabase.storage
        .from('demanda-anexos')
        .upload(fileName, file);
      
      if (error) throw error;

      const { error: anexoError } = await supabase
        .from('anexos')
        .insert({
          demanda_id: demandaId,
          nome_arquivo: file.name,
          tipo_arquivo: file.type,
          tamanho_arquivo: file.size,
          url_arquivo: fileName,
          uploaded_by: (await supabase.auth.getUser()).data.user?.id
        });
      
      if (anexoError) throw anexoError;
    }
  };

  const createDemanda = useMutation({
    mutationFn: async (data: typeof formData) => {
      const { data: user } = await supabase.auth.getUser();
      if (!user.user) throw new Error('Usuário não autenticado');

      const { data: criador } = await supabase
        .from('profiles')
        .select('nome')
        .eq('id', user.user.id)
        .maybeSingle();

      // ========== GEOCODIFICAR ANTES DE SALVAR ==========
      // Usa o endereço completo COM número para precisão máxima
      let latitude: number | null = null;
      let longitude: number | null = null;
      let geocodificado = false;

      if (data.logradouro || data.bairro) {
        console.log('🗺️ Geocodificando endereço antes de salvar...');
        const coordResult = await geocodificarEndereco(
          data.logradouro || '',
          data.numero || '',
          data.bairro || '',
          data.cidade || 'São Paulo',
          data.estado || 'SP'
        );

        if (coordResult) {
          latitude = coordResult.latitude;
          longitude = coordResult.longitude;
          geocodificado = true;
          console.log(`✅ Coordenadas obtidas via ${coordResult.fonte}:`, latitude, longitude);
        } else {
          console.log('⚠️ Não foi possível geocodificar o endereço');
        }
      }

      const cleanData = {
        ...data,
        area_id: data.area_id || null,
        responsavel_id: data.responsavel_id || null,
        // FIX: Se o usuário é representante, forçar representante_id = user.id
        // (o `user` aqui é a resposta de getUser(): o id fica em user.user.id —
        //  antes lia user.id, que não existe, e gravava vazio)
        representante_id: isRepresentante ? user.user.id : (data.representante_id || null),
        data_prazo: data.data_prazo || null,
        logradouro: data.logradouro || null,
        numero: data.numero || null,
        bairro: data.bairro || null,
        cep: data.cep?.replace(/\D/g, '') || null,
        complemento: data.complemento || null,
        observacoes: data.observacoes || null,
        humor: data.humor || null,
        origem: data.origem || null,
        criado_por: user.user.id,
        // Campos de geolocalização - preenchidos pela geocodificação acima
        latitude,
        longitude,
        geocodificado
      };

      // Remover campo estado que não existe na tabela
      const { estado, ...dataToInsert } = cleanData;

      const { data: demanda, error } = await supabase
        .from('demandas')
        .insert(dataToInsert)
        .select('id, protocolo, titulo')
        .single();

      if (error) throw error;

      // Gerar embedding em background (sem await — não bloqueia o usuário)
      supabase.functions.invoke('gerar-embedding', { body: { demanda_id: demanda.id } });

      if (files.length > 0) {
        await uploadFiles(demanda.id);
      }

      if (data.responsavel_id && data.responsavel_id !== user.user.id) {
        const { error: notificacaoError } = await supabase
          .from('notificacoes')
          .insert({
            remetente_id: user.user.id,
            destinatario_id: data.responsavel_id,
            tipo: 'atribuicao',
            titulo: 'Nova demanda atribuída',
            mensagem: `${criador?.nome || 'Usuário'} atribuiu você à demanda #${demanda.protocolo}: "${demanda.titulo}"`,
            url_destino: `/demandas?id=${demanda.id}`,
            lida: false
          });

        if (notificacaoError) {
          console.error('Erro ao criar notificação:', notificacaoError);
        }
      }

      return { demanda, geocodificado: coordenadas.lat !== null };
    },
    onSuccess: (result) => {
      const geoMsg = result.geocodificado 
        ? " Localização mapeada automaticamente!" 
        : "";
      
      toast({
        title: "Demanda criada com sucesso!",
        description: `A nova demanda foi registrada no sistema.${geoMsg}`
      });
      queryClient.invalidateQueries({ queryKey: ['demandas'] });
      queryClient.invalidateQueries({ queryKey: ['demandas-mapa-all'] });
      // FIX: Invalidar queries do portal do representante
      queryClient.invalidateQueries({ queryKey: ['rep-demandas'] });
      queryClient.invalidateQueries({ queryKey: ['rep-dashboard-kpis'] });
      queryClient.invalidateQueries({ queryKey: ['rep-dashboard-chart-data'] });
      queryClient.invalidateQueries({ queryKey: ['rep-dashboard-recentes'] });
      avisarSalvo({ protocolo: result.demanda?.protocolo, titulo: result.demanda?.titulo });
      setOpen(false);
      resetForm();
    },
    onError: (error) => {
      avisarFalhaSalvar(error.message);
      toast({
        title: "Erro ao criar demanda",
        description: error.message,
        variant: "destructive"
      });
    }
  });

  const resetForm = () => {
    setFiles([]);
    setCoordenadas({ lat: null, lng: null, fonte: null });
    setEnderecoPreenchido(false);
    setFormData({
      titulo: "",
      descricao: "",
      municipe_id: "",
      area_id: "",
      prioridade: "media",
      responsavel_id: "",
      representante_id: "",
      status: "solicitada",
      data_prazo: "",
      logradouro: "",
      numero: "",
      bairro: "",
      cidade: "",
      estado: "SP",
      cep: "",
      complemento: "",
      observacoes: "",
      humor: null,
      origem: ""
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.titulo || !formData.descricao || !formData.municipe_id) {
      toast({
        title: "Campos obrigatórios",
        description: "Preencha o título, descrição e selecione um munícipe.",
        variant: "destructive"
      });
      return;
    }
    createDemanda.mutate(formData);
  };

  // ── Jotinha: preenche o formulário conversando ──────────────────
  const atual = useRef({ formData, areas, usuarios, representantes, statusList, municipeNome: "", nArquivos: 0, arquivos: [] as File[] });
  atual.current = { ...atual.current, formData, areas, usuarios, representantes, statusList, nArquivos: files.length, arquivos: files };

  /** Destaca o campo (rola até ele e dá um brilho) enquanto o Jotinha preenche. */
  const destacar = (campo: string) => {
    const el = document.querySelector(`[data-jotinha-form] label[for="${campo}"]`)?.parentElement as HTMLElement | null;
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.style.borderRadius = "10px";
    el.animate?.([
      { boxShadow: "0 0 0 0 hsl(var(--primary) / 0)", backgroundColor: "hsl(var(--primary) / 0)" },
      { boxShadow: "0 0 0 6px hsl(var(--primary) / .22)", backgroundColor: "hsl(var(--primary) / .07)", offset: 0.25 },
      { boxShadow: "0 0 0 0 hsl(var(--primary) / 0)", backgroundColor: "hsl(var(--primary) / 0)" },
    ], { duration: 1600, easing: "ease-out" });
  };

  /** Atualiza o formulário e a cópia que o Jotinha lê (sem esperar a tela renderizar). */
  const aplicar = (patch: Partial<typeof formData>) => {
    atual.current.formData = { ...atual.current.formData, ...patch };
    setFormData((p) => ({ ...p, ...patch }));
  };

  /** "Digita" o texto aos poucos, como se alguém estivesse escrevendo. */
  const digitar = async (campo: keyof typeof formData, texto: string) => {
    const passos = Math.min(28, Math.max(5, Math.ceil(texto.length / 4)));
    for (let i = 1; i <= passos; i++) {
      const parte = texto.slice(0, Math.ceil((texto.length * i) / passos));
      aplicar({ [campo]: parte });
      await esperar(22);
    }
  };

  /** Homônimos (ou nomes parecidos) oferecidos na última pergunta ("qual deles?") — também aparecem como botões no campo */
  type Candidato = { id: string; nome: string; bairro: string | null; demandas?: number };
  const candidatos = useRef<Candidato[]>([]);
  const [opcoesMunicipe, setOpcoesMunicipe] = useState<Candidato[]>([]);
  const escolherMunicipe = async (m: { id: string; nome: string }) => {
    destacar("municipe");
    atual.current.municipeNome = m.nome;
    candidatos.current = [];
    setOpcoesMunicipe([]);
    aplicar({ municipe_id: m.id });
    await esperar(300);
  };
  /** Quantas demandas cada um já tem (ajuda a saber quem é quem) */
  const comDemandas = async (lista: Candidato[]) => Promise.all(lista.map(async (m) => {
    const { count } = await supabase.from("demandas").select("id", { count: "exact", head: true }).eq("municipe_id", m.id);
    return { ...m, demandas: count ?? 0 };
  }));
  const descreverCandidato = (m: Candidato) => `${m.nome}${m.bairro ? `, do ${m.bairro}` : ""}${m.demandas ? `, com ${m.demandas} ${m.demandas === 1 ? "demanda" : "demandas"}` : ""}`;
  /** Entre os homônimos oferecidos: pelo nome, pelo bairro ou pela ordem ("o primeiro", "o segundo"). */
  const escolherEntreCandidatos = (dito: string) => {
    const lista = candidatos.current;
    if (!lista.length) return null;
    const n = normalizar(dito);
    // Uma sugestão só: "sim", "é esse", "isso"
    if (lista.length === 1 && /^(sim|isso|esse|essa|e esse|e essa|e ele|e ela|exato|correto|pode|confirmo|certo)\b/.test(n)) return lista[0];
    const ordem = [/\b(primeir|1)/, /\b(segund|2)/, /\b(terceir|3)/, /\b(quart|4)/, /\b(quint|5)/].findIndex((r) => r.test(n));
    if (ordem >= 0 && lista[ordem]) return lista[ordem];
    if (/\bultim/.test(n)) return lista[Math.min(lista.length, 4) - 1];
    const porNome = lista.filter((m) => normalizar(m.nome) === n || n.includes(normalizar(m.nome)));
    if (porNome.length === 1) return porNome[0];
    const porBairro = lista.filter((m) => m.bairro && n.includes(normalizar(m.bairro)));
    if (porBairro.length === 1) return porBairro[0];
    const parecidos = lista.filter((m) => normalizar(m.nome).includes(n));
    return parecidos.length === 1 ? parecidos[0] : null;
  };

  const resolverMunicipe = async (nome: string): Promise<string | null> => {
    const daLista = escolherEntreCandidatos(nome);
    if (daLista) { await escolherMunicipe(daLista); return null; }
    let q = supabase.from("municipes").select("id, nome, bairro").order("nome").limit(8);
    if (isRepresentante && user?.id) q = q.eq("representante_id", user.id);
    q = aplicarBusca(q, nome, { campos: CAMPOS_PADRAO_MUNICIPE });
    const { data } = await q;
    const lista = (data ?? []) as Candidato[];
    const exatos = lista.filter((m) => normalizar(m.nome) === normalizar(nome));
    const escolhido = lista.length === 1 ? lista[0] : exatos.length === 1 ? exatos[0] : null;
    if (escolhido) { await escolherMunicipe(escolhido); return null; }
    const ordinais = ["o primeiro", "o segundo", "o terceiro", "o quarto", "o quinto"];
    if (!lista.length) {
      // Nada com esse nome: procura nomes parecidos (a voz pode ter trocado uma letra: "Ruan" × "Juan")
      const pedacos = pedacosDoNome(nome);
      if (pedacos.length) {
        let q2 = supabase.from("municipes").select("id, nome, bairro").limit(300);
        if (isRepresentante && user?.id) q2 = q2.eq("representante_id", user.id);
        q2 = q2.or(pedacos.map((p) => `busca.ilike.%${p}%`).join(","));
        const { data: d2 } = await q2;
        const parecidos = await comDemandas(ordenarParecidos(nome, (d2 ?? []) as Candidato[]).slice(0, 4));
        if (parecidos.length) {
          candidatos.current = parecidos;
          setOpcoesMunicipe(parecidos);
          return parecidos.length === 1
            ? `Não achei ${nome} no cadastro. Será que é ${descreverCandidato(parecidos[0])}? Se for, diga sim; se for alguém novo, diga que é novo.`
            : `Não achei ${nome} exatamente, mas tem nomes parecidos: ${parecidos.map((m, i) => `${ordinais[i]}, ${descreverCandidato(m)}`).join("; ")}. É algum deles, ou é alguém novo?`;
        }
      }
      return `Não achei ${nome} no cadastro de munícipes. É alguém novo? Se for, posso cadastrar ${nome} agora.`;
    }
    candidatos.current = await comDemandas(lista.slice(0, 5));
    setOpcoesMunicipe(candidatos.current);
    const nomes = candidatos.current.map((m, i) => `${ordinais[i]}, ${descreverCandidato(m)}`);
    return `Achei ${lista.length >= 6 ? "vários" : lista.length} munícipes com esse nome: ${nomes.join("; ")}. Qual deles?${lista.length >= 6 ? " Se não for nenhum, me diga o bairro." : ""}`;
  };

  /** Munícipe novo (a pessoa confirmou que não está no cadastro): cadastra e já coloca na demanda. */
  const cadastrarMunicipe = async (nome: string): Promise<string | null> => {
    const limpo = nome.trim().replace(/\s+/g, " ").slice(0, 120);
    if (limpo.split(" ").length < 2) return "Me diz o nome completo, com sobrenome, para eu cadastrar.";
    const { data, error } = await supabase.from("municipes")
      .insert({ nome: limpo, representante_id: isRepresentante ? user?.id ?? null : null })
      .select("id, nome").single();
    if (error) return `Não consegui cadastrar: ${error.message}`;
    queryClient.invalidateQueries({ queryKey: ["municipes"] });
    await escolherMunicipe(data as any);
    return null;
  };

  const preencherDoJotinha = async (v: Record<string, string>): Promise<ResultadoPreencher> => {
    const { areas: ar, usuarios: us, representantes: rp, statusList: st } = atual.current;
    const aplicados: string[] = [], avisos: string[] = [];
    const ordem = ["titulo", "descricao", "municipe", "municipe_novo", "area", "responsavel", "representante", "status", "cep", "logradouro", "numero", "bairro", "cidade", "estado", "complemento", "prioridade", "data_prazo", "origem", "observacoes"];
    for (const campo of ordem) {
      const bruto = String(v[campo] ?? "").trim();
      if (!bruto) continue;
      switch (campo) {
        case "titulo": case "descricao": case "observacoes": case "logradouro": case "numero": case "bairro": case "cidade": case "complemento":
          destacar(campo);
          await digitar(campo as keyof typeof formData, bruto.slice(0, campo === "titulo" ? 150 : 4000));
          aplicados.push(campo);
          break;
        case "estado":
          destacar(campo);
          aplicar({ estado: bruto.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2) });
          aplicados.push(campo);
          break;
        case "cep": {
          const d = bruto.replace(/\D/g, "");
          if (d.length !== 8) { avisos.push(`O CEP ${bruto} parece incompleto; tem 8 números.`); break; }
          destacar("cep");
          aplicar({ cep: formatarCep(d) });
          const r = await buscarCep(d);
          if (r) { const p = atual.current.formData; aplicar({ logradouro: r.logradouro || p.logradouro, bairro: r.bairro || p.bairro, cidade: r.cidade || p.cidade, estado: r.estado || p.estado }); }
          aplicados.push("cep");
          break;
        }
        case "data_prazo":
          if (/^\d{4}-\d{2}-\d{2}$/.test(bruto)) { destacar(campo); aplicar({ data_prazo: bruto }); aplicados.push(campo); }
          break;
        case "prioridade": {
          const p = acharPorNome([...PRIORIDADES], bruto, (x) => x.rotulo);
          if (p) { destacar(campo); aplicar({ prioridade: p.valor }); aplicados.push(campo); }
          break;
        }
        case "area": {
          const a = acharPorNome(ar, bruto, (x: any) => x.nome) as any;
          if (a) { destacar(campo); aplicar({ area_id: a.id }); aplicados.push(campo); }
          else avisos.push(`Não achei a área "${bruto}". As áreas são: ${ar.map((x: any) => x.nome).join(", ")}.`);
          break;
        }
        case "responsavel": {
          const u = /^(eu|comigo|mim|eu mesmo|eu mesma)$/.test(normalizar(bruto)) ? us.find((x: any) => x.id === user?.id) : acharPorNome(us, bruto, (x: any) => x.nome);
          if (u) { destacar(campo); aplicar({ responsavel_id: (u as any).id }); aplicados.push(campo); }
          else avisos.push(`Não achei "${bruto}" na equipe.`);
          break;
        }
        case "representante": {
          if (isRepresentante) break;
          const r = acharPorNome(rp, bruto, (x: any) => x.nome) as any;
          if (r) { aplicar({ representante_id: r.id }); aplicados.push(campo); }
          break;
        }
        case "status": {
          const s = acharPorNome(st, bruto, (x: any) => x.nome) || st.find((x: any) => x.slug === bruto);
          if (s) { destacar(campo); aplicar({ status: (s as any).slug }); aplicados.push(campo); }
          break;
        }
        case "origem": {
          const o = acharPorNome(ORIGENS, bruto, (x) => x.rotulo) || ORIGENS.find((x) => x.valor === bruto);
          if (o) { destacar(campo); aplicar({ origem: o.valor }); aplicados.push(campo); }
          break;
        }
        case "municipe_novo": {
          const aviso = await cadastrarMunicipe(bruto);
          if (aviso) avisos.push(aviso); else aplicados.push("municipe");
          break;
        }
        case "municipe": {
          if (v.municipe_novo) break; // vai ser cadastrado logo abaixo
          // Já escolhido (ex.: tocou no botão): a IA só repetiu o nome
          if (atual.current.formData.municipe_id && normalizar(bruto) === normalizar(atual.current.municipeNome)) { aplicados.push(campo); break; }
          const aviso = await resolverMunicipe(bruto);
          if (aviso) avisos.push(aviso); else aplicados.push(campo);
          break;
        }
      }
    }
    await esperar(60); // deixa a tela atualizar antes de seguir
    return { aplicados, avisos };
  };

  // O formulário do Jotinha fica registrado mesmo minimizado (os campos seguem se preenchendo)
  const doJotinha = controlado && !!assistente;
  const registrado = open || doJotinha;
  useEffect(() => {
    if (!registrado) return;
    const camposJotinha = (): CampoFormulario[] => {
      const { areas: ar, usuarios: us, representantes: rp, statusList: st } = atual.current;
      return [
        { campo: "titulo", rotulo: "Título", tipo: "texto", obrigatorio: true },
        { campo: "descricao", rotulo: "Descrição (o relato)", tipo: "texto_longo", obrigatorio: true },
        { campo: "municipe", rotulo: "Munícipe (quem pediu)", tipo: "municipe", obrigatorio: true },
        { campo: "municipe_novo", rotulo: "Munícipe novo a cadastrar (só se o sistema não achou e a pessoa confirmou)", tipo: "texto" },
        { campo: "area", rotulo: "Área", tipo: "opcao", opcoes: ar.map((a: any) => a.nome) },
        { campo: "responsavel", rotulo: "Responsável na equipe", tipo: "opcao", opcoes: us.map((u: any) => u.nome) },
        ...(isRepresentante || !rp.length ? [] : [{ campo: "representante", rotulo: "Representante", tipo: "opcao" as const, opcoes: rp.map((r: any) => r.nome) }]),
        { campo: "status", rotulo: "Status", tipo: "opcao", opcoes: st.map((s: any) => s.nome) },
        { campo: "cep", rotulo: "CEP", tipo: "cep" },
        { campo: "logradouro", rotulo: "Rua / logradouro", tipo: "texto" },
        { campo: "numero", rotulo: "Número", tipo: "texto" },
        { campo: "bairro", rotulo: "Bairro", tipo: "texto" },
        { campo: "cidade", rotulo: "Cidade", tipo: "texto" },
        { campo: "complemento", rotulo: "Complemento", tipo: "texto" },
        { campo: "prioridade", rotulo: "Prioridade", tipo: "opcao", opcoes: PRIORIDADES.map((p) => p.rotulo) },
        { campo: "data_prazo", rotulo: "Prazo de entrega", tipo: "data" },
        { campo: "origem", rotulo: "Origem (por onde chegou)", tipo: "opcao", opcoes: ORIGENS.map((o) => o.rotulo) },
        { campo: "anexos", rotulo: "Anexos (fotos, PDFs, vídeos) — o sistema conta; nunca preencha", tipo: "anexo" },
        { campo: "observacoes", rotulo: "Observações", tipo: "texto_longo" },
      ];
    };
    const valoresJotinha = () => {
      const { formData: f, areas: ar, usuarios: us, statusList: st, municipeNome } = atual.current;
      return {
        titulo: f.titulo, descricao: f.descricao.slice(0, 400),
        municipe: f.municipe_id ? municipeNome || "(já escolhido)" : "",
        area: (ar as any[]).find((a) => a.id === f.area_id)?.nome || "",
        responsavel: (us as any[]).find((u) => u.id === f.responsavel_id)?.nome || "",
        status: (st as any[]).find((s) => s.slug === f.status)?.nome || f.status,
        cep: f.cep, logradouro: f.logradouro, numero: f.numero, bairro: f.bairro, cidade: f.cidade, complemento: f.complemento,
        prioridade: PRIORIDADES.find((p) => p.valor === f.prioridade)?.rotulo || "",
        data_prazo: f.data_prazo, origem: ORIGENS.find((o) => o.valor === f.origem)?.rotulo || "", observacoes: f.observacoes.slice(0, 300),
        anexos: atual.current.nArquivos ? `${atual.current.nArquivos} arquivo(s)` : "",
      };
    };
    return registrarFormulario({
      id: "nova_demanda",
      titulo: "Nova demanda",
      campos: camposJotinha,
      valores: valoresJotinha,
      preencher: preencherDoJotinha,
      enviar: () => {
        const f = atual.current.formData;
        const faltando = [!f.titulo && "o título", !f.descricao && "a descrição", !f.municipe_id && "o munícipe"].filter(Boolean) as string[];
        if (faltando.length) return faltando;
        if (!createDemanda.isPending) createDemanda.mutate(f);
        return [];
      },
      global: doJotinha,
      anexar: (novos: File[]) => {
        atual.current.nArquivos += novos.length;
        setFiles((p) => [...p, ...novos]);
        document.querySelector('[data-jotinha-form] input[type="file"]')?.closest("div")?.scrollIntoView({ block: "center", behavior: "smooth" });
      },
      // Formulário de uma página: passa o que já tem para o do Jotinha (que sobrevive à troca de tela)
      transferir: doJotinha ? undefined : async (voz: boolean) => {
        const v: Record<string, string> = { ...valoresJotinha(), descricao: atual.current.formData.descricao, observacoes: atual.current.formData.observacoes };
        const idMunicipe = atual.current.formData.municipe_id;
        if (idMunicipe && !atual.current.municipeNome) {
          const { data } = await supabase.from("municipes").select("nome").eq("id", idMunicipe).maybeSingle();
          v.municipe = (data as any)?.nome || "";
        }
        const valores = Object.fromEntries(Object.entries(v).filter(([k, x]) => x && x !== "(já escolhido)" && k !== "anexos"));
        const anexos = [...atual.current.arquivos];
        setOpen(false);
        window.setTimeout(() => abrirFormularioComJotinha("nova_demanda", { valores, voz, anexos }), 250);
      },
    });
  }, [registrado]); // eslint-disable-line react-hooks/exhaustive-deps

  // Aberto pelo Jotinha: começa a conversa uma vez só (com o que ele já sabia, se veio do chat)
  const iniciou = useRef(false);
  useEffect(() => {
    if (!open || !assistente || iniciou.current) return;
    iniciou.current = true;
    const t = window.setTimeout(async () => {
      if (assistente.anexos?.length) { atual.current.nArquivos += assistente.anexos.length; setFiles((p) => [...p, ...assistente.anexos!]); }
      if (assistente.valores && Object.keys(assistente.valores).length) await preencherDoJotinha(assistente.valores);
      iniciarAssistente({ voz: assistente.voz, relato: assistente.relato });
    }, 350);
    return () => window.clearTimeout(t);
  }, [open, assistente]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {(!controlado || trigger) && (
        <DialogTrigger asChild>
          {trigger ?? (
            <Button>
              <Plus className="h-4 w-4 mr-2" />
              Nova Demanda
            </Button>
          )}
        </DialogTrigger>
      )}
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Nova Demanda</DialogTitle>
        </DialogHeader>

        {/* Jotinha: preencher conversando (fica no topo enquanto rola) */}
        <div className="sticky -top-6 z-20 -mx-6 -mt-2 bg-background/95 px-6 pb-2 pt-2 backdrop-blur supports-[backdrop-filter]:bg-background/80">
          <BarraJotinha />
        </div>

        <form onSubmit={handleSubmit} className="space-y-6" data-jotinha-form>
          {/* Informações Básicas */}
          <div className="space-y-4">
            <h3 className="text-lg font-semibold">Informações Básicas</h3>
            
            <div className="space-y-2">
              <Label htmlFor="titulo">Título *</Label>
              <Input
                id="titulo"
                value={formData.titulo}
                onChange={(e) => setFormData(prev => ({ ...prev, titulo: e.target.value }))}
                placeholder="Título da demanda"
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="descricao">Descrição *</Label>
              <Textarea
                id="descricao"
                value={formData.descricao}
                onChange={(e) => setFormData(prev => ({ ...prev, descricao: e.target.value }))}
                placeholder="Descreva a demanda em detalhes"
                rows={4}
                required
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="municipe">Munícipe *</Label>
                <MunicipeCombobox
                  value={formData.municipe_id}
                  onChange={(id) => setFormData(prev => ({ ...prev, municipe_id: id }))}
                  placeholder="Buscar por nome, telefone ou bairro..."
                  representanteId={isRepresentante ? user?.id : undefined}
                />
                {opcoesMunicipe.length > 0 && !formData.municipe_id && (
                  <div className="rounded-md border border-primary/20 bg-primary/5 p-2">
                    <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">O Jotinha achou estes — toque para escolher:</p>
                    <div className="flex flex-wrap gap-1.5">
                      {opcoesMunicipe.map((m) => (
                        <button key={m.id} type="button" onClick={async () => {
                          await escolherMunicipe(m);
                          // Na ligação, o Jotinha fica sabendo e segue para a próxima pergunta
                          const l = estadoLigacao();
                          if (l.ativo && l.modo === "formulario") responderAssistente(`É ${m.nome}${m.bairro ? `, do ${m.bairro}` : ""}.`);
                        }}
                          className="rounded-full border bg-background px-2.5 py-1 text-left text-xs hover:border-primary/50">
                          <span className="font-medium">{m.nome}</span>
                          {(m.bairro || m.demandas) && <span className="text-muted-foreground"> · {[m.bairro, m.demandas ? `${m.demandas} dem.` : ""].filter(Boolean).join(" · ")}</span>}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="area">Área</Label>
                <Select
                  value={formData.area_id}
                  onValueChange={(value) => 
                    setFormData(prev => ({ ...prev, area_id: value }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Selecione uma área" />
                  </SelectTrigger>
                  <SelectContent>
                    {areas.map((area) => (
                      <SelectItem key={area.id} value={area.id}>
                        {area.nome}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Humorômetro - Humor do Munícipe */}
              <div className="md:col-span-2">
                <HumorSelector
                  value={formData.humor}
                  onChange={(value) => setFormData(prev => ({ ...prev, humor: value }))}
                  label="Como o munícipe está se sentindo?"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="responsavel">Responsável</Label>
                <Select
                  value={formData.responsavel_id}
                  onValueChange={(value) => 
                    setFormData(prev => ({ ...prev, responsavel_id: value }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Selecione o responsável" />
                  </SelectTrigger>
                  <SelectContent>
                    {usuarios.map((usuario) => (
                      <SelectItem key={usuario.id} value={usuario.id}>
                        {usuario.nome}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* FIX: Representante logado não vê o seletor — é auto-preenchido */}
              {isRepresentante ? (
                <div className="space-y-2">
                  <Label>Representante</Label>
                  <div className="flex items-center gap-2 h-10 px-3 border rounded-md bg-muted/50 text-sm text-muted-foreground">
                    Vinculada automaticamente a você
                  </div>
                </div>
              ) : (
              <div className="space-y-2">
                <Label>Representante</Label>
                <Select
                  value={formData.representante_id || "none"}
                  onValueChange={(v) => setFormData(prev => ({ ...prev, representante_id: v === "none" ? "" : v }))}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Nenhum representante" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">
                      <span className="text-muted-foreground">Nenhum representante</span>
                    </SelectItem>
                    {representantes.map((r: any) => (
                      <SelectItem key={r.id} value={r.id}>{r.nome}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="status">Status</Label>
                <Select
                  value={formData.status}
                  onValueChange={(value) => 
                    setFormData(prev => ({ ...prev, status: value }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {statusList.map((status) => (
                      <SelectItem key={status.slug} value={status.slug}>
                        <div className="flex items-center gap-2">
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: status.cor }}
                          />
                          {status.nome}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>

          {/* Endereço */}
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <h3 className="text-lg font-semibold">Endereço da Demanda</h3>
              <MapPin className="h-4 w-4 text-muted-foreground" />
            </div>

            {/* Campo CEP com busca */}
            <div className="flex gap-2">
              <div className="flex-1 space-y-2">
                <Label htmlFor="cep">CEP</Label>
                <div className="flex gap-2">
                  <Input
                    id="cep"
                    value={formData.cep}
                    onChange={(e) => handleCepChange(e.target.value)}
                    placeholder="00000-000"
                    maxLength={9}
                    className="flex-1"
                  />
                  <Button 
                    type="button" 
                    variant="secondary"
                    onClick={handleBuscarCep}
                    disabled={isBuscandoCep || !validarCep(formData.cep)}
                  >
                    {isBuscandoCep ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Search className="h-4 w-4" />
                    )}
                    <span className="ml-2 hidden sm:inline">Buscar</span>
                  </Button>
                </div>
              </div>
            </div>

           {/* Indicador de coordenadas */}
            {coordenadas.lat && coordenadas.lng && (
              <div className="flex items-center gap-2 text-sm text-green-600 bg-green-50 p-2 rounded-md dark:bg-green-950/40 dark:text-green-400">
                <CheckCircle2 className="h-4 w-4" />
                <span>
                  Localização mapeada: {coordenadas.lat.toFixed(6)}, {coordenadas.lng.toFixed(6)}
                  {coordenadas.fonte && (
                    <span className="text-xs text-green-500 ml-2">
                      (via {coordenadas.fonte === 'brasilapi' ? 'BrasilAPI' : coordenadas.fonte === 'mapbox' ? 'Mapbox' : 'OpenStreetMap'})
                    </span>
                  )}
                </span>
              </div>
            )}
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="logradouro">Logradouro</Label>
                <Input
                  id="logradouro"
                  value={formData.logradouro}
                  onChange={(e) => setFormData(prev => ({ ...prev, logradouro: e.target.value }))}
                  placeholder="Rua, Avenida, etc."
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="numero">Número</Label>
                <Input
                  id="numero"
                  value={formData.numero}
                  onChange={(e) => setFormData(prev => ({ ...prev, numero: e.target.value }))}
                  placeholder="Número"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="bairro">Bairro</Label>
                <Input
                  id="bairro"
                  value={formData.bairro}
                  onChange={(e) => setFormData(prev => ({ ...prev, bairro: e.target.value }))}
                  placeholder="Bairro"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="cidade">Cidade</Label>
                <Input
                  id="cidade"
                  value={formData.cidade}
                  onChange={(e) => setFormData(prev => ({ ...prev, cidade: e.target.value }))}
                  placeholder="Cidade"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="estado">Estado</Label>
                <Input
                  id="estado"
                  value={formData.estado}
                  onChange={(e) => setFormData(prev => ({ ...prev, estado: e.target.value }))}
                  placeholder="SP"
                  maxLength={2}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="complemento">Complemento</Label>
                <Input
                  id="complemento"
                  value={formData.complemento}
                  onChange={(e) => setFormData(prev => ({ ...prev, complemento: e.target.value }))}
                  placeholder="Apt, Bloco, etc."
                />
              </div>
            </div>
          </div>

          {/* Configurações */}
          <div className="space-y-4">
            <h3 className="text-lg font-semibold">Configurações</h3>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="prioridade">Prioridade</Label>
                <Select
                  value={formData.prioridade}
                  onValueChange={(value: "baixa" | "media" | "alta" | "urgente") => 
                    setFormData(prev => ({ ...prev, prioridade: value }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="baixa">Baixa</SelectItem>
                    <SelectItem value="media">Média</SelectItem>
                    <SelectItem value="alta">Alta</SelectItem>
                    <SelectItem value="urgente">Urgente</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="data_prazo">Prazo de Entrega</Label>
                <Input
                  id="data_prazo"
                  type="date"
                  value={formData.data_prazo}
                  onChange={(e) => setFormData(prev => ({ ...prev, data_prazo: e.target.value }))}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="origem">Origem da Demanda</Label>
              <Select
                value={formData.origem}
                onValueChange={(value) => 
                  setFormData(prev => ({ ...prev, origem: value }))
                }
              >
                <SelectTrigger>
                  <SelectValue placeholder="Selecione a origem" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="whatsapp_mandato">WhatsApp Mandato</SelectItem>
                  <SelectItem value="whatsapp_assessoria">WhatsApp Assessoria</SelectItem>
                  <SelectItem value="whatsapp_parlamentar">WhatsApp Parlamentar</SelectItem>
                  <SelectItem value="instagram">Instagram</SelectItem>
                  <SelectItem value="facebook">Facebook</SelectItem>
                  <SelectItem value="tiktok">Tiktok</SelectItem>
                  <SelectItem value="gabinete">Gabinete</SelectItem>
                  <SelectItem value="em_agenda">Em Agenda</SelectItem>
                  <SelectItem value="outro">Outro</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="observacoes">Observações</Label>
              <Textarea
                id="observacoes"
                value={formData.observacoes}
                onChange={(e) => setFormData(prev => ({ ...prev, observacoes: e.target.value }))}
                placeholder="Observações adicionais"
                rows={3}
              />
            </div>
          </div>

          {/* Anexos */}
          <div className="space-y-4">
            <h3 className="text-lg font-semibold">Anexos</h3>
            
            <div className="flex items-center gap-4">
              <label htmlFor="file-upload" className="cursor-pointer">
                <div className="flex items-center gap-2 px-4 py-2 border rounded-md hover:bg-accent">
                  <Upload className="h-4 w-4" />
                  <span className="text-sm">Adicionar arquivo</span>
                </div>
                <input
                  id="file-upload"
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.gif,.webp,.mp4,.webm,.ogg,.mov,.avi,.mkv,.m4v"
                  multiple
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
              <span className="text-xs text-muted-foreground">PDF, imagens e vídeos (máx. 50MB cada)</span>
            </div>

            {files.length > 0 && (
              <div className="space-y-2">
                {files.map((file, index) => (
                  <div key={index} className="flex items-center justify-between p-2 bg-accent rounded-md">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <LocalFileThumbnail
                        file={file}
                        onClick={() => isPreviewable(file.name, file.type) ? setPreviewIndex(index) : undefined}
                      />
                      <div className="min-w-0">
                        <span className="text-sm truncate block">{file.name}</span>
                        <span className="text-xs text-muted-foreground">{(file.size / 1024 / 1024).toFixed(2)} MB</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 ml-2 shrink-0">
                      {isPreviewable(file.name, file.type) && (
                        <Eye
                          className="h-4 w-4 cursor-pointer text-muted-foreground hover:text-foreground"
                          onClick={() => setPreviewIndex(index)}
                        />
                      )}
                      <X 
                        className="h-4 w-4 cursor-pointer text-muted-foreground hover:text-foreground" 
                        onClick={() => removeFile(index)}
                      />
                    </div>
                  </div>
                ))}

                {/* Preview Dialog */}
                <AnexoPreviewDialog
                  open={previewIndex !== null}
                  onOpenChange={(open) => { if (!open) setPreviewIndex(null); }}
                  localFile={previewIndex !== null ? files[previewIndex] : null}
                  hasPrev={previewIndex !== null && previewIndex > 0}
                  hasNext={previewIndex !== null && previewIndex < files.length - 1}
                  onPrev={() => setPreviewIndex((i) => (i !== null && i > 0 ? i - 1 : i))}
                  onNext={() => setPreviewIndex((i) => (i !== null && i < files.length - 1 ? i + 1 : i))}
                />
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-4">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={createDemanda.isPending}>
              {createDemanda.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Criando...
                </>
              ) : (
                "Criar Demanda"
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
