import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { canRead, type ToolContext } from './tools/common'
import { fullGrant, type McpGrant } from './mcp-grants'
import { registerFileTools } from './tools/files.tools'
import { registerDeploymentTools } from './tools/deployments.tools'
import { registerHistoryTools } from './tools/history.tools'
import { registerRepoTools } from './tools/repos.tools'
import { registerConfigTools } from './tools/config.tools'
import { registerKnowledgeTools, KB_INSTRUCTIONS } from './tools/kb.tools'

const INSTRUCTIONS = `SincroGitExclude versions files that must never be committed to the repositories they live in (.env, local config, secrets, helper scripts) and keeps them in sync between repositories and machines.

Model:
- A managed file is either a single file or a bundle (a folder). Each one has its own internal git history.
- A deployment places a managed file inside a git repository (targetPath) and usually adds it to that repository's .git/info/exclude so it is never committed there. Every deployment has its own branch of the history.
- Editing a deployed file leaves uncommitted changes; commit_changes saves them as a new version.
- Snapshots are saved automatically between commits while files change.
- Remote sync pushes and pulls managed files to git repositories (sync remotes, for example one shared with a team and one personal) so other machines can deploy them. Each file syncs with one remote at most. It also runs on its own every few minutes: it only moves committed history, never commits and never changes deployed files. Adding a remote, changing its URL, moving a file to a remote or changing the remote of new files asks the person in the app window; say why before asking.

Bringing changes from another deployment or machine (after sync_pull, find them with list_remote_sources + list_remote_commits; list_incoming_changes says what arrived and has not been merged yet):
- preview_merge + merge_commit combine both sides line by line from their common base and keep what each side changed. Prefer this when both sides have changes worth keeping.
- compare_with_commit + apply_commit replace this deployment's files with the other commit.
- Both need the deployment without uncommitted changes: commit or discard them first, after asking.
- When resolving conflicts, explain each one and ask the person when the right value is not obvious.

Getting around: get_overview, then list_files / get_file, or list_deployments with onlyWithChanges. Paths you pass must be absolute paths on this computer.

Before anything destructive (delete_*, checkout_commit, discard_changes, import_data) tell the user what will be lost. What you change shows up in the open app window straight away, so say what you did.`

export interface BuildOptions {
  version: string
  readOnly: boolean
  grant?: McpGrant
  onWrite: (tool: string) => void
  selfStatus: () => Record<string, unknown>
}

function instructionsFor(ctx: Pick<ToolContext, 'grant' | 'readOnly'>): string {
  const parts: string[] = []
  const probe = { ...ctx, server: null as unknown as McpServer, onWrite: () => {}, selfStatus: () => ({}) }
  if (canRead(probe, 'sge')) parts.push(INSTRUCTIONS)
  if (canRead(probe, 'kb')) parts.push(KB_INSTRUCTIONS)
  if (ctx.readOnly) parts.push('This server is read only: nothing can be changed through it. Say so instead of trying.')
  return parts.join('\n\n')
}

export function buildMcpServer(options: BuildOptions): McpServer {
  const grant = options.grant ?? fullGrant()
  const server = new McpServer(
    { name: 'sincrogitexclude', version: options.version },
    { instructions: instructionsFor({ grant, readOnly: options.readOnly }) }
  )
  const ctx: ToolContext = {
    server,
    readOnly: options.readOnly,
    grant,
    onWrite: options.onWrite,
    selfStatus: options.selfStatus
  }
  registerConfigTools(ctx)
  registerFileTools(ctx)
  registerDeploymentTools(ctx)
  registerHistoryTools(ctx)
  registerRepoTools(ctx)
  registerKnowledgeTools(ctx)
  return server
}
