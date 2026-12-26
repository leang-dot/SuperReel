import fs from 'fs'
import {
  adb, shell, tap, inputText, keyEvent, KEY,
  openApp, isAppRunning, waitForApp, pushFile,
  dumpUi, findNode, findAllNodes, scrollDown,
  sleep, takeScreenshot, getScreenSize, refreshMediaStore, setClipboard
} from './ldAdbService'
import { logAudit } from './auditService'

const FB_PACKAGE = 'com.facebook.katana'
const FB_MAIN_ACTIVITY = 'com.facebook.katana.LoginActivity'
const REMOTE_VIDEO_DIR = '/sdcard/DCIM/SuperReel'

export type PostResult = {
  success: boolean
  error?: string
  screenshotPath?: string
  steps: string[]
}

async function log(steps: string[], msg: string): Promise<void> {
  steps.push(`[${new Date().toISOString().slice(11, 19)}] ${msg}`)
}

export async function pushVideoToEmulator(index: number, localVideoPath: string): Promise<string> {
  if (!fs.existsSync(localVideoPath)) throw new Error(`Video file not found: ${localVideoPath}`)

  await shell(index, `mkdir -p ${REMOTE_VIDEO_DIR}`).catch(() => {})
  const filename = `sr_${Date.now()}_${localVideoPath.replace(/^.*[\\/]/, '').replace(/[^a-zA-Z0-9._-]/g, '_')}`
  const remotePath = `${REMOTE_VIDEO_DIR}/${filename}`

  await pushFile(index, localVideoPath, remotePath)
  await refreshMediaStore(index, remotePath)

  return remotePath
}

export async function openFacebook(index: number): Promise<{ success: boolean; steps: string[] }> {
  const steps: string[] = []

  await log(steps, 'Opening Facebook...')
  await openApp(index, FB_PACKAGE, FB_MAIN_ACTIVITY)
  await sleep(3000)

  const running = await waitForApp(index, FB_PACKAGE, 10_000)
  if (!running) {
    await log(steps, 'Facebook did not start')
    return { success: false, steps }
  }

  await log(steps, 'Facebook is open')
  return { success: true, steps }
}

export async function switchAccount(index: number, targetAccountName: string): Promise<{ success: boolean; steps: string[] }> {
  const steps: string[] = []

  await log(steps, `Switching to account: ${targetAccountName}`)

  const size = await getScreenSize(index)

  // Tap the menu/hamburger (bottom-right for most FB layouts)
  await tap(index, size.width - 60, size.height - 60)
  await sleep(2000)
  await log(steps, 'Opened menu')

  // Look for the account switcher in the UI
  let xml = await dumpUi(index)

  // Look for profile name or "Switch account" text
  let switchNode = findNode(xml, 'Switch account') ||
                   findNode(xml, 'Switch Account') ||
                   findNode(xml, 'Switch accounts')

  if (!switchNode) {
    // Scroll down to find it
    await scrollDown(index)
    await sleep(1000)
    xml = await dumpUi(index)
    switchNode = findNode(xml, 'Switch account') ||
                 findNode(xml, 'Switch Account') ||
                 findNode(xml, 'Switch accounts')
  }

  if (switchNode) {
    await tap(index, switchNode.x, switchNode.y)
    await sleep(2000)
    await log(steps, 'Tapped Switch Account')

    xml = await dumpUi(index)
    const accountNode = findNode(xml, targetAccountName)
    if (accountNode) {
      await tap(index, accountNode.x, accountNode.y)
      await sleep(3000)
      await log(steps, `Tapped account: ${targetAccountName}`)
      return { success: true, steps }
    }

    await log(steps, `Account "${targetAccountName}" not found in switcher`)
    return { success: false, steps }
  }

  await log(steps, 'Switch Account button not found')
  return { success: false, steps }
}

export async function navigateToPage(index: number, pageName: string): Promise<{ success: boolean; steps: string[] }> {
  const steps: string[] = []

  await log(steps, `Navigating to Page: ${pageName}`)

  const size = await getScreenSize(index)

  // Tap the menu icon (bottom-right corner)
  await tap(index, size.width - 60, size.height - 60)
  await sleep(2000)

  let xml = await dumpUi(index)

  // Look for "Pages" or the page name
  let pagesNode = findNode(xml, 'Pages') || findNode(xml, 'Your Pages')
  if (pagesNode) {
    await tap(index, pagesNode.x, pagesNode.y)
    await sleep(2000)
    await log(steps, 'Opened Pages section')

    xml = await dumpUi(index)
    const pageNode = findNode(xml, pageName)
    if (pageNode) {
      await tap(index, pageNode.x, pageNode.y)
      await sleep(2000)
      await log(steps, `Selected Page: ${pageName}`)
      return { success: true, steps }
    }

    // Scroll and look again
    await scrollDown(index)
    await sleep(1000)
    xml = await dumpUi(index)
    const pageNode2 = findNode(xml, pageName)
    if (pageNode2) {
      await tap(index, pageNode2.x, pageNode2.y)
      await sleep(2000)
      await log(steps, `Selected Page: ${pageName} (after scroll)`)
      return { success: true, steps }
    }

    await log(steps, `Page "${pageName}" not found`)
    return { success: false, steps }
  }

  // Try "Switch to Page" directly (some FB versions)
  const switchPageNode = findNode(xml, pageName)
  if (switchPageNode) {
    await tap(index, switchPageNode.x, switchPageNode.y)
    await sleep(2000)
    await log(steps, `Found and tapped Page: ${pageName}`)
    return { success: true, steps }
  }

  await log(steps, 'Pages section not found in menu')
  return { success: false, steps }
}

export async function createPostWithVideo(
  index: number,
  remoteVideoPath: string,
  caption: string,
  pageName?: string
): Promise<PostResult> {
  const steps: string[] = []
  const size = await getScreenSize(index)

  try {
    // Step 1: Make sure Facebook is open
    const fbRunning = await isAppRunning(index, FB_PACKAGE)
    if (!fbRunning) {
      const openResult = await openFacebook(index)
      steps.push(...openResult.steps)
      if (!openResult.success) return { success: false, error: 'Could not open Facebook', steps }
    }
    await sleep(2000)

    // Step 2: Navigate to Page if specified
    if (pageName) {
      const navResult = await navigateToPage(index, pageName)
      steps.push(...navResult.steps)
      if (!navResult.success) {
        await log(steps, 'Continuing without page navigation — will post from current view')
      }
    }

    // Step 3: Find and tap "What's on your mind?" or the create post area
    await log(steps, 'Looking for post composer...')
    let xml = await dumpUi(index)

    let postBox = findNode(xml, "What's on your mind?") ||
                  findNode(xml, 'Write something...') ||
                  findNode(xml, 'Create a post') ||
                  findNode(xml, undefined, 'com.facebook.katana:id/publisher_text')

    if (!postBox) {
      // Tap near the top of the feed where the post box usually is
      await tap(index, size.width / 2, 280)
      await sleep(2000)
      xml = await dumpUi(index)
      postBox = findNode(xml, "What's on your mind?") ||
                findNode(xml, 'Write something...') ||
                findNode(xml, undefined, 'com.facebook.katana:id/publisher_text')
    }

    if (postBox) {
      await tap(index, postBox.x, postBox.y)
      await sleep(2000)
      await log(steps, 'Tapped post composer')
    } else {
      await log(steps, 'Post composer not found, tapping estimated position')
      await tap(index, size.width / 2, 250)
      await sleep(2000)
    }

    // Step 4: Type the caption
    if (caption) {
      await log(steps, 'Typing caption...')
      // Use line-by-line input to handle multi-line text
      const lines = caption.split('\n')
      for (let i = 0; i < lines.length; i++) {
        if (i > 0) await keyEvent(index, KEY.ENTER)
        if (lines[i].trim()) await inputText(index, lines[i])
      }
      await sleep(1000)
      await log(steps, 'Caption typed')
    }

    // Step 5: Add video — tap the photo/video button
    await log(steps, 'Adding video...')
    xml = await dumpUi(index)

    let photoVideoBtn = findNode(xml, 'Photo/video') ||
                        findNode(xml, 'Photo/Video') ||
                        findNode(xml, 'Add photos/video') ||
                        findNode(xml, undefined, 'com.facebook.katana:id/media_attachment_button')

    if (!photoVideoBtn) {
      // Look for the camera/gallery icon in the bottom toolbar
      const allNodes = findAllNodes(xml, undefined, undefined, 'android.widget.ImageView')
      if (allNodes.length > 0) {
        // Usually the photo/video button is in the bottom area
        const bottomNodes = allNodes.filter(n => n.y > size.height * 0.7)
        if (bottomNodes.length > 0) {
          photoVideoBtn = bottomNodes[0]
        }
      }
    }

    if (photoVideoBtn) {
      await tap(index, photoVideoBtn.x, photoVideoBtn.y)
      await sleep(3000)
      await log(steps, 'Tapped Photo/Video button')
    } else {
      await log(steps, 'Photo/Video button not found — trying toolbar area')
      await tap(index, 100, size.height - 100)
      await sleep(3000)
    }

    // Step 6: Select the video from gallery
    // The video should be in DCIM/SuperReel after push
    xml = await dumpUi(index)

    // Look for the SuperReel video or the most recent video
    const videoFilename = remoteVideoPath.split('/').pop() || ''
    let videoNode = findNode(xml, videoFilename)

    if (!videoNode) {
      // Tap the first video/image in the gallery picker (usually most recent)
      const galleryItems = findAllNodes(xml, undefined, undefined, 'android.widget.ImageView')
      const pickerItems = galleryItems.filter(n => n.y > 200 && n.y < size.height - 200)
      if (pickerItems.length > 0) {
        await tap(index, pickerItems[0].x, pickerItems[0].y)
        await sleep(2000)
        await log(steps, 'Selected video from gallery')
      } else {
        await log(steps, 'No gallery items found')
      }
    } else {
      await tap(index, videoNode.x, videoNode.y)
      await sleep(2000)
      await log(steps, 'Selected video by name')
    }

    // Step 7: Confirm/Next if there's a next button
    xml = await dumpUi(index)
    const nextBtn = findNode(xml, 'Next') || findNode(xml, 'Done') || findNode(xml, 'ADD')
    if (nextBtn) {
      await tap(index, nextBtn.x, nextBtn.y)
      await sleep(2000)
      await log(steps, 'Tapped Next/Done')
    }

    // Step 8: Post it
    await sleep(2000)
    xml = await dumpUi(index)
    const postBtn = findNode(xml, 'Post') ||
                    findNode(xml, 'Share') ||
                    findNode(xml, 'Publish') ||
                    findNode(xml, 'POST')

    if (postBtn) {
      await tap(index, postBtn.x, postBtn.y)
      await sleep(3000)
      await log(steps, 'Tapped Post button')
    } else {
      const screenshotPath = await takeScreenshot(index)
      await log(steps, 'Post button not found — screenshot saved for debugging')
      return { success: false, error: 'Post button not found', screenshotPath, steps }
    }

    // Take a confirmation screenshot
    await sleep(5000)
    const screenshotPath = await takeScreenshot(index)
    await log(steps, 'Post completed — screenshot saved')

    return { success: true, screenshotPath, steps }

  } catch (err: any) {
    const screenshotPath = await takeScreenshot(index).catch(() => undefined)
    await log(steps, `Error: ${err.message}`)
    return { success: false, error: err.message, screenshotPath, steps }
  }
}

export async function runFullPostFlow(
  index: number,
  localVideoPath: string,
  caption: string,
  pageName?: string,
  accountName?: string
): Promise<PostResult> {
  const steps: string[] = []

  try {
    // 1. Push video
    await log(steps, 'Pushing video to emulator...')
    const remotePath = await pushVideoToEmulator(index, localVideoPath)
    await log(steps, `Video pushed: ${remotePath}`)

    // 2. Open Facebook
    const openResult = await openFacebook(index)
    steps.push(...openResult.steps)
    if (!openResult.success) return { success: false, error: 'Could not open Facebook', steps }

    // 3. Switch account if needed
    if (accountName) {
      const switchResult = await switchAccount(index, accountName)
      steps.push(...switchResult.steps)
      // Don't fail if switch didn't work — might already be on the right account
    }

    // 4. Create post
    const postResult = await createPostWithVideo(index, remotePath, caption, pageName)
    steps.push(...postResult.steps)

    await logAudit({
      action: postResult.success ? 'ldplayer.post_success' : 'ldplayer.post_failed',
      message: `Post ${postResult.success ? 'completed' : 'failed'} on LDPlayer ${index}${pageName ? ` for page ${pageName}` : ''}`,
      metadata: { index, pageName, stepsCount: steps.length }
    })

    return { ...postResult, steps }

  } catch (err: any) {
    await log(steps, `Fatal error: ${err.message}`)
    return { success: false, error: err.message, steps }
  }
}
