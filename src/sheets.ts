import { google, sheets_v4 } from 'googleapis'

let sheetsApi: sheets_v4.Sheets | null = null

function cliente(): sheets_v4.Sheets {
  if (sheetsApi) return sheetsApi

  const b64 = process.env.GOOGLE_CREDENTIALS_B64
  if (!b64) throw new Error('GOOGLE_CREDENTIALS_B64 não definida')

  const { client_email, private_key } = JSON.parse(
    Buffer.from(b64, 'base64').toString('utf8'),
  ) as { client_email: string; private_key: string }

  const auth = new google.auth.JWT({
    email: client_email,
    key: private_key,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  })

  sheetsApi = google.sheets({ version: 'v4', auth })
  return sheetsApi
}

// ── Nomes dos meses em português (lowercase) ────────────────────────────────
const MESES_PT = [
  'JANEIRO', 'FEVEREIRO', 'MARÇO', 'ABRIL', 'MAIO', 'JUNHO',
  'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO',
]

/** Retorna a data atual no fuso de Brasília no formato AAAA-MM-DD. */
export function dataHojeBrasilia(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())
}

/** Retorna o nome do mês em português para uma data AAAA-MM-DD. */
export function nomeMesPorData(dataIso: string): string {
  const match = dataIso.match(/^\d{4}-(\d{2})-\d{2}/)
  if (!match) return nomeMesAtual()
  const mesIdx = Number(match[1]) - 1
  return MESES_PT[mesIdx] ?? nomeMesAtual()
}

/** Retorna o nome do mês atual em português (horário de Brasília). Ex: "novembro" */
export function nomeMesAtual(): string {
  const hoje = dataHojeBrasilia()
  const mesIdx = Number(hoje.slice(5, 7)) - 1
  return MESES_PT[mesIdx] ?? MESES_PT[new Date().getMonth()]
}

// ── Operações sobre abas ─────────────────────────────────────────────────────

/** Retorna os nomes de todas as abas de uma planilha. */
export async function listarAbas(spreadsheetId: string): Promise<string[]> {
  const r = await cliente().spreadsheets.get({ spreadsheetId, fields: 'sheets.properties.title' })
  return (r.data.sheets ?? []).map((s) => s.properties?.title ?? '').filter(Boolean)
}

/** Retorna mapa título -> sheetId de todas as abas da planilha. */
async function mapearAbas(spreadsheetId: string): Promise<Map<string, number>> {
  const r = await cliente().spreadsheets.get({
    spreadsheetId,
    fields: 'sheets.properties(sheetId,title)',
  })
  const mapa = new Map<string, number>()
  for (const s of r.data.sheets ?? []) {
    const title = s.properties?.title
    const sheetId = s.properties?.sheetId
    if (title && sheetId !== undefined && sheetId !== null) {
      mapa.set(title, sheetId)
    }
  }
  return mapa
}

/** Cria uma nova aba na planilha. */
export async function criarAba(spreadsheetId: string, titulo: string): Promise<void> {
  await cliente().spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: { requests: [{ addSheet: { properties: { title: titulo } } }] },
  })
  console.log(`✅ Aba "${titulo}" criada.`)
}

/**
 * Garante que a aba existe, criando-a se necessário.
 * Se existir uma aba modelo (padrão: "_modelo"), duplica-a para preservar o layout inicial.
 */
export async function garantirAba(
  spreadsheetId: string,
  titulo: string,
  abaModelo = '_modelo',
): Promise<void> {
  const abas = await mapearAbas(spreadsheetId)
  if (abas.has(titulo)) return

  const modeloId = abas.get(abaModelo)
  if (modeloId !== undefined) {
    const dup = await cliente().spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [
          {
            duplicateSheet: {
              sourceSheetId: modeloId,
              newSheetName: titulo,
            },
          },
        ],
      },
    })
    const novoId = dup.data.replies?.[0]?.duplicateSheet?.properties?.sheetId
    if (novoId !== undefined && novoId !== null) {
      await cliente().spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: {
          requests: [
            {
              updateSheetProperties: {
                properties: { sheetId: novoId, hidden: false },
                fields: 'hidden',
              },
            },
          ],
        },
      })
    }
    console.log(`✅ Aba "${titulo}" criada a partir do modelo "${abaModelo}".`)
    return
  }

  await criarAba(spreadsheetId, titulo)
}

// ── Leitura de dados ─────────────────────────────────────────────────────────

/**
 * Lê todas as linhas de um range (cada linha como array de strings).
 */
export async function lerLinhas(
  spreadsheetId: string,
  range: string,
): Promise<string[][]> {
  const r = await cliente().spreadsheets.values.get({ spreadsheetId, range })
  return (r.data.values ?? []).map((linha) => linha.map((c) => String(c ?? '').trim()))
}

/**
 * Lê todas as células de um range e retorna a coluna de índice `colunaIdx`
 * (0-based, relativo ao range). Padrão: 0.
 */
export async function lerColuna(
  spreadsheetId: string,
  range: string,
  colunaIdx = 0,
): Promise<string[]> {
  const linhas = await lerLinhas(spreadsheetId, range)
  return linhas.map((linha) => linha[colunaIdx] ?? '').filter(Boolean)
}

/**
 * Lê a coluna `colunaIdx` de múltiplas abas e retorna todos os valores
 * concatenados (útil para varrer todas as abas mensais de uma vez).
 */
export async function lerColunaDeAbas(
  spreadsheetId: string,
  abas: string[],
  colunaIdx: number,
): Promise<string[]> {
  const todos: string[] = []
  for (const aba of abas) {
    const valores = await lerColuna(spreadsheetId, `'${aba}'!A:Z`, colunaIdx)
    todos.push(...valores)
  }
  return todos
}

// ── Escrita de dados ─────────────────────────────────────────────────────────

export type TipoLinha = 'titulo' | 'cabecalho' | 'dados'

export interface LinhaEntrada {
  tipo: TipoLinha
  valores: string[]
}

const QTD_COLUNAS_VISIVEIS = 7 // A até G (H é ID interno)

function bordasFinas(cor: sheets_v4.Schema$Color): sheets_v4.Schema$Borders {
  const borda: sheets_v4.Schema$Border = { style: 'SOLID', width: 1, color: cor }
  return { top: borda, bottom: borda, left: borda, right: borda }
}

function estiloPorTipo(tipo: TipoLinha): {
  cell: sheets_v4.Schema$CellData
  alturaPx: number
} {
  if (tipo === 'titulo') {
    return {
      alturaPx: 32,
      cell: {
        userEnteredFormat: {
          backgroundColor: { red: 0.106, green: 0.212, blue: 0.365 }, // #1B365D
          horizontalAlignment: 'CENTER',
          verticalAlignment: 'MIDDLE',
          textFormat: {
            bold: true,
            fontSize: 12,
            foregroundColor: { red: 1, green: 1, blue: 1 },
          },
          borders: bordasFinas({ red: 0.106, green: 0.212, blue: 0.365 }),
        },
      },
    }
  }

  if (tipo === 'cabecalho') {
    return {
      alturaPx: 24,
      cell: {
        userEnteredFormat: {
          backgroundColor: { red: 0.851, green: 0.882, blue: 0.949 }, // #D9E1F2
          horizontalAlignment: 'LEFT',
          verticalAlignment: 'MIDDLE',
          textFormat: {
            bold: true,
            fontSize: 10,
            foregroundColor: { red: 0.106, green: 0.212, blue: 0.365 },
          },
          borders: bordasFinas({ red: 0.65, green: 0.72, blue: 0.85 }),
        },
      },
    }
  }

  return {
    alturaPx: 21,
    cell: {
      userEnteredFormat: {
        backgroundColor: { red: 1, green: 1, blue: 1 },
        horizontalAlignment: 'LEFT',
        verticalAlignment: 'MIDDLE',
        textFormat: {
          bold: false,
          fontSize: 10,
          foregroundColor: { red: 0, green: 0, blue: 0 },
        },
        borders: bordasFinas({ red: 0.85, green: 0.85, blue: 0.85 }),
      },
    },
  }
}

export async function anexarLinhas(
  spreadsheetId: string,
  aba: string,
  linhas: string[][],
): Promise<void> {
  if (linhas.length === 0) return
  await cliente().spreadsheets.values.append({
    spreadsheetId,
    range: `'${aba}'!A:A`,
    valueInputOption: 'RAW',
    insertDataOption: 'INSERT_ROWS',
    requestBody: { values: linhas },
  })
}

function construirRequestsFormatacao(
  sheetId: number,
  startRow: number,
  entradas: LinhaEntrada[],
): sheets_v4.Schema$Request[] {
  const requests: sheets_v4.Schema$Request[] = []

  // Agrupa linhas consecutivas do mesmo tipo para minimizar requests no batchUpdate
  let i = 0
  let temTitulo = false
  while (i < entradas.length) {
    const tipo = entradas[i].tipo
    let j = i + 1
    while (j < entradas.length && entradas[j].tipo === tipo) j++

    const rangeStart = startRow + i
    const rangeEnd = startRow + j
    const { cell, alturaPx } = estiloPorTipo(tipo)

    if (tipo === 'titulo') {
      temTitulo = true
      requests.push({
        mergeCells: {
          range: {
            sheetId,
            startRowIndex: rangeStart,
            endRowIndex: rangeEnd,
            startColumnIndex: 0,
            endColumnIndex: QTD_COLUNAS_VISIVEIS,
          },
          mergeType: 'MERGE_ALL',
        },
      })
      requests.push({
        updateSheetProperties: {
          properties: { sheetId, gridProperties: { frozenRowCount: 1 } },
          fields: 'gridProperties.frozenRowCount',
        },
      })
    }

    requests.push({
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: rangeStart,
          endRowIndex: rangeEnd,
          startColumnIndex: 0,
          endColumnIndex: QTD_COLUNAS_VISIVEIS,
        },
        cell,
        fields:
          'userEnteredFormat(backgroundColor,horizontalAlignment,verticalAlignment,textFormat,borders)',
      },
    })

    requests.push({
      updateDimensionProperties: {
        range: {
          sheetId,
          dimension: 'ROWS',
          startIndex: rangeStart,
          endIndex: rangeEnd,
        },
        properties: { pixelSize: alturaPx },
        fields: 'pixelSize',
      },
    })

    i = j
  }

  if (temTitulo) {
    requests.push({
      autoResizeDimensions: {
        dimensions: {
          sheetId,
          dimension: 'COLUMNS',
          startIndex: 0,
          endIndex: QTD_COLUNAS_VISIVEIS,
        },
      },
    })
  }

  return requests
}

/**
 * Anexa linhas à aba e aplica formatação visual diferenciada para
 * título, cabeçalhos diários e linhas de dados via `batchUpdate`.
 */
export async function anexarLinhasFormatadas(
  spreadsheetId: string,
  aba: string,
  entradas: LinhaEntrada[],
): Promise<void> {
  if (entradas.length === 0) return

  const api = cliente()
  const appendRes = await api.spreadsheets.values.append({
    spreadsheetId,
    range: `'${aba}'!A:A`,
    valueInputOption: 'RAW',
    insertDataOption: 'INSERT_ROWS',
    requestBody: { values: entradas.map((e) => e.valores) },
  })

  const updatedRange = appendRes.data.updates?.updatedRange ?? ''
  const match = updatedRange.match(/![A-Z]+(\d+)/)
  if (!match) return

  const startRow = Number(match[1]) - 1
  const abas = await mapearAbas(spreadsheetId)
  const sheetId = abas.get(aba)
  if (sheetId === undefined) return

  const requests = construirRequestsFormatacao(sheetId, startRow, entradas)
  await api.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: { requests },
  })
}

/**
 * Limpa a aba e reescreve todas as linhas a partir de A1 com formatação completa.
 * Garante ordenação cronológica e ausência de duplicatas ou células mescladas residuais.
 */
export async function reconstruirAbaFormatada(
  spreadsheetId: string,
  aba: string,
  entradas: LinhaEntrada[],
): Promise<void> {
  if (entradas.length === 0) return

  const api = cliente()
  const abas = await mapearAbas(spreadsheetId)
  const sheetId = abas.get(aba)
  if (sheetId === undefined) return

  await api.spreadsheets.values.clear({
    spreadsheetId,
    range: `'${aba}'!A:H`,
  })

  await api.spreadsheets.values.update({
    spreadsheetId,
    range: `'${aba}'!A1`,
    valueInputOption: 'RAW',
    requestBody: { values: entradas.map((e) => e.valores) },
  })

  const requests: sheets_v4.Schema$Request[] = [
    {
      unmergeCells: {
        range: {
          sheetId,
          startRowIndex: 0,
          startColumnIndex: 0,
          endColumnIndex: QTD_COLUNAS_VISIVEIS + 1,
        },
      },
    },
    {
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: entradas.length,
          startColumnIndex: 0,
          endColumnIndex: QTD_COLUNAS_VISIVEIS,
        },
        cell: {},
        fields: 'userEnteredFormat',
      },
    },
    ...construirRequestsFormatacao(sheetId, 0, entradas),
  ]

  await api.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: { requests },
  })
}

// ── Aba técnica de controle (_controle) ──────────────────────────────────────

const ABA_CONTROLE = '_controle'

async function garantirAbaControle(spreadsheetId: string): Promise<void> {
  const abas = await mapearAbas(spreadsheetId)
  if (abas.has(ABA_CONTROLE)) return

  await cliente().spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [
        {
          addSheet: {
            properties: { title: ABA_CONTROLE, hidden: true },
          },
        },
      ],
    },
  })
}

export async function lerControle(
  spreadsheetId: string,
): Promise<Record<string, string>> {
  await garantirAbaControle(spreadsheetId)
  const linhas = await lerLinhas(spreadsheetId, `'${ABA_CONTROLE}'!A:B`)
  const mapa: Record<string, string> = {}
  for (const [chave, valor] of linhas) {
    if (chave && chave !== 'CHAVE') {
      mapa[chave] = valor ?? ''
    }
  }
  return mapa
}

export async function salvarControle(
  spreadsheetId: string,
  dados: Record<string, string>,
): Promise<void> {
  await garantirAbaControle(spreadsheetId)
  const agora = new Date().toISOString()
  const valores = [
    ['CHAVE', 'VALOR', 'ATUALIZADO_EM'],
    ...Object.entries(dados).map(([chave, valor]) => [chave, valor, agora]),
  ]

  const api = cliente()
  await api.spreadsheets.values.clear({
    spreadsheetId,
    range: `'${ABA_CONTROLE}'!A:C`,
  })
  await api.spreadsheets.values.update({
    spreadsheetId,
    range: `'${ABA_CONTROLE}'!A1`,
    valueInputOption: 'RAW',
    requestBody: { values: valores },
  })
}