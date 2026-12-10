import { plain, type DialogText } from './approval'

export interface NoteMoveRequest {
  note: string
  fromSpace: string
  toSpace: string
  toPath: string
  toShared: boolean
  attachments: number
  tokenName: string
}

const TEXT = {
  es: {
    message: 'Un asistente quiere mover una nota a otro espacio',
    note: 'Nota',
    from: 'Desde',
    to: 'A',
    token: 'Token MCP',
    shared: 'El espacio de destino es compartido: la verán las personas que lo usan.',
    attachments: 'También se moverán {n} adjuntos que solo usa esta nota.',
    uploads: 'Si ese espacio se sincroniza, la nota se subirá a su destino.',
    ask: 'Permítelo solo si lo has pedido tú.',
    allow: 'Permitir',
    deny: 'No permitir'
  },
  en: {
    message: 'An assistant wants to move a note to another space',
    note: 'Note',
    from: 'From',
    to: 'To',
    token: 'MCP token',
    shared: 'The destination space is shared: the people who use it will see the note.',
    attachments: '{n} attachments used only by this note will be moved too.',
    uploads: 'If that space syncs, the note will be uploaded to its destination.',
    ask: 'Allow it only if you asked for it.',
    allow: 'Allow',
    deny: 'Do not allow'
  }
}

export function describeNoteMove(request: NoteMoveRequest, locale: string): DialogText {
  const t = locale.toLowerCase().startsWith('es') ? TEXT.es : TEXT.en
  const lines = [
    `${t.note}: ${plain(request.note)}`,
    `${t.from}: ${plain(request.fromSpace)}`,
    `${t.to}: ${plain(request.toSpace)} / ${plain(request.toPath)}`,
    `${t.token}: ${plain(request.tokenName)}`,
    '',
    request.toShared ? t.shared : t.uploads,
    ...(request.attachments > 0 ? [t.attachments.replace('{n}', String(request.attachments))] : []),
    t.ask
  ]
  return { title: 'SincroGitExclude', message: t.message, detail: lines.join('\n'), allow: t.allow, deny: t.deny }
}
