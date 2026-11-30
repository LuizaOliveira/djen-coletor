// Carrega variáveis do .env antes de tudo (tsx não carrega automaticamente)
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

function carregarDotEnv() {
  try {
    // process.cwd() = raiz do projeto quando chamado via "npx tsx local/rodar.ts"
    const conteudo = readFileSync(resolve(process.cwd(), '.env'), 'utf8')
    for (const linha of conteudo.split(/\r?\n/)) {
      const match = linha.match(/^([^#=]+)=(.*)$/)
      if (match) {
        const chave = match[1].trim()
        const valor = match[2].trim()
        if (!process.env[chave]) process.env[chave] = valor
      }
    }
  } catch {
    // .env opcional no ambiente de CI/produção
  }
}

carregarDotEnv()

import { coletarPeriodo } from '../src/api-djen'
import { executarColetaAutomatica } from '../src/automatico'
import { compararEGravar } from '../src/comparar'

async function main() {
  const [inicio, fim] = process.argv.slice(2)

  if (!inicio && !fim) {
    console.log('\n🤖 Executando coleta automática (lendo aba _controle)…')
    const resultado = await executarColetaAutomatica()
    console.log('\n── Resultado (Automático) ─────────────────────')
    console.log(`  Período buscado    : ${resultado.periodo.inicio} até ${resultado.periodo.fim}`)
    console.log(`  Último consolidado : ${resultado.ultimoDiaConsolidado}`)
    if (resultado.diasInstaveis.length > 0) {
      console.log(`  ⚠️ Instabilidade    : ${resultado.diasInstaveis.join(', ')}`)
    }
    console.log(`  Capturados na API  : ${resultado.capturados}`)
    console.log(`  Na planilha ref.   : ${resultado.identificados}`)
    console.log(`  Gravados agora     : ${resultado.gravadosAgora} (${resultado.novos} novos, ${resultado.atualizados} atualizados)`)
    if (resultado.processos.length > 0) {
      console.log('  Processos gravados :')
      for (const p of resultado.processos) console.log(`    • ${p}`)
    }
    console.log('───────────────────────────────────────────────')
    return
  }

  if (!inicio || !fim) {
    console.error('Uso: npx tsx local/rodar.ts [AAAA-MM-DD AAAA-MM-DD]')
    process.exit(1)
  }

  console.log(`\n📡 Coletando publicações de ${inicio} até ${fim}…`)
  const itens = await coletarPeriodo(inicio, fim)
  console.log(`✅ ${itens.length} comunicação(ões) capturada(s) (deduplicadas por id).`)

  console.log('\n🔎 Comparando com a planilha de referência e gravando resultados…')
  const resultado = await compararEGravar(itens)

  console.log('\n── Resultado ──────────────────────────────────')
  console.log(`  Capturados na API  : ${resultado.capturados}`)
  console.log(`  Na planilha ref.   : ${resultado.identificados}`)
  console.log(`  Gravados agora     : ${resultado.gravadosAgora} (${resultado.novos} novos, ${resultado.atualizados} atualizados)`)
  if (resultado.processos.length > 0) {
    console.log('  Processos gravados :')
    for (const p of resultado.processos) console.log(`    • ${p}`)
  }
  console.log('───────────────────────────────────────────────')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})