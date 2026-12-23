// POST /api/ticto-send-welcome
// Chamado pelo QStash DEBOUNCE_SECONDS depois de cada compra.
// Só envia se não houve outra compra do mesmo aluno depois desta (seq igual ao atual),
// e manda num único e-mail todos os produtos que ainda não foram informados.

import { Receiver } from '@upstash/qstash'
import { TTL_SECONDS, buildEmail, keys, redis } from './_lib/welcome.js'

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

export async function POST(request) {
  const raw = await request.text()

  const receiver = new Receiver({
    currentSigningKey: process.env.QSTASH_CURRENT_SIGNING_KEY,
    nextSigningKey: process.env.QSTASH_NEXT_SIGNING_KEY,
  })
  const valid = await receiver
    .verify({ signature: request.headers.get('upstash-signature') || '', body: raw })
    .catch(() => false)
  if (!valid) return json(401, { error: 'assinatura inválida' })

  const { email, seq } = JSON.parse(raw)
  const db = redis()
  const k = keys(email)

  // Chegou outra compra depois desta: o agendamento mais recente fará o envio.
  const currentSeq = Number(await db.get(k.seq))
  if (currentSeq !== Number(seq)) return json(200, { skipped: 'há um envio mais recente agendado' })

  const [items, sent, name] = await Promise.all([db.smembers(k.items), db.smembers(k.sent), db.get(k.name)])
  const pending = items.filter((id) => !sent.includes(id))
  if (pending.length === 0) return json(200, { skipped: 'nada novo para enviar' })

  const { subject, html, text } = buildEmail({ name, email, productIds: pending, alreadySentIds: sent })

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
      // Evita e-mail duplicado se o QStash repetir a chamada.
      'Idempotency-Key': `welcome-${email}-${seq}`,
    },
    body: JSON.stringify({
      from: process.env.WELCOME_FROM || 'Felipe Scherer <contato@alunos.felipeschereradv.com.br>',
      to: [email],
      reply_to: process.env.WELCOME_REPLY_TO || 'contato@alunos.felipeschereradv.com.br',
      subject,
      html,
      text,
    }),
  })

  if (!res.ok) {
    const detail = await res.text()
    console.error('Resend falhou', res.status, detail)
    // 5xx faz o QStash tentar de novo.
    return json(502, { error: 'falha no envio', status: res.status })
  }

  await db.sadd(k.sent, ...pending)
  await db.expire(k.sent, TTL_SECONDS)
  const { id } = await res.json()
  return json(200, { sent: pending, resendId: id })
}
