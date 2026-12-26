import fs from 'fs'
import { getDb } from '../db'
import { logAudit } from './auditService'
import { findLdConsolePath, syncEmulators, downloadVideoFromUrl } from './ldplayerService'
import { runFullPostFlow } from './ldAutomationService'

const TICK_MS = 30_000
let timer: ReturnType<typeof setInterval> | null = null
let running = false
let processing = false

type RunnerState = {
  running: boolean
  processing: boolean
  lastTickAt: string | null
  lastError: string | null
  processed: number
  failed: number
}

let state: RunnerState = {
  running: false,
  processing: false,
  lastTickAt: null,
  lastError: null,
  processed: 0,
  failed: 0
}

export function getRunnerState(): RunnerState {
  return { ...state, running, processing }
}

export function startRunner(): void {
  if (running) return
  running = true
  state.running = true
  timer = setInterval(() => runTick().catch(console.error), TICK_MS)
  console.log('[ld-runner] Job runner started')
}

export function stopRunner(): void {
  if (!running) return
  running = false
  state.running = false
  if (timer) { clearInterval(timer); timer = null }
  console.log('[ld-runner] Job runner stopped')
}

export async function runTick(): Promise<{ processed: number; skipped: number; errors: number }> {
  if (processing) return { processed: 0, skipped: 0, errors: 0 }
  processing = true
  state.processing = true

  let processed = 0
  let skipped = 0
  let errors = 0

  try {
    const consolePath = await findLdConsolePath()
    if (!consolePath) {
      state.lastError = 'LDPlayer not found'
      return { processed: 0, skipped: 0, errors: 0 }
    }

    const db = getDb()

    // Find jobs that are ready to process
    const pendingJobs = await db.ldPostJob.findMany({
      where: {
        status: { in: ['pending', 'queued'] },
        OR: [
          { scheduledAt: null },
          { scheduledAt: { lte: new Date() } }
        ]
      },
      include: {
        emulator: { include: { account: true } },
        page: true,
        media: true
      },
      orderBy: { createdAt: 'asc' },
      take: 5
    })

    if (pendingJobs.length === 0) {
      state.lastTickAt = new Date().toISOString()
      return { processed: 0, skipped: 0, errors: 0 }
    }

    // Sync emulators to get current status
    await syncEmulators()

    for (const job of pendingJobs) {
      try {
        // Check emulator is online
        const emu = await db.ldEmulator.findUnique({ where: { id: job.emulatorId } })
        if (!emu || emu.status !== 'online') {
          skipped++
          continue
        }

        // Mark as posting
        await db.ldPostJob.update({ where: { id: job.id }, data: { status: 'posting' } })
        await db.ldEmulator.update({ where: { id: job.emulatorId }, data: { status: 'busy' } })

        // Resolve the video path
        let videoPath: string | null = null

        if (job.mediaId && job.media) {
          videoPath = job.media.filePath
        } else if (job.mediaUrl) {
          try {
            const downloaded = await downloadVideoFromUrl(job.mediaUrl)
            videoPath = downloaded.filePath
          } catch (err: any) {
            await db.ldPostJob.update({ where: { id: job.id }, data: { status: 'failed', lastError: `Download failed: ${err.message}` } })
            await db.ldEmulator.update({ where: { id: job.emulatorId }, data: { status: 'online' } })
            errors++
            continue
          }
        }

        if (!videoPath || !fs.existsSync(videoPath)) {
          await db.ldPostJob.update({ where: { id: job.id }, data: { status: 'failed', lastError: 'Video file not found' } })
          await db.ldEmulator.update({ where: { id: job.emulatorId }, data: { status: 'online' } })
          errors++
          continue
        }

        // Run the full post flow
        const result = await runFullPostFlow(
          emu.index,
          videoPath,
          job.caption || '',
          job.page?.pageName,
          emu.account?.accountName
        )

        if (result.success) {
          await db.ldPostJob.update({
            where: { id: job.id },
            data: { status: 'posted', postedAt: new Date(), lastError: null }
          })
          processed++
          state.processed++
        } else {
          await db.ldPostJob.update({
            where: { id: job.id },
            data: { status: 'failed', lastError: result.error || 'Unknown error' }
          })
          errors++
          state.failed++
        }

        await db.ldEmulator.update({ where: { id: job.emulatorId }, data: { status: 'online' } })

        await logAudit({
          action: result.success ? 'ldplayer.job_completed' : 'ldplayer.job_failed',
          message: `Job ${job.id}: ${result.success ? 'posted' : 'failed'} on ${emu.name} for ${job.page?.pageName || 'unknown page'}`,
          metadata: { jobId: job.id, emulatorIndex: emu.index, steps: result.steps.length }
        })

        // Wait between jobs to avoid overwhelming the emulator
        if (pendingJobs.indexOf(job) < pendingJobs.length - 1) {
          await new Promise((r) => setTimeout(r, 5000))
        }

      } catch (err: any) {
        await db.ldPostJob.update({
          where: { id: job.id },
          data: { status: 'failed', lastError: err.message }
        }).catch(() => {})
        await db.ldEmulator.update({
          where: { id: job.emulatorId },
          data: { status: 'online', lastError: err.message }
        }).catch(() => {})
        errors++
        state.failed++
      }
    }

    state.lastTickAt = new Date().toISOString()
    state.lastError = null

  } catch (err: any) {
    state.lastError = err.message
    console.error('[ld-runner] tick error', err)
  } finally {
    processing = false
    state.processing = false
  }

  return { processed, skipped, errors }
}

export async function runSingleJob(jobId: string): Promise<{ success: boolean; error?: string; steps?: string[] }> {
  const db = getDb()
  const job = await db.ldPostJob.findUnique({
    where: { id: jobId },
    include: {
      emulator: { include: { account: true } },
      page: true,
      media: true
    }
  })

  if (!job) return { success: false, error: 'Job not found' }

  const emu = job.emulator
  if (!emu || emu.status === 'offline') return { success: false, error: 'Emulator is offline' }

  // Resolve video
  let videoPath: string | null = null
  if (job.mediaId && job.media) {
    videoPath = (job.media as any).filePath
  } else if (job.mediaUrl) {
    const downloaded = await downloadVideoFromUrl(job.mediaUrl)
    videoPath = downloaded.filePath
  }

  if (!videoPath || !fs.existsSync(videoPath)) return { success: false, error: 'Video file not found' }

  await db.ldPostJob.update({ where: { id: job.id }, data: { status: 'posting' } })
  await db.ldEmulator.update({ where: { id: emu.id }, data: { status: 'busy' } })

  const result = await runFullPostFlow(
    emu.index,
    videoPath,
    job.caption || '',
    job.page?.pageName,
    emu.account?.accountName
  )

  await db.ldPostJob.update({
    where: { id: job.id },
    data: {
      status: result.success ? 'posted' : 'failed',
      postedAt: result.success ? new Date() : undefined,
      lastError: result.error || null
    }
  })
  await db.ldEmulator.update({ where: { id: emu.id }, data: { status: 'online' } })

  return { success: result.success, error: result.error, steps: result.steps }
}
