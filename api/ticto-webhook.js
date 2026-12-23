// POST /api/ticto-webhook
// Recebe o webhook de vendas da Ticto (versão 2.0, formato JSON).
// Guarda a compra do aluno e agenda o envio do e-mail de boas-vindas para
// DEBOUNCE_SECONDS depois. Se o mesmo aluno comprar outro produto nesse
// intervalo, o agendamento anterior é ignorado e tudo sai em um único e-mail.

import { Client } from '@upstash/qstash'
import { DEBOUNCE_SECONDS, TTL_SECONDS, findProduct, keys, normalize, redis } from './_lib/welcome.js'

const APPROVED = new Set(['authorized', 'paid']) // v2 = authorized, v1 = paid

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

async function readBody(request) {
  const raw = await request.text()
  try {
    return JSON.parse(raw)
  } catch {
    // A Ticto também pode enviar como "URL codificado".
    const params = new URLSearchParams(raw)
    const out = {}
    for (const [k, v] of params) out[k] = v
    return out
  }
}

// Extrai aluno e produtos tanto do formato v2 quanto do v1.
function parsePayload(p) {
  const customer = p.customer || {}
  const email = customer.email || p.email_customer || ''
  const name = customer.name || p.name_customer || ''
  const orderId = p.order?.hash || p.order?.id || p.id_order || p.transaction?.hash || ''

  const items = []
  const main = p.item || {}
  items.push({ productId: main.product_id ?? p.id_prod, productName: main.product_name || p.name_prod })
  for (const b of Array.isArray(p.bumps) ? p.bumps : []) {
    items.push({ productId: b.product_id, productName: b.product_name })
  }
  return { email, name, orderId: String(orderId), items }
}

export async function POST(request) {
  const expectedToken = process.env.TICTO_WEBHOOK_TOKEN
  if (!expectedToken) return json(500, { error: 'TICTO_WEBHOOK_TOKEN não configurado' })

  const payload = await readBody(request)
  if (payload.token !== expectedToken) return json(401, { error: 'token inválido' })

  if (!APPROVED.has(payload.status)) {
    return json(200, { ignored: `status ${payload.status}` })
  }

  const { email, name, orderId, items } = parsePayload(payload)
  if (!email) return json(200, { ignored: 'sem e-mail do cliente' })

  const products = items.map((i) => findProduct(i.productName)).filter(Boolean)
  if (products.length === 0) {
    return json(200, { ignored: 'produto fora da lista', products: items.map((i) => i.productName) })
  }

  const db = redis()
  const k = keys(email)

  // A Ticto pode reenviar o mesmo webhook: só conta cada pedido+produto uma vez.
  let isNew = false
  for (const product of products) {
    const added = await db.sadd(k.events, `${orderId}:${product.id}`)
    if (added) isNew = true
  }
  if (!isNew) return json(200, { ignored: 'webhook repetido' })

  await db.sadd(k.items, ...products.map((p) => p.id))
  if (name) await db.set(k.name, name, { ex: TTL_SECONDS })
  const seq = await db.incr(k.seq)
  await Promise.all([k.items, k.events, k.seq].map((key) => db.expire(key, TTL_SECONDS)))

  const origin = process.env.PUBLIC_BASE_URL || new URL(request.url).origin
  const qstash = new Client({ token: process.env.QSTASH_TOKEN, baseUrl: process.env.QSTASH_URL })
  await qstash.publishJSON({
    url: `${origin}/api/ticto-send-welcome`,
    body: { email: normalize(email), seq },
    delay: DEBOUNCE_SECONDS,
    retries: 3,
  })

  return json(200, { queued: products.map((p) => p.id), sendInSeconds: DEBOUNCE_SECONDS })
}
