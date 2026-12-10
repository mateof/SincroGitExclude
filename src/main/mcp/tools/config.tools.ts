import { z } from 'zod'
import { isAbsolute } from 'path'
import { call, readTool, ToolFailure, writeTool, type ToolContext } from './common'

interface ServerState {
  token?: string
  [key: string]: unknown
}

interface LogEntry {
  timestamp: string
  level: string
  message: string
}

async function webAccessState(): Promise<Record<string, unknown>> {
  const state = { ...(await call<ServerState>('server:get-state')) }
  delete state.token
  return state
}

function absolute(path: string): string {
  if (!isAbsolute(path)) throw new ToolFailure(`Use an absolute path: ${path}`)
  return path
}

export function registerConfigTools(ctx: ToolContext): void {
  readTool(
    ctx,
    'get_overview',
    {
      title: 'Overview',
      description: 'Start here: how many files and deployments there are, how many have pending changes, and where the data lives.',
      inputSchema: {}
    },
    async () => {
      const [stats, files, paths] = await Promise.all([
        call<Record<string, unknown>>('deployments:stats'),
        call<Array<{ type: string }>>('files:list'),
        call<Record<string, unknown>>('app:get-paths')
      ])
      return {
        files: files.length,
        bundles: files.filter((f) => f.type === 'bundle').length,
        ...stats,
        dataDir: paths.appDataDir,
        appVersion: paths.appVersion
      }
    }
  )

  readTool(
    ctx,
    'get_settings',
    {
      title: 'Get settings',
      description:
        'Every setting reachable from here: behaviour preferences, data location, web access, remote sync and this MCP server. Tokens are never returned.',
      inputSchema: {}
    },
    async () => {
      const [preferences, paths, webAccess, sync] = await Promise.all([
        call<{ preferences: unknown }>('preferences:get'),
        call('app:get-paths'),
        webAccessState(),
        call('sync:get-config')
      ])
      return { preferences: preferences.preferences, paths, webAccess, sync, mcp: ctx.selfStatus() }
    }
  )

  writeTool(
    ctx,
    'update_settings',
    {
      title: 'Update settings',
      description:
        'autoExclude: new deployments go to .git/info/exclude by default. snapshotsEnabled: save automatic snapshots while files change. verboseLogs: write debug lines to the log file.',
      inputSchema: {
        autoExclude: z.boolean().optional(),
        snapshotsEnabled: z.boolean().optional(),
        verboseLogs: z.boolean().optional()
      }
    },
    async (patch) => call('preferences:set', patch),
    { idempotent: true }
  )

  writeTool(
    ctx,
    'set_web_access',
    {
      title: 'Start, stop or move the web access',
      description:
        'The web access serves the app to a browser. Start or stop it and change its port. Opening it to the network can only be done from the desktop window.',
      inputSchema: {
        running: z.boolean().optional(),
        port: z.number().int().min(1).max(65535).optional()
      }
    },
    async ({ running, port }) => {
      if (port !== undefined) await call('server:set-config', { port })
      if (running === true) await call('server:start')
      if (running === false) await call('server:stop')
      return webAccessState()
    },
    { idempotent: true }
  )

  readTool(
    ctx,
    'browse_folder',
    {
      title: 'Browse a folder',
      description:
        'List the folders and files of a directory on this computer, marking which folders are git repositories. Without path, starts at the home folder. Handy for clients that cannot see the disk themselves.',
      inputSchema: { path: z.string().optional() }
    },
    async ({ path }) => call('fs:browse', path ? absolute(path) : undefined)
  )

  readTool(
    ctx,
    'read_logs',
    {
      title: 'Read the application log',
      description: 'Latest log entries, oldest first. Useful to explain why an operation failed.',
      inputSchema: {
        limit: z.number().int().positive().max(5000).optional(),
        level: z.enum(['error', 'warn', 'info', 'debug']).optional().describe('Only this level and above'),
        contains: z.string().optional()
      }
    },
    async ({ limit, level, contains }) => {
      const order = ['debug', 'info', 'warn', 'error']
      const min = level ? order.indexOf(level) : 0
      const { entries } = await call<{ entries: LogEntry[] }>('logs:read', limit ?? 200)
      return entries.filter(
        (e) =>
          order.indexOf(e.level) >= min &&
          (!contains || e.message.toLowerCase().includes(contains.toLowerCase()))
      )
    }
  )

  writeTool(
    ctx,
    'clear_logs',
    { title: 'Clear the log', description: 'Empty the application log file.', inputSchema: {} },
    async () => {
      await call('logs:clear')
      return { cleared: true }
    },
    { destructive: true, idempotent: true }
  )

  writeTool(
    ctx,
    'export_data',
    {
      title: 'Export everything to a ZIP',
      description: 'Write a ZIP with the database and the history of every managed file to outputPath (absolute, .zip).',
      inputSchema: { outputPath: z.string() }
    },
    async ({ outputPath }) => {
      await call('export:all', absolute(outputPath))
      return { exported: outputPath }
    }
  )

  readTool(
    ctx,
    'inspect_import',
    {
      title: 'Inspect an export ZIP',
      description: 'What an export ZIP contains (version, date, files) without importing anything.',
      inputSchema: { archivePath: z.string() }
    },
    async ({ archivePath }) => call('import:validate', absolute(archivePath))
  )

  writeTool(
    ctx,
    'import_data',
    {
      title: 'Import a ZIP, replacing everything',
      description:
        'Replace ALL the data of the app with the contents of an export ZIP. Everything not in the ZIP is lost. Run inspect_import first and confirm with the user.',
      inputSchema: { archivePath: z.string() }
    },
    async ({ archivePath }) => {
      const path = absolute(archivePath)
      const contents = await call('import:validate', path)
      await call('import:execute', path)
      return { imported: path, contents }
    },
    { destructive: true }
  )

  readTool(
    ctx,
    'get_sync_config',
    {
      title: 'Remote sync settings',
      description:
        'This machine name, the sync remotes (id, name, URL, last push and pull), the remote new files go to (defaultRemoteId), and the automatic sync: interval, last and next run, and per remote the last error. Every managed file syncs with one remote at most (syncRemoteId in list_files / get_file).',
      inputSchema: {}
    },
    async () => ({ ...(await call<object>('sync:get-config')), automatic: await call('sync:auto-status') })
  )

  writeTool(
    ctx,
    'configure_sync',
    {
      title: 'Configure remote sync',
      description:
        'Set the name other machines see, how often to pull and push committed history on its own (autoIntervalMin: 0 turns it off; it never commits and never changes deployed files) and the remote new files go to (defaultRemoteId, null for none). Changing defaultRemoteId asks the person in the app window.',
      inputSchema: {
        machineName: z.string().optional(),
        autoIntervalMin: z.union([z.literal(0), z.literal(5), z.literal(15), z.literal(30), z.literal(60), z.literal(180)]).optional(),
        defaultRemoteId: z.string().nullable().optional()
      }
    },
    async (patch) => call('sync:set-config', patch),
    { idempotent: true }
  )

  writeTool(
    ctx,
    'add_sync_remote',
    {
      title: 'Add a sync remote',
      description:
        "Add a git repository to sync managed files with (SSH or HTTPS, authenticated with this machine's git setup), for example one shared with a team and another one personal. Nothing is uploaded until files are assigned to it with set_file_sync_remote. The person approves it in the app window.",
      inputSchema: { url: z.string(), name: z.string().optional() }
    },
    async ({ url, name }) => call('sync:add-remote', { url, name }),
    { openWorld: true }
  )

  writeTool(
    ctx,
    'update_sync_remote',
    {
      title: 'Rename a sync remote or change its URL',
      description: 'Changing the URL sends every file of that remote there on the next push, so the person approves it in the app window.',
      inputSchema: { remoteId: z.string(), name: z.string().optional(), url: z.string().optional() }
    },
    async ({ remoteId, name, url }) => call('sync:update-remote', remoteId, { name, url }),
    { idempotent: true }
  )

  writeTool(
    ctx,
    'remove_sync_remote',
    {
      title: 'Remove a sync remote',
      description:
        'Stop syncing with a remote. Its files stay on this computer but are no longer synced until assigned to another remote. Nothing is deleted from the remote repository.',
      inputSchema: { remoteId: z.string() }
    },
    async ({ remoteId }) => call('sync:remove-remote', remoteId),
    { destructive: true }
  )

  writeTool(
    ctx,
    'set_file_sync_remote',
    {
      title: 'Choose the remote of a managed file',
      description:
        'Sync a managed file with one remote, or with none (remoteId null). Its whole history goes up on the next push and cannot be taken back from the app, so moving a file to a remote asks the person in the app window. Leaving a remote does not delete what was already pushed there.',
      inputSchema: { fileId: z.string(), remoteId: z.string().nullable() }
    },
    async ({ fileId, remoteId }) => call('sync:set-file-remote', fileId, remoteId)
  )

  readTool(
    ctx,
    'test_sync_connection',
    {
      title: 'Test a sync remote',
      description: 'Check that a remote is reachable and how many files it already holds. Pass remoteId for a configured one, or remoteUrl to try a URL before adding it.',
      inputSchema: { remoteId: z.string().optional(), remoteUrl: z.string().optional() }
    },
    async ({ remoteId, remoteUrl }) => {
      if (remoteUrl) return call('sync:test', remoteUrl)
      const config = await call<{ remotes: Array<{ id: string; url: string }> }>('sync:get-config')
      const remote = remoteId ? config.remotes.find((r) => r.id === remoteId) : config.remotes.length === 1 ? config.remotes[0] : undefined
      if (!remote) throw new ToolFailure(`Pass remoteId (${config.remotes.map((r) => r.id).join(', ') || 'none configured'}) or remoteUrl`)
      return call('sync:test', remote.url)
    },
    { openWorld: true }
  )

  writeTool(
    ctx,
    'sync_push',
    {
      title: 'Push to the sync remotes',
      description:
        'Upload the files of a remote (or of every remote when remoteId is omitted) with their history and metadata. Never overwrites history from another machine: that comes back as a conflict.',
      inputSchema: { remoteId: z.string().optional() }
    },
    async ({ remoteId }) => forEachRemote(remoteId, (id) => call('sync:push', id)),
    { openWorld: true }
  )

  writeTool(
    ctx,
    'sync_pull',
    {
      title: 'Pull from the sync remotes',
      description:
        'Bring files that only exist in a remote (or in every remote when remoteId is omitted), newer metadata and shared history. Branches of deployments on this machine are never moved.',
      inputSchema: { remoteId: z.string().optional() }
    },
    async ({ remoteId }) => forEachRemote(remoteId, (id) => call('sync:pull', id)),
    { openWorld: true }
  )

  readTool(
    ctx,
    'list_incoming_changes',
    {
      title: 'New commits from other machines',
      description:
        'Commits that pulls brought from deployments of other machines and that no deployment here has merged yet, by file and branch, with the machine, its path and how many commits. Bring them with preview_merge + merge_commit (or apply_commit) using ref as source, or drop the notice with dismiss_incoming_change.',
      inputSchema: { fileId: z.string().optional() }
    },
    async ({ fileId }) => call('sync:incoming', fileId)
  )

  writeTool(
    ctx,
    'dismiss_incoming_change',
    {
      title: 'Dismiss a notice of new commits',
      description:
        'Hide the notice of new commits from another machine without bringing them. Nothing is deleted: the commits stay available as a source. Without branch, every notice of that file.',
      inputSchema: { fileId: z.string(), branch: z.string().optional() }
    },
    async ({ fileId, branch }) => call('sync:dismiss-incoming', fileId, branch),
    { idempotent: true }
  )

  readTool(
    ctx,
    'list_remote_sources',
    {
      title: 'Deployments of other machines',
      description:
        'Deployments of this file on other machines (after a pull). Their ref can be passed as sourceRemoteRef to create_deployment, and their commits (list_remote_commits) to preview_merge, merge_commit, compare_with_commit or apply_commit.',
      inputSchema: { fileId: z.string() }
    },
    async ({ fileId }) => call('sync:remote-sources', fileId)
  )

  readTool(
    ctx,
    'list_remote_commits',
    {
      title: 'Commits of another machine',
      description: 'History of a deployment from another machine, by the ref returned by list_remote_sources.',
      inputSchema: { fileId: z.string(), ref: z.string() }
    },
    async ({ fileId, ref }) => call('sync:remote-commits', fileId, ref)
  )
}

async function forEachRemote(remoteId: string | undefined, fn: (id: string) => Promise<unknown>): Promise<unknown> {
  if (remoteId) return fn(remoteId)
  const config = await call<{ remotes: Array<{ id: string }> }>('sync:get-config')
  if (config.remotes.length === 0) throw new ToolFailure('There are no sync remotes yet: add one with add_sync_remote')
  const reports: unknown[] = []
  for (const remote of config.remotes) {
    try {
      reports.push(await fn(remote.id))
    } catch (error) {
      reports.push({ remoteId: remote.id, error: (error as Error).message })
    }
  }
  return reports
}
