import { execFile } from 'child_process'
import fs from 'fs'
import path from 'path'
import { findLdConsolePath } from './ldplayerService'
import { getRuntimePaths } from '../runtimePaths'

function exec(exe: string, args: string[], timeout = 30_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(exe, args, { timeout, windowsHide: true, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr?.trim() || err.message))
      resolve(stdout.trim())
    })
  })
}

export async function adb(index: number, command: string, timeout = 30_000): Promise<string> {
  const consolePath = await findLdConsolePath()
  if (!consolePath) throw new Error('LDPlayer not found')
  return exec(consolePath, ['adb', '--index', String(index), '--command', command], timeout)
}

export async function shell(index: number, cmd: string, timeout = 30_000): Promise<string> {
  return adb(index, `shell ${cmd}`, timeout)
}

export async function tap(index: number, x: number, y: number): Promise<void> {
  await shell(index, `input tap ${x} ${y}`)
  await sleep(300)
}

export async function longPress(index: number, x: number, y: number, durationMs = 1000): Promise<void> {
  await shell(index, `input swipe ${x} ${y} ${x} ${y} ${durationMs}`)
  await sleep(300)
}

export async function inputText(index: number, text: string): Promise<void> {
  const escaped = text.replace(/([\\'"$ `!#&|;(){}])/g, '\\$1').replace(/ /g, '%s')
  await shell(index, `input text "${escaped}"`)
  await sleep(200)
}

export async function keyEvent(index: number, keycode: number): Promise<void> {
  await shell(index, `input keyevent ${keycode}`)
  await sleep(200)
}

export const KEY = {
  BACK: 4,
  HOME: 3,
  ENTER: 66,
  TAB: 61,
  DELETE: 67,
  PASTE: 279
}

export async function openApp(index: number, packageName: string, activity?: string): Promise<void> {
  const component = activity ? `${packageName}/${activity}` : packageName
  if (activity) {
    await shell(index, `am start -n ${component}`)
  } else {
    await shell(index, `monkey -p ${packageName} -c android.intent.category.LAUNCHER 1`)
  }
  await sleep(2000)
}

export async function isAppRunning(index: number, packageName: string): Promise<boolean> {
  const out = await shell(index, `pidof ${packageName}`).catch(() => '')
  return out.trim().length > 0
}

export async function pushFile(index: number, localPath: string, remotePath: string): Promise<void> {
  const winPath = localPath.replace(/\//g, '\\')
  await adb(index, `push "${winPath}" "${remotePath}"`, 120_000)
}

export async function pullFile(index: number, remotePath: string, localPath: string): Promise<void> {
  await adb(index, `pull "${remotePath}" "${localPath}"`, 60_000)
}

export async function takeScreenshot(index: number): Promise<string> {
  const { logsDir } = getRuntimePaths()
  const screenshotDir = path.join(logsDir, 'ld-screenshots')
  fs.mkdirSync(screenshotDir, { recursive: true })
  const filename = `ld${index}_${Date.now()}.png`
  const localPath = path.join(screenshotDir, filename)
  const remotePath = '/sdcard/superreel_screen.png'

  await shell(index, `screencap -p ${remotePath}`)
  await pullFile(index, remotePath, localPath)
  await shell(index, `rm ${remotePath}`).catch(() => {})

  return localPath
}

export async function getScreenSize(index: number): Promise<{ width: number; height: number }> {
  const out = await shell(index, 'wm size')
  const match = out.match(/(\d+)x(\d+)/)
  if (!match) return { width: 1080, height: 1920 }
  return { width: parseInt(match[1], 10), height: parseInt(match[2], 10) }
}

export async function dumpUi(index: number): Promise<string> {
  const remotePath = '/sdcard/superreel_ui.xml'
  await shell(index, `uiautomator dump ${remotePath}`)
  const { logsDir } = getRuntimePaths()
  const localPath = path.join(logsDir, `ld${index}_ui.xml`)
  await pullFile(index, remotePath, localPath)
  await shell(index, `rm ${remotePath}`).catch(() => {})
  return fs.readFileSync(localPath, 'utf-8')
}

export function findNode(xml: string, text?: string, resourceId?: string, className?: string): { x: number; y: number; bounds: string } | null {
  const regex = /<node[^>]*>/g
  let match: RegExpExecArray | null
  while ((match = regex.exec(xml)) !== null) {
    const node = match[0]
    if (text && !node.includes(`text="${text}"`)) continue
    if (resourceId && !node.includes(`resource-id="${resourceId}"`)) continue
    if (className && !node.includes(`class="${className}"`)) continue

    const boundsMatch = node.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)
    if (!boundsMatch) continue

    const x1 = parseInt(boundsMatch[1], 10)
    const y1 = parseInt(boundsMatch[2], 10)
    const x2 = parseInt(boundsMatch[3], 10)
    const y2 = parseInt(boundsMatch[4], 10)

    return { x: Math.round((x1 + x2) / 2), y: Math.round((y1 + y2) / 2), bounds: boundsMatch[0] }
  }
  return null
}

export function findAllNodes(xml: string, text?: string, resourceId?: string, className?: string): Array<{ x: number; y: number; bounds: string; text: string }> {
  const results: Array<{ x: number; y: number; bounds: string; text: string }> = []
  const regex = /<node[^>]*>/g
  let match: RegExpExecArray | null
  while ((match = regex.exec(xml)) !== null) {
    const node = match[0]
    if (text && !node.includes(`text="${text}"`)) continue
    if (resourceId && !node.includes(`resource-id="${resourceId}"`)) continue
    if (className && !node.includes(`class="${className}"`)) continue

    const boundsMatch = node.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)
    if (!boundsMatch) continue

    const textMatch = node.match(/text="([^"]*)"/)
    const x1 = parseInt(boundsMatch[1], 10)
    const y1 = parseInt(boundsMatch[2], 10)
    const x2 = parseInt(boundsMatch[3], 10)
    const y2 = parseInt(boundsMatch[4], 10)

    results.push({ x: Math.round((x1 + x2) / 2), y: Math.round((y1 + y2) / 2), bounds: boundsMatch[0], text: textMatch?.[1] || '' })
  }
  return results
}

export async function swipe(index: number, x1: number, y1: number, x2: number, y2: number, durationMs = 500): Promise<void> {
  await shell(index, `input swipe ${x1} ${y1} ${x2} ${y2} ${durationMs}`)
  await sleep(500)
}

export async function scrollDown(index: number): Promise<void> {
  const size = await getScreenSize(index)
  await swipe(index, size.width / 2, size.height * 0.7, size.width / 2, size.height * 0.3)
}

export async function scrollUp(index: number): Promise<void> {
  const size = await getScreenSize(index)
  await swipe(index, size.width / 2, size.height * 0.3, size.width / 2, size.height * 0.7)
}

export async function clearTextField(index: number): Promise<void> {
  await shell(index, 'input keyevent 123') // MOVE_END
  for (let i = 0; i < 200; i++) await shell(index, 'input keyevent 67') // DEL
}

export async function setClipboard(index: number, text: string): Promise<void> {
  const escaped = text.replace(/'/g, "'\\''")
  await shell(index, `am broadcast -a clipper.set -e text '${escaped}'`).catch(() => {
    // Fallback: write to a temp file and use it
  })
}

export async function waitForApp(index: number, packageName: string, timeoutMs = 15_000): Promise<boolean> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await isAppRunning(index, packageName)) return true
    await sleep(1000)
  }
  return false
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function refreshMediaStore(index: number, filePath: string): Promise<void> {
  await shell(index, `am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file://${filePath}`).catch(() => {})
  await sleep(500)
}
