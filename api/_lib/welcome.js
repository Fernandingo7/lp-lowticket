// Lógica compartilhada do e-mail de boas-vindas (webhook da Ticto → Resend).
// Pastas/arquivos com "_" dentro de /api não viram rotas na Vercel.

import { Redis } from '@upstash/redis'

export const WHATSAPP_URL = 'https://chat.whatsapp.com/LTDihdf0CRVGZZdWPLBezD'

// Tempo de espera após a ÚLTIMA compra do aluno antes de enviar o e-mail,
// para juntar order bumps, upsells e compras em sequência num único envio.
export const DEBOUNCE_SECONDS = Number(process.env.WELCOME_DELAY_SECONDS || 300)

// Os dados do aluno ficam guardados por 30 dias (dedupe e histórico do que já foi enviado).
const TTL_SECONDS = 60 * 60 * 24 * 30

// Produtos que disparam o e-mail. `match` é comparado com o nome do produto
// vindo da Ticto, sem acentos e em minúsculas.
export const PRODUCTS = [
  { id: 'depoimento', name: 'Aula sobre como produzir prova através do depoimento das partes', match: ['depoimento das partes'] },
  { id: 'quesitos', name: 'Aula sobre como formular quesitos que o perito não consegue ignorar', match: ['quesitos'] },
  { id: 'testemunhal', name: 'Aula sobre como produzir prova testemunhal em audiência de AT/DO', match: ['prova testemunhal'] },
  { id: 'hernia', name: 'Playbook do Reclamante nas Ações de Hérnia de Disco', match: ['hernia de disco'] },
  { id: 'burnout', name: 'Playbook do Reclamante nas Ações de Síndrome de Burnout', match: ['burnout'] },
]

export function normalize(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

export function findProduct(productName) {
  const n = normalize(productName)
  if (!n) return null
  return PRODUCTS.find((p) => p.match.some((m) => n.includes(m))) || null
}

let redisClient
export function redis() {
  if (!redisClient) {
    redisClient = new Redis({
      url: process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL,
      token: process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN,
      enableAutoPipelining: false,
    })
  }
  return redisClient
}

export const keys = (email) => {
  const base = `welcome:${normalize(email)}`
  return {
    name: `${base}:name`,
    items: `${base}:items`, // set com os ids dos produtos comprados
    sent: `${base}:sent`, // set com os ids dos produtos já informados por e-mail
    seq: `${base}:seq`, // contador: só o envio agendado mais recente dispara
    events: `${base}:events`, // set com pedido+produto já processados (Ticto reenvia webhooks)
  }
}

export { TTL_SECONDS }

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function firstName(fullName) {
  const first = String(fullName || '').trim().split(/\s+/)[0] || ''
  if (!first) return ''
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase()
}

export function buildEmail({ name, email, productIds, alreadySentIds = [] }) {
  const loginUrl = process.env.MOZART_LOGIN_URL || 'https://dash.ticto.com.br/signin?panel=customer'
  const products = PRODUCTS.filter((p) => productIds.includes(p.id))
  const isFollowUp = alreadySentIds.length > 0
  const hi = firstName(name) ? `Olá, ${firstName(name)}!` : 'Olá!'
  const plural = products.length > 1

  const subject = isFollowUp
    ? plural
      ? 'Seus novos conteúdos já estão liberados'
      : 'Seu novo conteúdo já está liberado'
    : plural
      ? 'Bem-vindo(a)! Seus acessos estão liberados'
      : 'Bem-vindo(a)! Seu acesso está liberado'

  const intro = isFollowUp
    ? plural
      ? 'Obrigado por mais essa compra. Os conteúdos abaixo já estão na sua área de aluno:'
      : 'Obrigado por mais essa compra. O conteúdo abaixo já está na sua área de aluno:'
    : plural
      ? 'Que bom ter você aqui. Sua inscrição foi confirmada e estes são os conteúdos que você adquiriu:'
      : 'Que bom ter você aqui. Sua inscrição foi confirmada no conteúdo abaixo:'

  const listHtml = products
    .map((p) => `<li style="margin:0 0 8px;">${escapeHtml(p.name)}</li>`)
    .join('')
  const listText = products.map((p) => `- ${p.name}`).join('\n')

  const html = `<!DOCTYPE html>
<html lang="pt-BR">
<body style="margin:0;padding:0;background:#f4f1ee;font-family:Arial,Helvetica,sans-serif;color:#222;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1ee;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:8px;overflow:hidden;">
        <tr><td style="background:#920000;padding:20px 28px;color:#ffffff;font-size:18px;font-weight:bold;">
          ${escapeHtml(subject)}
        </td></tr>
        <tr><td style="padding:28px;font-size:15px;line-height:1.6;">
          <p style="margin:0 0 16px;">${escapeHtml(hi)}</p>
          <p style="margin:0 0 12px;">${escapeHtml(intro)}</p>
          <ul style="margin:0 0 24px;padding-left:20px;">${listHtml}</ul>

          <h2 style="margin:0 0 8px;font-size:16px;color:#920000;">Seus dados de acesso</h2>
          <p style="margin:0 0 8px;">As aulas e materiais ficam na área de membros da Ticto (Mozart).</p>
          <p style="margin:0 0 4px;"><strong>Link:</strong> <a href="${escapeHtml(loginUrl)}" style="color:#920000;">${escapeHtml(loginUrl)}</a></p>
          <p style="margin:0 0 12px;"><strong>Login:</strong> ${escapeHtml(email)}</p>
          <p style="margin:0 0 16px;font-size:14px;color:#555;">No primeiro acesso, ou se não lembrar a senha, clique em "Esqueci minha senha" na tela de login e siga as instruções enviadas para este mesmo e-mail.</p>
          <p style="margin:0 0 28px;">
            <a href="${escapeHtml(loginUrl)}" style="display:inline-block;background:#920000;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:6px;font-weight:bold;">Acessar a área de membros</a>
          </p>

          ${
            isFollowUp
              ? ''
              : `<h2 style="margin:0 0 8px;font-size:16px;color:#920000;">Grupo de alunos no WhatsApp</h2>
          <p style="margin:0 0 12px;">Entre no grupo exclusivo de alunos. É por lá que eu compartilho materiais, avisos e conteúdos extras sobre Acidente de Trabalho e Doença Ocupacional.</p>
          <p style="margin:0 0 28px;">
            <a href="${WHATSAPP_URL}" style="display:inline-block;background:#1f9e4a;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:6px;font-weight:bold;">Entrar no grupo do WhatsApp</a>
          </p>`
          }

          <p style="margin:0 0 4px;">Bons estudos,</p>
          <p style="margin:0;"><strong>Felipe Scherer</strong></p>
        </td></tr>
      </table>
      <p style="font-size:12px;color:#888;margin:16px 0 0;">Se tiver qualquer dificuldade para acessar, é só responder este e-mail.</p>
    </td></tr>
  </table>
</body>
</html>`

  const text = `${hi}

${intro}
${listText}

SEUS DADOS DE ACESSO
As aulas e materiais ficam na área de membros da Ticto (Mozart).
Link: ${loginUrl}
Login: ${email}
No primeiro acesso, ou se não lembrar a senha, clique em "Esqueci minha senha" na tela de login.
${
  isFollowUp
    ? ''
    : `
GRUPO DE ALUNOS NO WHATSAPP
${WHATSAPP_URL}
`
}
Bons estudos,
Felipe Scherer

Se tiver qualquer dificuldade para acessar, é só responder este e-mail.`

  return { subject, html, text }
}
