// Lógica compartilhada do e-mail de boas-vindas (webhook da Ticto → Resend).
// Pastas/arquivos com "_" dentro de /api não viram rotas na Vercel.

import { Redis } from '@upstash/redis'

export const WHATSAPP_URL = 'https://chat.whatsapp.com/LTDihdf0CRVGZZdWPLBezD'

// Tempo de espera após a ÚLTIMA compra do aluno antes de enviar o e-mail,
// para juntar order bumps, upsells e compras em sequência num único envio.
export const DEBOUNCE_SECONDS = Number(process.env.WELCOME_DELAY_SECONDS || 45)

// Os dados do aluno ficam guardados por 30 dias (dedupe e histórico do que já foi enviado).
const TTL_SECONDS = 60 * 60 * 24 * 30

// Produtos que disparam o e-mail. `match` é comparado com o nome do produto
// vindo da Ticto, sem acentos e em minúsculas.
export const PRODUCTS = [
  { id: 'depoimento', kind: 'Aula', name: 'Aula sobre como produzir prova através do depoimento das partes', match: ['depoimento das partes'] },
  { id: 'quesitos', kind: 'Aula', name: 'Aula sobre como formular quesitos que o perito não consegue ignorar', match: ['quesitos'] },
  { id: 'testemunhal', kind: 'Aula', name: 'Aula sobre como produzir prova testemunhal em audiência de AT/DO', match: ['prova testemunhal'] },
  { id: 'hernia', kind: 'Playbook', name: 'Playbook do Reclamante nas Ações de Hérnia de Disco', match: ['hernia de disco'] },
  { id: 'burnout', kind: 'Playbook', name: 'Playbook do Reclamante nas Ações de Síndrome de Burnout', match: ['burnout'] },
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

// Dados obrigatórios do remetente (rodapé do e-mail).
export const COMPANY = {
  name: 'Felipe Scherer Adv Treinamentos LTDA',
  address: 'Av. Praia de Belas, 1212, Sala 1220, Praia de Belas, Porto Alegre/RS, CEP 90110-000',
  email: 'contato@alunos.felipeschereradv.com.br',
}

// Paleta e tipografia da landing page (lp.felipeschereradv.com.br).
const C = {
  bg: '#1a0c05',
  card: '#2d1408',
  cardInner: '#3d1d0e',
  line: '#5a2f19',
  copper: '#c9895e',
  text: '#f3ebe5',
  muted: '#cbb6a6',
  green: '#1f9e4a',
}
const SERIF = "'Libre Baskerville', Georgia, 'Times New Roman', serif"
const SANS = "Raleway, 'Helvetica Neue', Arial, sans-serif"

function listJoin(items) {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}`
}

export function buildEmail({ name, email, productIds, alreadySentIds = [] }) {
  const loginUrl = process.env.MOZART_LOGIN_URL || 'https://mozart-new.ticto.com.br'
  const products = PRODUCTS.filter((p) => productIds.includes(p.id))
  const isFollowUp = alreadySentIds.length > 0
  const first = firstName(name)
  const plural = products.length > 1
  const kinds = [...new Set(products.map((p) => p.kind))]
  const kindLabel = listJoin(
    kinds.map((k) => {
      const n = products.filter((p) => p.kind === k).length
      return k === 'Aula' ? (n > 1 ? 'as aulas' : 'a aula') : n > 1 ? 'os playbooks' : 'o playbook'
    }),
  )

  const subject = isFollowUp
    ? `${first ? `${first}, s` : 'S'}eu novo acesso já está liberado`
    : `${first ? `${first}, s` : 'S'}eja bem-vindo(a)! Seu acesso já está liberado`

  const preheader = isFollowUp
    ? 'Obrigado pela confiança de novo. Veja como acessar o novo conteúdo.'
    : 'Seu acesso está liberado, mas falta 1 último passo para liberar o seu bônus.'

  const greeting = first ? `Olá, ${first}!` : 'Olá!'

  const introParas = isFollowUp
    ? [
        `Que bom te ver por aqui de novo. Obrigado pela confiança em mais um material.`,
        `${plural ? 'Os novos conteúdos já estão liberados' : 'O novo conteúdo já está liberado'} na mesma área do aluno que você já usa, com o mesmo login de sempre.`,
      ]
    : [
        `Aqui é o Felipe Scherer. Antes de tudo, quero te agradecer pela confiança e te dar as boas-vindas.`,
        `Eu sei como é a rotina de quem atua com acidente de trabalho e doença ocupacional: prazos apertados, perícias que definem o resultado do processo e pouco tempo para estudar. Preparei ${kindLabel} justamente para você levar o que funciona no meu escritório direto para os seus casos, sem precisar começar do zero.`,
        `Mas antes de abrir o material, falta 1 último passo para liberar o seu bônus:`,
      ]

  const productRows = products
    .map(
      (p) => `
              <tr><td style="padding:0 0 10px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.cardInner};border-left:3px solid ${C.copper};border-radius:6px;">
                  <tr><td style="padding:14px 18px;">
                    <div style="font-family:${SANS};font-size:11px;letter-spacing:2px;text-transform:uppercase;color:${C.copper};font-weight:700;">${escapeHtml(p.kind)}</div>
                    <div style="font-family:${SERIF};font-size:16px;line-height:1.45;color:${C.text};padding-top:4px;">${escapeHtml(p.name)}</div>
                  </td></tr>
                </table>
              </td></tr>`,
    )
    .join('')

  const steps = isFollowUp
    ? [
        `Entre na área do aluno pelo botão abaixo, com o e-mail <strong style="color:${C.text};">${escapeHtml(email)}</strong>.`,
        `${plural ? 'Os novos conteúdos aparecem' : 'O novo conteúdo aparece'} junto com o que você já tinha.`,
      ]
    : [
        `Clique no botão abaixo para abrir a área do aluno (a plataforma Mozart, da Ticto).`,
        `Entre com o e-mail da compra: <strong style="color:${C.text};">${escapeHtml(email)}</strong>.`,
        `É o seu primeiro acesso? Clique em <strong style="color:${C.text};">"Esqueci minha senha"</strong> para criar a sua. O link chega neste mesmo e-mail em poucos minutos (vale olhar o spam).`,
        `Pronto: é só abrir ${plural ? 'cada conteúdo' : 'o conteúdo'} na tela inicial da área do aluno e começar.`,
      ]

  const stepRows = steps
    .map(
      (s, i) => `
              <tr>
                <td width="34" valign="top" style="padding:0 0 14px;">
                  <div style="width:26px;height:26px;line-height:26px;border-radius:13px;background:${C.copper};color:${C.bg};font-family:${SERIF};font-weight:700;font-size:13px;text-align:center;">${i + 1}</div>
                </td>
                <td valign="top" style="padding:3px 0 14px;font-family:${SANS};font-size:15px;line-height:1.6;color:${C.muted};">${s}</td>
              </tr>`,
    )
    .join('')

  const bonusText =
    'Como bônus exclusivo, você tem acesso à comunidade de alunos: um grupo restrito no WhatsApp com materiais estratégicos, áudios e conteúdos aprofundados sobre Acidente de Trabalho e Doença Ocupacional.'

  const bonusBlock = isFollowUp
    ? ''
    : `
        <tr><td style="padding:6px 36px 10px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:2px solid #b00000;border-radius:8px;">
            <tr><td style="padding:22px 24px 24px;">
              <div style="font-family:${SANS};font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#ff6b5b;font-weight:700;">Sua inscrição ainda não está concluída</div>
              <div style="font-family:${SERIF};font-size:21px;line-height:1.4;color:#ffffff;padding-top:8px;">Falta <span style="color:${C.copper};">1 último passo</span> para liberar o seu bônus</div>
              <p style="margin:12px 0 0;font-family:${SANS};font-size:15px;line-height:1.65;color:${C.muted};">Como bônus exclusivo, você tem acesso à <strong style="color:${C.text};">comunidade de alunos</strong>: um grupo restrito no WhatsApp com materiais estratégicos, áudios e conteúdos aprofundados sobre Acidente de Trabalho e Doença Ocupacional.</p>
              <p style="margin:10px 0 18px;font-family:${SANS};font-size:15px;line-height:1.65;color:${C.muted};">O bônus só fica liberado quando você entra no grupo. Toque no botão abaixo para entrar agora:</p>
              <a href="${WHATSAPP_URL}" style="display:inline-block;background:${C.green};color:#ffffff;text-decoration:none;font-family:${SANS};font-weight:700;font-size:15px;padding:14px 26px;border-radius:6px;">Entrar na comunidade agora</a>
            </td></tr>
          </table>
        </td></tr>`

  const postScript = isFollowUp
    ? ''
    : `
        <tr><td style="padding:0 36px 30px;font-family:${SANS};font-size:14px;line-height:1.65;color:${C.muted};">
          <strong style="color:${C.text};">P.S.:</strong> se ainda não entrou na comunidade de alunos, não deixe o seu bônus para depois. <a href="${WHATSAPP_URL}" style="color:${C.copper};">Clique aqui para entrar no grupo</a>.
        </td></tr>`

  const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="color-scheme" content="dark">
<meta name="supported-color-schemes" content="dark">
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:${C.bg};">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${C.bg};">${escapeHtml(preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg};">
    <tr><td align="center" style="padding:28px 12px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:${C.card};border-radius:12px;overflow:hidden;">

        <tr><td style="background:linear-gradient(90deg,#920000 0%,#b00000 100%);background-color:#a00000;height:6px;line-height:6px;font-size:0;">&nbsp;</td></tr>

        <tr><td align="center" style="padding:30px 36px 6px;">
          <div style="font-family:${SERIF};font-size:13px;letter-spacing:4px;text-transform:uppercase;color:${C.copper};">Felipe Scherer</div>
          <div style="font-family:${SANS};font-size:11px;letter-spacing:2px;text-transform:uppercase;color:${C.muted};padding-top:4px;">Advocacia &amp; Treinamentos</div>
        </td></tr>

        <tr><td align="center" style="padding:22px 36px 8px;">
          <h1 style="margin:0;font-family:${SERIF};font-weight:700;font-size:27px;line-height:1.35;color:#ffffff;">${
            isFollowUp
              ? `Seu novo acesso está liberado. <span style="color:${C.copper};">Bons estudos.</span>`
              : `Seja muito bem-vindo(a). <span style="color:${C.copper};">Seu acesso está liberado.</span>`
          }</h1>
        </td></tr>

        <tr><td style="padding:22px 36px 4px;font-family:${SANS};font-size:16px;line-height:1.7;color:${C.muted};">
          <p style="margin:0 0 14px;color:${C.text};font-weight:600;">${escapeHtml(greeting)}</p>
          ${introParas.map((t) => `<p style="margin:0 0 14px;">${escapeHtml(t)}</p>`).join('')}
        </td></tr>
${bonusBlock}

        <tr><td style="padding:10px 36px 6px;">
          <div style="font-family:${SERIF};font-size:18px;color:#ffffff;padding-bottom:12px;">O que você adquiriu</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${productRows}
          </table>
        </td></tr>

        <tr><td style="padding:18px 36px 4px;">
          <div style="font-family:${SERIF};font-size:18px;color:#ffffff;padding-bottom:14px;">Como acessar a área do aluno</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${stepRows}
          </table>
        </td></tr>

        <tr><td align="center" style="padding:6px 36px 30px;">
          <a href="${escapeHtml(loginUrl)}" style="display:inline-block;background:${C.copper};color:${C.bg};text-decoration:none;font-family:${SANS};font-weight:700;font-size:16px;padding:15px 30px;border-radius:6px;">Acessar a área do aluno</a>
          <div style="font-family:${SANS};font-size:12px;color:${C.muted};padding-top:10px;">Login: ${escapeHtml(email)}</div>
        </td></tr>
        <tr><td style="padding:4px 36px 6px;font-family:${SANS};font-size:15px;line-height:1.7;color:${C.muted};">
          <p style="margin:0 0 14px;">Se tiver qualquer dificuldade para entrar, é só responder este e-mail. Eu e minha equipe te ajudamos.</p>
          <p style="margin:0;">Bons estudos e boas vitórias,</p>
        </td></tr>
        <tr><td style="padding:6px 36px 26px;">
          <div style="font-family:${SERIF};font-size:20px;color:#ffffff;">Dr. Felipe Scherer</div>
          <div style="font-family:${SANS};font-size:13px;color:${C.copper};padding-top:2px;">Advogado e professor</div>
        </td></tr>
${postScript}

        <tr><td style="border-top:1px solid ${C.line};padding:20px 36px 26px;font-family:${SANS};font-size:12px;line-height:1.6;color:#9c8577;" align="center">
          Você recebeu este e-mail porque realizou uma compra de um produto de ${escapeHtml(COMPANY.name)} pela plataforma Ticto.<br>
          <strong style="color:${C.muted};">${escapeHtml(COMPANY.name)}</strong><br>
          ${escapeHtml(COMPANY.address)}<br>
          <a href="mailto:${COMPANY.email}" style="color:${C.copper};text-decoration:none;">${COMPANY.email}</a>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`

  const text = `${greeting}

${introParas.join('\n\n')}
${
  isFollowUp
    ? ''
    : `
SEU BÔNUS: COMUNIDADE DE ALUNOS
${bonusText}
O bônus só fica liberado quando você entra no grupo. Entre agora:
${WHATSAPP_URL}
`
}
O QUE VOCÊ ADQUIRIU
${products.map((p) => `- ${p.kind}: ${p.name}`).join('\n')}

COMO ACESSAR A ÁREA DO ALUNO
${steps.map((s, i) => `${i + 1}. ${s.replace(/<[^>]+>/g, '')}`).join('\n')}

Área do aluno: ${loginUrl}
Login: ${email}

Se tiver qualquer dificuldade para entrar, é só responder este e-mail. Eu e minha equipe te ajudamos.

Bons estudos e boas vitórias,
Dr. Felipe Scherer
Advogado e professor
${isFollowUp ? '' : `\nP.S.: se ainda não entrou na comunidade de alunos, não deixe o seu bônus para depois: ${WHATSAPP_URL}\n`}
--
Você recebeu este e-mail porque realizou uma compra de um produto de ${COMPANY.name} pela plataforma Ticto.
${COMPANY.name}
${COMPANY.address}
${COMPANY.email}`

  return { subject, html, text }
}
