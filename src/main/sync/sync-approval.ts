import { plain, type DialogText } from '../kb/approval'

export type SyncDestinationChange =
  | { action: 'addRemote'; remoteName: string; url: string }
  | { action: 'changeUrl'; remoteName: string; from: string; url: string }
  | { action: 'assignFile'; fileName: string; remoteName: string; url: string }
  | { action: 'defaultRemote'; remoteName: string; url: string }

const TEXT = {
  es: {
    title: 'SincroGitExclude',
    message: {
      addRemote: 'Un asistente quiere añadir un remoto de sincronización',
      changeUrl: 'Un asistente quiere cambiar la URL de un remoto de sincronización',
      assignFile: 'Un asistente quiere sincronizar un fichero con otro remoto',
      defaultRemote: 'Un asistente quiere cambiar el remoto de los ficheros nuevos'
    },
    remote: 'Remoto',
    url: 'URL',
    from: 'Antes',
    file: 'Fichero',
    warning: {
      addRemote: 'Los ficheros que asignes a este remoto, con todo su historial, se subirán a esa URL.',
      changeUrl: 'Todos los ficheros de este remoto, con su historial, se subirán a la URL nueva.',
      assignFile: 'Se subirá este fichero con todo su historial. Una vez subido no se puede retirar desde la app.',
      defaultRemote: 'Los ficheros que se creen a partir de ahora se subirán a ese remoto.'
    },
    ask: 'Permítelo solo si lo has pedido tú.',
    allow: 'Permitir',
    deny: 'No permitir'
  },
  en: {
    title: 'SincroGitExclude',
    message: {
      addRemote: 'An assistant wants to add a sync remote',
      changeUrl: 'An assistant wants to change the URL of a sync remote',
      assignFile: 'An assistant wants to sync a file with another remote',
      defaultRemote: 'An assistant wants to change the remote of new files'
    },
    remote: 'Remote',
    url: 'URL',
    from: 'Before',
    file: 'File',
    warning: {
      addRemote: 'The files you assign to this remote will be uploaded to that URL with their whole history.',
      changeUrl: 'Every file of this remote will be uploaded to the new URL with its history.',
      assignFile: 'This file will be uploaded with its whole history. Once uploaded, the app cannot take it back.',
      defaultRemote: 'Files created from now on will be uploaded to that remote.'
    },
    ask: 'Allow it only if you asked for it.',
    allow: 'Allow',
    deny: 'Do not allow'
  }
}

export function describeSyncDestination(change: SyncDestinationChange, locale: string): DialogText {
  const t = locale.toLowerCase().startsWith('es') ? TEXT.es : TEXT.en
  const lines: string[] = []
  if (change.action === 'assignFile') lines.push(`${t.file}: ${plain(change.fileName)}`)
  lines.push(`${t.remote}: ${plain(change.remoteName)}`)
  if (change.action === 'changeUrl') lines.push(`${t.from}: ${plain(change.from)}`)
  lines.push(`${t.url}: ${plain(change.url)}`, '', t.warning[change.action], t.ask)
  return { title: t.title, message: t.message[change.action], detail: lines.join('\n'), allow: t.allow, deny: t.deny }
}
