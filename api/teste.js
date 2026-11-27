module.exports = async (req, res) => {
  const alvo = 'https://comunicaapi.pje.jus.br/api/v1/comunicacao?siglaTribunal=TJMA&dataDisponibilizacaoInicio=2026-11-25&dataDisponibilizacaoFim=2026-11-26&itensPorPagina=5'
  try {
    const r = await fetch(alvo, { headers: { Accept: 'application/json' } })
    const corpo = await r.text()
    res.status(200).json({ status: r.status, server: r.headers.get('server'), corpo: corpo.slice(0, 400) })
  } catch (e) {
    res.status(200).json({ erro: e.message })
  }
}