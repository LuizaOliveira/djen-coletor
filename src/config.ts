import { Busca } from "./types/tipo"

export const BASE_URL = 'https://comunicaapi.pje.jus.br/api/v1/comunicacao'
export const TRIBUNAL = 'TJMA'
export const ITENS_POR_PAGINA = 100

export const SEARCHES: Busca[] = [
  { field: 'nomeAdvogado', value: 'clodonil monteiro pereira' },
  { field: 'nomeParte', value: 'Clodonil Monteiro' },
]