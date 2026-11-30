import { BASE_URL, TRIBUNAL, ITENS_POR_PAGINA, SEARCHES } from './config'
import { Busca, Comunicacao, RespostaApi } from './types/tipo'

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

async function buscarPagina(
  busca: Busca,
  inicio: string,
  fim: string,
  pagina: number
): Promise<RespostaApi> {
  const params = new URLSearchParams({
    [busca.field]: busca.value,
    siglaTribunal: TRIBUNAL,
    dataDisponibilizacaoInicio: inicio,
    dataDisponibilizacaoFim: fim,
    itensPorPagina: String(ITENS_POR_PAGINA),
    pagina: String(pagina),
  })

  for (let tentativa = 1; tentativa <= 3; tentativa++) {
    const resp = await fetch(`${BASE_URL}?${params}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(20000),
    })
    if (resp.ok) return (await resp.json()) as RespostaApi
    if (resp.status === 429 || resp.status >= 500) {
      await sleep(tentativa * 5000)
      continue
    }
    throw new Error(`API respondeu ${resp.status}`)
  }
  throw new Error('API indisponível após 3 tentativas')
}

async function buscarTudo(busca: Busca, inicio: string, fim: string): Promise<Comunicacao[]> {
  const itens: Comunicacao[] = []
  let pagina = 1
  while (true) {
    const dados = await buscarPagina(busca, inicio, fim, pagina)
    const lista = Array.isArray(dados.items) ? dados.items : []
    const total = dados.count ?? itens.length + lista.length

    if (lista.length === 0 && itens.length < total) {
      throw new Error(
        `API retornou página ${pagina} vazia (${itens.length}/${total} itens) para ${busca.field}`,
      )
    }

    itens.push(...lista)
    if (lista.length < ITENS_POR_PAGINA || itens.length >= total) break
    pagina++
    await sleep(300)
  }
  return itens
}

export async function coletarPeriodo(inicio: string, fim: string): Promise<Comunicacao[]> {
  const porId = new Map<number, Comunicacao>()
  for (const busca of SEARCHES) {
    for (const item of await buscarTudo(busca, inicio, fim)) {
      porId.set(item.id, item)
    }
  }
  return [...porId.values()]
}