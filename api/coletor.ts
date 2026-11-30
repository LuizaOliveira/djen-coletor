import type { VercelRequest, VercelResponse } from '@vercel/node'
import { coletarPeriodo } from '../src/api-djen'
import { executarColetaAutomatica } from '../src/automatico'
import { compararEGravar } from '../src/comparar'

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const token = process.env.COLETA_TOKEN
  if (!token || req.headers.authorization !== `Bearer ${token}`) {
    return res.status(401).json({ erro: 'Não autorizado' })
  }

  const inicio = req.query.inicio ? String(req.query.inicio) : ''
  const fim = req.query.fim ? String(req.query.fim) : ''
  const formato = /^\d{4}-\d{2}-\d{2}$/

  try {
    if (!inicio && !fim) {
      const resultado = await executarColetaAutomatica()
      return res.status(200).json(resultado)
    }

    if (!formato.test(inicio) || !formato.test(fim)) {
      return res.status(400).json({ erro: 'Use ?inicio=AAAA-MM-DD&fim=AAAA-MM-DD (ou omita ambos para modo automático)' })
    }

    const itens = await coletarPeriodo(inicio, fim)
    const resultado = await compararEGravar(itens)
    return res.status(200).json({ modo: 'manual', periodo: { inicio, fim }, ...resultado })
  } catch (e) {
    return res.status(502).json({ erro: e instanceof Error ? e.message : 'Erro desconhecido' })
  }
}