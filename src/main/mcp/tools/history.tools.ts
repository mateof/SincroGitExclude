import { z } from 'zod'
import { call, readTool, writeTool, type ToolContext } from './common'

interface FileContent {
  path: string
  content: string
}

function pick(files: FileContent[], paths?: string[]): FileContent[] {
  if (!paths || paths.length === 0) return files
  const wanted = new Set(paths)
  return files.filter((f) => wanted.has(f.path))
}

export function registerHistoryTools(ctx: ToolContext): void {
  readTool(
    ctx,
    'list_changed_files',
    {
      title: 'List uncommitted changes',
      description:
        'Files of a bundle deployment that differ from its last commit (added, modified, deleted) with line counts. Single-file deployments: use get_working_diff.',
      inputSchema: { deploymentId: z.string() }
    },
    async ({ deploymentId }) => call('commits:changed-files', deploymentId)
  )

  readTool(
    ctx,
    'get_working_diff',
    {
      title: 'Diff of uncommitted changes',
      description: 'Unified diff between the deployed files and the last commit of the deployment, new files included.',
      inputSchema: { deploymentId: z.string() }
    },
    async ({ deploymentId }) => (await call<string>('commits:diff-working', deploymentId)) || 'No changes.'
  )

  readTool(
    ctx,
    'list_commits',
    {
      title: 'List commits',
      description: 'History of a deployment, newest first, with tags.',
      inputSchema: { deploymentId: z.string(), limit: z.number().int().positive().optional() }
    },
    async ({ deploymentId, limit }) => {
      const commits = await call<unknown[]>('commits:list', deploymentId)
      return limit ? commits.slice(0, limit) : commits
    }
  )

  readTool(
    ctx,
    'get_commit_diff',
    {
      title: 'Diff of a commit',
      description: 'Changes introduced by a commit, or between two commits when compareTo is given.',
      inputSchema: { deploymentId: z.string(), commit: z.string(), compareTo: z.string().optional() }
    },
    async ({ deploymentId, commit, compareTo }) =>
      (await call<string>('commits:diff', deploymentId, commit, compareTo)) || 'No differences.'
  )

  readTool(
    ctx,
    'compare_with_commit',
    {
      title: 'Compare a deployment with any commit',
      description:
        'Diff between the latest commit of a deployment and any commit of the same managed file: another deployment on this machine (list_commits) or on another machine (list_remote_commits). It shows what apply_commit would replace; to combine both sides use preview_merge.',
      inputSchema: { deploymentId: z.string(), sourceCommit: z.string() }
    },
    async ({ deploymentId, sourceCommit }) =>
      (await call<string>('commits:cross-diff', deploymentId, sourceCommit)) || 'No differences.'
  )

  readTool(
    ctx,
    'read_files_at_commit',
    {
      title: 'Read files at a commit',
      description: 'Contents of the files of a deployment as they were at a commit. Pass paths to read only some of them.',
      inputSchema: {
        deploymentId: z.string(),
        commit: z.string(),
        paths: z.array(z.string()).optional()
      }
    },
    async ({ deploymentId, commit, paths }) => pick(await call<FileContent[]>('commits:files-at', deploymentId, commit), paths)
  )

  readTool(
    ctx,
    'read_current_files',
    {
      title: 'Read the deployed files',
      description: 'Current contents of the deployed files, uncommitted changes included. Pass paths to read only some of them.',
      inputSchema: { deploymentId: z.string(), paths: z.array(z.string()).optional() }
    },
    async ({ deploymentId, paths }) => pick(await call<FileContent[]>('commits:files-current', deploymentId), paths)
  )

  readTool(
    ctx,
    'list_snapshots',
    {
      title: 'List automatic snapshots',
      description:
        'Snapshots are saved automatically while files change between commits. Without commit, returns how many exist per base commit ("" = before the first commit); with commit (or null), lists them.',
      inputSchema: { deploymentId: z.string(), commit: z.string().nullable().optional() }
    },
    async ({ deploymentId, commit }) =>
      commit === undefined
        ? call('snapshots:counts', deploymentId)
        : call('snapshots:between-commits', deploymentId, commit)
  )

  readTool(
    ctx,
    'get_snapshot',
    {
      title: 'Read a snapshot',
      description:
        'Files saved in a snapshot. With fullState, the complete state at that moment (base commit plus every snapshot up to this one).',
      inputSchema: { snapshotId: z.string(), fullState: z.boolean().optional() }
    },
    async ({ snapshotId, fullState }) => call(fullState ? 'snapshots:full-state' : 'snapshots:files', snapshotId)
  )

  writeTool(
    ctx,
    'commit_changes',
    {
      title: 'Commit changes',
      description:
        'Save the current deployed content as a new version of the deployment. Pass paths to commit only some files of a bundle, and tag to label the version.',
      inputSchema: {
        deploymentId: z.string(),
        message: z.string().min(1),
        tag: z.string().optional(),
        paths: z.array(z.string()).optional()
      }
    },
    async ({ deploymentId, message, tag, paths }) =>
      call('commits:create', deploymentId, message, tag, paths && paths.length > 0 ? paths : undefined)
  )

  writeTool(
    ctx,
    'checkout_commit',
    {
      title: 'Restore a deployment to a commit',
      description:
        'Overwrite the deployed files with their content at a commit. Uncommitted changes to those files are lost; files that did not exist at that commit are left alone.',
      inputSchema: { deploymentId: z.string(), commit: z.string() }
    },
    async ({ deploymentId, commit }) => {
      await call('commits:checkout', deploymentId, commit)
      return { deploymentId, checkedOut: commit }
    },
    { destructive: true }
  )

  writeTool(
    ctx,
    'restore_files_from_commit',
    {
      title: 'Restore some files from a commit',
      description: 'Overwrite only the given deployed files with their content at a commit.',
      inputSchema: { deploymentId: z.string(), commit: z.string(), paths: z.array(z.string()).min(1) }
    },
    async ({ deploymentId, commit, paths }) => {
      await call('commits:restore-files', deploymentId, commit, paths)
      return { deploymentId, restored: paths }
    },
    { destructive: true }
  )

  writeTool(
    ctx,
    'discard_changes',
    {
      title: 'Discard uncommitted changes',
      description:
        'Put the deployed files back as in the last commit. With paths (bundles), only those files; files that are new and not committed are never deleted.',
      inputSchema: { deploymentId: z.string(), paths: z.array(z.string()).optional() }
    },
    async ({ deploymentId, paths }) => {
      if (paths && paths.length > 0) await call('commits:discard-files', deploymentId, paths)
      else await call('commits:discard', deploymentId)
      return { deploymentId, discarded: paths ?? 'all' }
    },
    { destructive: true }
  )

  writeTool(
    ctx,
    'apply_commit',
    {
      title: 'Apply a commit from another deployment',
      description:
        'Replace the files of this deployment with those of a commit (from another deployment here or on another machine) and commit them. Changes made only on this side are dropped from the deployed files (they stay in history). To keep the changes of both sides use preview_merge and merge_commit instead.',
      inputSchema: { deploymentId: z.string(), sourceCommit: z.string(), message: z.string().optional() }
    },
    async ({ deploymentId, sourceCommit, message }) =>
      call('commits:apply-from', deploymentId, sourceCommit, message)
  )

  readTool(
    ctx,
    'preview_merge',
    {
      title: 'Preview a three-way merge',
      description:
        'Combine the changes of another commit of the same managed file (another deployment here, or one from another machine via list_remote_commits) with this deployment, line by line, using their last common commit as base. Nothing is written. Returns a summary, the diff of the result, expectedHead to pass to merge_commit, and for every conflict the base, ours (this deployment), theirs and merged text with <<<<<<< / >>>>>>> markers. The deployment must have no uncommitted changes. Pass sourceLabel (for example the machine name) to label the markers.',
      inputSchema: { deploymentId: z.string(), sourceCommit: z.string(), sourceLabel: z.string().optional() }
    },
    async ({ deploymentId, sourceCommit, sourceLabel }) =>
      call('commits:merge-preview', deploymentId, sourceCommit, sourceLabel)
  )

  writeTool(
    ctx,
    'merge_commit',
    {
      title: 'Finish a three-way merge',
      description:
        'Merge another commit into this deployment, write the result to the deployed files and record a merge commit with both parents, so later merges start from here. Every conflict reported by preview_merge needs a resolution: take "ours", "theirs" or "delete" (bundles only), or the full final content without conflict markers. Files without conflict can be overridden the same way. Pass expectedHead from preview_merge: if the deployment moved since, nothing is written. Decide conflicts with the person when the right value is not obvious (secrets, URLs, ports).',
      inputSchema: {
        deploymentId: z.string(),
        sourceCommit: z.string(),
        expectedHead: z.string().optional(),
        sourceLabel: z.string().optional(),
        message: z.string().optional(),
        resolutions: z
          .array(
            z.object({
              path: z.string(),
              take: z.enum(['ours', 'theirs', 'delete']).optional(),
              content: z.string().optional()
            })
          )
          .optional()
      }
    },
    async ({ deploymentId, sourceCommit, expectedHead, sourceLabel, message, resolutions }) =>
      call('commits:merge-from', deploymentId, sourceCommit, { expectedHead, sourceLabel, message, resolutions })
  )

  writeTool(
    ctx,
    'apply_snapshot',
    {
      title: 'Apply a snapshot',
      description: 'Overwrite the deployed files with the state saved in a snapshot.',
      inputSchema: { snapshotId: z.string() }
    },
    async ({ snapshotId }) => {
      await call('snapshots:apply', snapshotId)
      return { applied: snapshotId }
    },
    { destructive: true }
  )

  writeTool(
    ctx,
    'deploy_snapshot',
    {
      title: 'Deploy a snapshot somewhere else',
      description: 'Create a new deployment in destFolder (absolute, inside a git repository) with the state of a snapshot.',
      inputSchema: { snapshotId: z.string(), destFolder: z.string() }
    },
    async ({ snapshotId, destFolder }) => call('snapshots:deploy', snapshotId, destFolder)
  )
}
