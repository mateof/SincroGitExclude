import { describeError } from '../utils/errors'
import { ipcMain } from 'electron'
import { CommitService } from '../services/commit-service'
import type { MergeOptions, MergeService } from '../services/merge-service'

export function registerCommitHandlers(commitService: CommitService, mergeService: MergeService): void {
  ipcMain.handle(
    'commits:merge-preview',
    async (_, deploymentId: string, sourceCommit: string, sourceLabel?: string) => {
      try {
        return { success: true, data: await mergeService.preview(deploymentId, sourceCommit, sourceLabel) }
      } catch (error) {
        return { success: false, error: describeError(error) }
      }
    }
  )

  ipcMain.handle(
    'commits:merge-from',
    async (_, deploymentId: string, sourceCommit: string, options?: MergeOptions) => {
      try {
        return { success: true, data: await mergeService.merge(deploymentId, sourceCommit, options) }
      } catch (error) {
        return { success: false, error: describeError(error) }
      }
    }
  )

  ipcMain.handle('commits:list', async (_, deploymentId: string) => {
    try {
      return { success: true, data: await commitService.listCommits(deploymentId) }
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })

  ipcMain.handle(
    'commits:create',
    async (_, deploymentId: string, message: string, tag?: string, selectedFiles?: string[]) => {
      try {
        const data = await commitService.createCommit(deploymentId, message, tag, selectedFiles)
        return { success: true, data }
      } catch (error) {
        return { success: false, error: describeError(error) }
      }
    }
  )

  ipcMain.handle('commits:changed-files', async (_, deploymentId: string) => {
    try {
      const data = await commitService.getChangedFiles(deploymentId)
      return { success: true, data }
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })

  ipcMain.handle(
    'commits:diff',
    async (_, deploymentId: string, hash1: string, hash2?: string) => {
      try {
        const data = await commitService.getDiff(deploymentId, hash1, hash2)
        return { success: true, data }
      } catch (error) {
        return { success: false, error: describeError(error) }
      }
    }
  )

  ipcMain.handle('commits:diff-working', async (_, deploymentId: string) => {
    try {
      const data = await commitService.getDiffWorking(deploymentId)
      return { success: true, data }
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })

  ipcMain.handle(
    'commits:checkout',
    async (_, deploymentId: string, commitHash: string) => {
      try {
        await commitService.checkoutToCommit(deploymentId, commitHash)
        return { success: true }
      } catch (error) {
        return { success: false, error: describeError(error) }
      }
    }
  )

  ipcMain.handle('commits:files-current', async (_, deploymentId: string) => {
    try {
      const data = await commitService.getCurrentFiles(deploymentId)
      return { success: true, data }
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })

  ipcMain.handle(
    'commits:file-at',
    async (_, deploymentId: string, commitHash: string) => {
      try {
        const data = await commitService.getFileAtCommit(deploymentId, commitHash)
        return { success: true, data }
      } catch (error) {
        return { success: false, error: describeError(error) }
      }
    }
  )

  ipcMain.handle(
    'commits:files-at',
    async (_, deploymentId: string, commitHash: string) => {
      try {
        const data = await commitService.getFilesAtCommit(deploymentId, commitHash)
        return { success: true, data }
      } catch (error) {
        return { success: false, error: describeError(error) }
      }
    }
  )

  ipcMain.handle(
    'commits:cross-diff',
    async (_, targetDeploymentId: string, sourceCommitHash: string) => {
      try {
        const data = await commitService.getCrossDiff(targetDeploymentId, sourceCommitHash)
        return { success: true, data }
      } catch (error) {
        return { success: false, error: describeError(error) }
      }
    }
  )

  ipcMain.handle(
    'commits:apply-from',
    async (_, targetDeploymentId: string, sourceCommitHash: string, message?: string) => {
      try {
        const data = await commitService.applyFromCommit(targetDeploymentId, sourceCommitHash, message)
        return { success: true, data }
      } catch (error) {
        return { success: false, error: describeError(error) }
      }
    }
  )

  ipcMain.handle(
    'commits:restore-files',
    async (_, deploymentId: string, commitHash: string, filePaths: string[]) => {
      try {
        await commitService.restoreFilesFromCommit(deploymentId, commitHash, filePaths)
        return { success: true }
      } catch (error) {
        return { success: false, error: describeError(error) }
      }
    }
  )

  ipcMain.handle('commits:discard-files', async (_, deploymentId: string, filePaths: string[]) => {
    try {
      await commitService.discardFiles(deploymentId, filePaths)
      return { success: true }
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })

  ipcMain.handle('commits:discard', async (_, deploymentId: string) => {
    try {
      await commitService.discardChanges(deploymentId)
      return { success: true }
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })
}
