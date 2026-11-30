import { coletarPeriodo } from './api-djen'
import { compararEGravar } from './comparar'
import { dataHojeBrasilia, lerControle, salvarControle } from './sheets'

function adicionarDias(dataIso: string, dias: number): string {
  const [ano, mes, dia] = dataIso.split('-').map(Number)
  const dt = new Date(Date.UTC(ano, mes - 1, dia + dias))
  return dt.toISOString().slice(0, 10)
}

function ehDiaUtil(dataIso: string): boolean {
  const [ano, mes, dia] = dataIso.split('-').map(Number)
  const diaSemana = new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay()
  return diaSemana !== 0 && diaSemana !== 6
}

function subtrairDiasUteis(dataIso: string, diasUteis: number): string {
  let atual = dataIso
  let restantes = diasUteis
  while (restantes > 0) {
    atual = adicionarDias(atual, -1)
    if (ehDiaUtil(atual)) restantes--
  }
  return atual
}

function listarDias(inicio: string, fim: string): string[] {
  const dias: string[] = []
  let atual = inicio
  while (atual <= fim) {
    dias.push(atual)
    atual = adicionarDias(atual, 1)
  }
  return dias
}

function parseContagem(raw: string | undefined): Record<string, number> {
  if (!raw) return {}
  try {
    const obj = JSON.parse(raw) as unknown
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      return obj as Record<string, number>
    }
  } catch {
    // Ignora JSON inválido e recomeça contagem limpa
  }
  return {}
}

export async function executarColetaAutomatica() {
  const destId = process.env.SHEET_DESTINO_ID
  if (!destId) throw new Error('Variável de ambiente "SHEET_DESTINO_ID" não definida')

  const lookbackDias = Math.max(0, Number(process.env.COLETA_LOOKBACK_DIAS ?? '2'))
  const maxDias = Math.max(1, Number(process.env.COLETA_MAX_DIAS ?? '5'))

  const hoje = dataHojeBrasilia()
  const ontem = adicionarDias(hoje, -1)
  const controle = await lerControle(destId)

  const ultimoConsolidado = /^\d{4}-\d{2}-\d{2}$/.test(controle.ultimo_dia_consolidado ?? '')
    ? controle.ultimo_dia_consolidado
    : ''
  const contagemAnterior = parseContagem(controle.contagem_por_dia)

  const janelaSeguranca = subtrairDiasUteis(hoje, lookbackDias)
  const inicio =
    ultimoConsolidado && ultimoConsolidado < janelaSeguranca
      ? ultimoConsolidado
      : janelaSeguranca

  const tetoFim = adicionarDias(inicio, maxDias - 1)
  const fim = tetoFim < hoje ? tetoFim : hoje

  try {
    const itens = await coletarPeriodo(inicio, fim)

    // Conta quantas comunicações vieram da API por dia (antes do filtro da referência)
    const contagemAtual: Record<string, number> = {}
    for (const item of itens) {
      const dia = (item.data_disponibilizacao ?? '').slice(0, 10)
      if (/^\d{4}-\d{2}-\d{2}$/.test(dia)) {
        contagemAtual[dia] = (contagemAtual[dia] ?? 0) + 1
      }
    }

    const diasBuscados = listarDias(inicio, fim)
    const diasInstaveis: string[] = []
    for (const dia of diasBuscados) {
      const anterior = contagemAnterior[dia] ?? 0
      const atual = contagemAtual[dia] ?? 0
      if (atual < anterior) {
        diasInstaveis.push(dia)
      }
    }

    const resultado = await compararEGravar(itens)

    // Mantém histórico de contagem dos últimos 14 dias usando o maior valor visto
    const limiteHistorico = adicionarDias(hoje, -14)
    const contagemAtualizada: Record<string, number> = {}
    for (const [dia, qtd] of Object.entries(contagemAnterior)) {
      if (dia >= limiteHistorico) contagemAtualizada[dia] = qtd
    }
    for (const dia of diasBuscados) {
      contagemAtualizada[dia] = Math.max(
        contagemAtualizada[dia] ?? 0,
        contagemAtual[dia] ?? 0,
      )
    }

    let novoConsolidado = fim < ontem ? fim : ontem
    if (diasInstaveis.length > 0) {
      const diaAntesDaInstabilidade = adicionarDias(diasInstaveis[0], -1)
      if (diaAntesDaInstabilidade < novoConsolidado) {
        novoConsolidado = diaAntesDaInstabilidade
      }
    }

    const status =
      diasInstaveis.length > 0
        ? `INSTABILIDADE (${diasInstaveis.join(', ')})`
        : 'OK'

    await salvarControle(destId, {
      ultimo_dia_consolidado: novoConsolidado,
      ultima_execucao_ok: new Date().toISOString(),
      ultimo_periodo_buscado: `${inicio} até ${fim}`,
      ultimo_status: status,
      contagem_por_dia: JSON.stringify(contagemAtualizada),
    })

    return {
      modo: 'automatico' as const,
      periodo: { inicio, fim },
      diasInstaveis,
      ultimoDiaConsolidado: novoConsolidado,
      ...resultado,
    }
  } catch (erro) {
    const msg = erro instanceof Error ? erro.message : 'Erro desconhecido'
    try {
      await salvarControle(destId, {
        ...controle,
        ultimo_periodo_buscado: `${inicio} até ${fim}`,
        ultimo_status: `ERRO: ${msg.slice(0, 120)}`,
      })
    } catch {
      // Não mascara o erro original caso a gravação do status falhe
    }
    throw erro
  }
}
