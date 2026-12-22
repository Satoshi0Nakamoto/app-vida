export type LocalArmazenamento = 'geladeira' | 'freezer' | 'armario' | 'fruteira';
export type StatusEstoque = 'disponivel' | 'consumido' | 'descartado';
export type AbaAtiva = 'visao-geral' | 'despensa' | 'gastos' | 'receitas' | 'perfil';

export interface ProdutoReferencia {
  id: string;
  nome_padrao: string;
  sinonimos: string[];
  categoria: string;
  unidade_padrao: string;
  local_padrao: LocalArmazenamento;
  dias_fora_geladeira: number;
  dias_na_geladeira: number;
  dias_freezer: number;
  dias_apos_aberto: number;
  peso_medio_gramas: number | null;
  preco_medio_brl: number;
  codigo_ean: string | null;
  dica_conservacao: string | null;
  icone: string;
  frequente: boolean;
}

export interface PerfilUsuario {
  id: string;
  email: string | null;
  nome: string;
  avatar_url?: string | null;
  plano: 'free' | 'pro';
  assinatura_status: 'ativo' | 'inativo' | 'trialing' | 'cancelado' | 'inadimplente';
  ciclo_plano: 'mensal' | 'anual' | null;
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
  data_renovacao?: string | null;
  trial_started_at?: string | null;
  trial_ends_at?: string | null;
  receitas_criadas_count: number;
  notas_lidas_mes?: number;
  receitas_bonus_indique: number;
  itens_salvos_count: number;
  itens_descartados_count: number;
  valor_economizado_brl: number;
  pessoas_na_casa: number;
  restricoes_alimentares: string[];
  telegram_chat_id: string | null;
  telegram_username: string | null;
  telegram_link_token?: string | null;
  alertas_ativos: boolean;
  codigo_indicacao: string | null;
  casa_compartilhada_codigo: string | null;
}

export interface EstoqueItem {
  id: string;
  user_id: string;
  produto_referencia_id: string | null;
  nome_exibicao: string;
  categoria: string;
  quantidade: number;
  peso_volume_unitario?: number | null;
  unidade_medida: string;
  local_armazenamento: LocalArmazenamento;
  data_validade: string; // YYYY-MM-DD
  aberto_em: string | null;
  medidor_nome: string | null;
  medidor_gramas: number | null;
  valor_estimado_brl: number;
  preco_pago?: number | null;
  nota_fiscal_id?: string | null;
  codigo_ean?: string | null;
  codigo_loja?: string | null;
  foto_url?: string | null;
  unidades_abertas?: number;
  peso_restante_aberto_g?: number | null;
  monitorar_falta?: boolean;
  cozinha_id?: string | null;
  status: StatusEstoque;
  ultimo_checkin_em?: string | null;
  created_at?: string;
}

export type PapelCozinha = 'dono' | 'editor' | 'visualizador';

export interface CozinhaResumo {
  id: string;
  nome: string;
  owner_id: string;
  papel: PapelCozinha;
}

export interface CozinhaMembro {
  id: string;
  cozinha_id: string;
  user_id: string | null;
  email_convidado: string | null;
  nome_membro: string | null;
  papel: PapelCozinha;
  status: 'ativo' | 'pendente';
  created_at?: string;
}

export interface CozinhaConvite {
  id?: string;
  token: string;
  cozinha_id: string;
  papel: 'editor' | 'visualizador';
  ativo: boolean;
}

export interface CozinhaAtividade {
  id: string;
  cozinha_id: string;
  user_id: string | null;
  autor_nome: string;
  resumo: string;
  created_at: string;
}

export interface RegistroConsumo {
  id?: string;
  user_id: string;
  cozinha_id?: string | null;
  estoque_item_id?: string | null;
  alimento_nome: string;
  quantidade_gramas: number;
  calorias_kcal: number;
  proteinas_g: number;
  origem: 'texto' | 'telegram' | 'manual';
  data_consumo?: string;
}

export interface ReceitaIngrediente {
  id: string;
  receita_id: string;
  produto_referencia_id?: string | null;
  nome_ingrediente: string;
  quantidade: number;
  unidade_medida: string;
}

export interface Receita {
  id: string;
  user_id: string | null;
  nome: string;
  modo_preparo: string;
  tempo_minutos: number;
  rendimento_porcoes: number;
  dica_anti_desperdicio: string | null;
  origem: 'manual' | 'voz_ia' | 'link_importado' | 'comunidade' | 'patrocinada';
  publica: boolean;
  patrocinador_marca: string | null;
  patrocinador_badge: string | null;
  patrocinador_ativo: boolean;
  ingredientes: ReceitaIngrediente[];
  created_at?: string;
}

export interface ItemListaCompras {
  id: string;
  user_id: string;
  produto_referencia_id: string | null;
  nome_item: string;
  quantidade: number;
  unidade_medida: string;
  comprado: boolean;
  origem_receita_nome: string | null;
}

export interface NotaFiscalRegistro {
  id: string;
  user_id: string;
  chave_acesso: string | null;
  estabelecimento_nome: string;
  estabelecimento_cnpj: string | null;
  data_compra: string;
  qtd_total_itens: number;
  valor_bruto: number;
  valor_descontos: number;
  valor_pago: number;
  valor_alimentos: number;
  valor_nao_alimentos: number;
  emitida_contingencia?: boolean;
  origem_importacao: 'pdf_sefaz' | 'qrcode' | 'foto' | 'telegram';
  created_at?: string;
}

export interface NotaFiscalItemRegistro {
  id: string;
  nota_id: string;
  user_id: string;
  cozinha_id?: string | null;
  codigo_ean: string | null;
  codigo_loja: string | null;
  descricao_original: string;
  nome_limpo: string;
  ingrediente_base: string;
  marca: string | null;
  categoria: string;
  eh_alimento: boolean;
  quantidade: number;
  peso_volume_unitario: number | null;
  unidade_medida: string;
  valor_unitario: number;
  valor_total: number;
  data_compra: string; // YYYY-MM-DD
  created_at?: string;
  estabelecimento_nome?: string;
}

export interface VariacaoPrecoIngrediente {
  user_id?: string;
  cozinha_id?: string | null;
  ingrediente_chave: string;
  ingrediente_base: string;
  nome_limpo: string;
  codigo_ean: string | null;
  unidade_medida: string;
  peso_volume_unitario: number | null;
  ultimo_preco_unitario: number;
  penultimo_preco_unitario: number | null;
  diferenca_reais: number | null;
  diferenca_percentual: number | null;
  ultimo_mercado_nome: string;
  penultimo_mercado_nome?: string | null;
  ultima_data_compra: string;
  penultima_data_compra?: string | null;
  qtd_compras_comparadas?: number;
}

export interface DueloMercadoItem {
  ingrediente_base: string;
  preco_a: number;
  preco_b: number;
  diferenca_brl: number;
  melhor_mercado: 'A' | 'B' | 'EMPATE';
  data_a?: string;
  data_b?: string;
}

export interface DueloMercadosResumo {
  mercado_a_chave: string;
  mercado_a_nome: string;
  mercado_b_chave: string;
  mercado_b_nome: string;
  qtd_itens_comuns: number;
  total_mercado_a: number;
  total_mercado_b: number;
  mercado_vencedor_nome: string;
  mercado_perdedor_nome: string;
  economia_cesta_brl: number;
  itens_mais_baratos_a: number;
  itens_mais_baratos_b: number;
  itens_comparados: DueloMercadoItem[];
}

export interface PrevisaoDuracaoEssencial {
  estoque_item_id: string;
  user_id?: string;
  cozinha_id?: string | null;
  nome_exibicao: string;
  total_ciclos: number;
  media_dias_por_unidade: number;
  data_prevista_fim: string;
  dias_restantes_estimados: number;
}

export interface RespostaModoPrateleira {
  termoBuscado: string;
  nomeExibicao: string;
  saldoResumoTexto: string;
  temEmCasa: boolean;
  estaEmFalta: boolean;
  ultimoPrecoUnitario: number | null;
  ultimoMercadoNome: string | null;
  ultimaDataCompra: string | null;
  menorPrecoHistorico: number | null;
  menorMercadoNome: string | null;
  menorDataCompra: string | null;
}

export interface AbatimentoReceitaConfirmado {
  estoqueItem: EstoqueItem;
  ingredienteNome: string;
  modoBaixa: 'gramas_parcial' | 'unidades';
  gramasDescontar: number;
  unidadesDescontar: number;
}
