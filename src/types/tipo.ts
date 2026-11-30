export interface Destinatario {
  comunicacao_id: number
  nome: string
  polo: string
}

export interface Comunicacao {
  id: number
  data_disponibilizacao: string
  siglaTribunal: string
  nomeOrgao?: string
  texto?: string
  numero_processo?: string
  numeroprocessocommascara?: string
  nomeClasse?: string
  tipoComunicacao?: string
  destinatarios?: Destinatario[]
  [campo: string]: unknown
}

export interface RespostaApi {
  status?: string
  message?: string
  count?: number
  items?: Comunicacao[]
}

export interface Busca {
  field: 'nomeAdvogado' | 'nomeParte'
  value: string
}