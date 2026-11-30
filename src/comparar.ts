import {
  lerLinhas,
  lerColunaDeAbas,
  reconstruirAbaFormatada,
  LinhaEntrada,
  listarAbas,
  garantirAba,
  nomeMesAtual,
  nomeMesPorData,
} from './sheets'
import { Comunicacao } from './types/tipo'

// "0001234-56.2024.8.10.0001" -> "00012345620248100001"
const normalizar = (s: string) => s.replace(/\D/g, '')

const env = (nome: string) => {
  const v = process.env[nome]
  if (!v) throw new Error(`Variável de ambiente "${nome}" não definida`)
  return v
}

/** Aba anual: nome composto apenas por 4 dígitos (ex: "2026"). Deve ser ignorada. */
const ehAbaAnual = (nome: string) => /^\d{4}$/.test(nome.trim())

/** Extrai os nomes das partes do array de destinatários. */
function extrairPartes(item: Comunicacao): string {
  return (item.destinatarios ?? []).map((d) => d.nome).join(' | ')
}

// ── Colunas gravadas no destino ──────────────────────────────────────────────
// A: DATA DISPONIBILIZAÇÃO
// B: Nº PROCESSO
// C: ÓRGÃO
// D: PARTE
// E: CLASSE
// F: TIPO
// G: DATA DA CAPTURA
// H: ID interno (deduplicação — pode ocultar na planilha)

const TITULO_PLANILHA = 'CONTROLE DE INTIMAÇÕES - MARANHÃO'
const CABECALHO_COLUNAS = [
  'DATA DISPONIBILIZAÇÃO',
  'Nº PROCESSO',
  'ÓRGÃO',
  'PARTE',
  'CLASSE',
  'TIPO',
  'DATA DA CAPTURA',
]

function ehLinhaEstrutural(linha: string[]): boolean {
  const colA = (linha[0] ?? '').trim()
  if (!colA) return true
  return colA === TITULO_PLANILHA || colA === CABECALHO_COLUNAS[0]
}

function normalizarLinha(linha: string[]): string[] {
  return Array.from({ length: 8 }, (_, idx) => linha[idx] ?? '')
}

function camposPrincipaisIguais(a: string[], b: string[]): boolean {
  for (let i = 0; i < 6; i++) {
    if ((a[i] ?? '') !== (b[i] ?? '')) return false
  }
  return true
}

function compararLinhasCronologicamente(a: string[], b: string[]): number {
  const porData = (a[0] ?? '').localeCompare(b[0] ?? '')
  if (porData !== 0) return porData
  const porProcesso = (a[1] ?? '').localeCompare(b[1] ?? '')
  if (porProcesso !== 0) return porProcesso
  return (a[7] ?? '').localeCompare(b[7] ?? '')
}

async function gravarNaAbaMensal(
  destId: string,
  aba: string,
  itensDoMes: Comunicacao[],
): Promise<{ novos: number; atualizados: number; processos: string[] }> {
  await garantirAba(destId, aba)

  const linhasExistentes = await lerLinhas(destId, `'${aba}'!A:H`)
  const temTitulo = (linhasExistentes[0]?.[0] ?? '').trim() === TITULO_PLANILHA

  const mapaPorId = new Map<string, string[]>()
  let tinhaDuplicatasOuDesordem = false
  let ultimaDataVista = ''

  linhasExistentes.forEach((linhaBruta, idx) => {
    if (ehLinhaEstrutural(linhaBruta)) return
    const linha = normalizarLinha(linhaBruta)
    const id = linha[7].trim()
    const chave = id || `__sem_id_${idx}`

    if (mapaPorId.has(chave)) tinhaDuplicatasOuDesordem = true
    if (linha[0] < ultimaDataVista) tinhaDuplicatasOuDesordem = true
    ultimaDataVista = linha[0]
    mapaPorId.set(chave, linha)
  })

  const agora = new Date().toISOString()
  let qtdNovos = 0
  let qtdAtualizados = 0
  const processosAlterados: string[] = []

  for (const i of itensDoMes) {
    const id = String(i.id)
    const numProcesso = i.numeroprocessocommascara ?? i.numero_processo ?? ''
    const novaLinha = [
      i.data_disponibilizacao ?? '', // A
      numProcesso,                   // B
      i.nomeOrgao ?? '',             // C
      extrairPartes(i),              // D
      i.nomeClasse ?? '',            // E
      i.tipoComunicacao ?? '',       // F
      agora,                         // G
      id,                            // H (interno)
    ]

    const existente = mapaPorId.get(id)
    if (!existente) {
      mapaPorId.set(id, novaLinha)
      qtdNovos++
      processosAlterados.push(numProcesso)
    } else if (!camposPrincipaisIguais(existente, novaLinha)) {
      mapaPorId.set(id, novaLinha)
      qtdAtualizados++
      processosAlterados.push(numProcesso)
    }
  }

  const precisaReconstruir =
    !temTitulo || qtdNovos > 0 || qtdAtualizados > 0 || tinhaDuplicatasOuDesordem

  if (precisaReconstruir) {
    const linhasOrdenadas = Array.from(mapaPorId.values()).sort(
      compararLinhasCronologicamente,
    )

    const entradas: LinhaEntrada[] = [
      { tipo: 'titulo', valores: [TITULO_PLANILHA] },
    ]

    let dataAtual = ''
    for (const linha of linhasOrdenadas) {
      const dataItem = linha[0]
      if (dataItem !== dataAtual) {
        entradas.push({ tipo: 'cabecalho', valores: CABECALHO_COLUNAS })
        dataAtual = dataItem
      }
      entradas.push({ tipo: 'dados', valores: linha })
    }

    await reconstruirAbaFormatada(destId, aba, entradas)
  }

  return { novos: qtdNovos, atualizados: qtdAtualizados, processos: processosAlterados }
}

export async function compararEGravar(itens: Comunicacao[]) {
  const refId     = env('SHEET_REFERENCIA_ID')
  const destId    = env('SHEET_DESTINO_ID')
  const refColIdx = Number(process.env.SHEET_REFERENCIA_COL_IDX ?? '0')

  // ── 1. Abas mensais da referência (ignora abas anuais como "2026") ───────
  const todasAbasRef  = await listarAbas(refId)
  const abasMensais   = todasAbasRef.filter((nome) => !ehAbaAnual(nome))

  console.log(`ℹ️  Abas de referência usadas: ${abasMensais.map((a) => `"${a}"`).join(', ') || '(nenhuma)'}`)

  if (abasMensais.length === 0) {
    console.warn('⚠️  Nenhuma aba mensal encontrada na planilha de referência.')
  }

  // ── 2. Carrega todos os números de processo da referência ────────────────
  const refBrutos  = await lerColunaDeAbas(refId, abasMensais, refColIdx)
  const referencia = new Set(refBrutos.map(normalizar).filter(Boolean))

  if (referencia.size === 0) {
    console.warn('⚠️  Planilha de referência vazia ou SHEET_REFERENCIA_COL_IDX incorreto.')
  }

  // ── 3. Filtra os itens capturados que constam na referência ─────────────
  const identificados = itens.filter((i) => {
    const num = normalizar(i.numeroprocessocommascara ?? i.numero_processo ?? '')
    return num.length > 0 && referencia.has(num)
  })

  // ── 4. Agrupa por aba do mês (pela data de disponibilização) ────────────
  const mesAtual = nomeMesAtual()
  const porMes = new Map<string, Comunicacao[]>()
  for (const item of identificados) {
    const aba = item.data_disponibilizacao
      ? nomeMesPorData(item.data_disponibilizacao)
      : mesAtual
    const lista = porMes.get(aba) ?? []
    lista.push(item)
    porMes.set(aba, lista)
  }

  if (!porMes.has(mesAtual)) {
    porMes.set(mesAtual, [])
  }

  // ── 5. Upsert e ordenação cronológica em cada aba mensal ────────────────
  let qtdNovos = 0
  let qtdAtualizados = 0
  const processosAlterados: string[] = []

  for (const [aba, itensDoMes] of porMes.entries()) {
    const res = await gravarNaAbaMensal(destId, aba, itensDoMes)
    qtdNovos += res.novos
    qtdAtualizados += res.atualizados
    processosAlterados.push(...res.processos)
  }

  return {
    capturados:    itens.length,
    identificados: identificados.length,
    gravadosAgora: qtdNovos + qtdAtualizados,
    novos:         qtdNovos,
    atualizados:   qtdAtualizados,
    abaDestino:    mesAtual,
    processos:     processosAlterados,
  }
}