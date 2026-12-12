import { copyFileSync, createWriteStream, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  ensureDir,
  exists,
  pickWorkingPython,
  readSettings,
  resolveAsrPython,
  resolveFfmpeg,
  resolvePython,
  run,
  writeSettings,
} from './env.mjs'

/**
 * 依赖自举：缺什么装什么，装完写状态文件，工具里能查到进度和失败原因。
 * ffmpeg → <DSH_HOME>/video-to-script/bin
 * docx 渲染 → <DSH_HOME>/video-to-script/venv-render（只装 python-docx + openpyxl）
 * 语音识别 → <DSH_HOME>/video-to-script/venv（torch CPU + funasr + modelscope）
 */

const FFMPEG_URLS = [
  'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip',
  'https://github.com/BtbN/FFmpeg-Builds/releases/latest/download/ffmpeg-master-latest-win64-gpl.zip',
]

const running = new Map()
/** 同一个解释器只验一次，torch 的 import 要十秒，别每次调工具都验。 */
const verified = new Map()

export function statePath() {
  const home = process.env.DSH_HOME || path.join(process.env.USERPROFILE || '', '.dsh')
  return path.join(home, 'video-to-script', 'provision.json')
}

export function readState() {
  try {
    return JSON.parse(readFileSync(statePath(), 'utf8'))
  } catch {
    return {}
  }
}

export function writeState(step, value) {
  const state = readState()
  state[step] = { at: new Date().toISOString(), ...value }
  const file = statePath()
  ensureDir(path.dirname(file))
  writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  return state[step]
}

function homeDir() {
  return process.env.DSH_HOME || path.join(process.env.USERPROFILE || '', '.dsh')
}

export function binDir() {
  return path.join(homeDir(), 'video-to-script', 'bin')
}

export function venvPath(kind) {
  return path.join(homeDir(), 'video-to-script', kind === 'render' ? 'venv-render' : 'venv')
}

function venvPython(dir) {
  return process.platform === 'win32' ? path.join(dir, 'Scripts', 'python.exe') : path.join(dir, 'bin', 'python3')
}

function dedupe(promise, key) {
  if (!running.has(key)) {
    running.set(key, promise().finally(() => running.delete(key)))
  }
  return running.get(key)
}

/* ------------------------------------------------------------------ ffmpeg */

/** 确认 ffmpeg/ffprobe 可用；缺了按设置自动下载。 */
export function ensureFfmpeg(settings = readSettings(), options = {}) {
  const current = resolveFfmpeg(settings)
  if (current.path && current.ffprobe) return Promise.resolve(current)
  if (settings.autoInstall === false) {
    return Promise.reject(new Error(
      '缺少 ffmpeg/ffprobe，而且设置里关了自动安装（autoInstall: false）。装一个放进 PATH，或把路径写进 settings.ffmpegPath。',
    ))
  }
  return dedupe(() => installFfmpeg(settings, options), 'ffmpeg')
}

async function installFfmpeg(settings, { signal } = {}) {
  writeState('ffmpeg', { status: 'installing', detail: '下载静态包' })
  const tmp = path.join(homeDir(), 'video-to-script', 'tmp')
  ensureDir(tmp)
  const zip = path.join(tmp, 'ffmpeg.zip')
  const errors = []

  let ok = false
  for (const url of FFMPEG_URLS) {
    try {
      await download(url, zip, { signal })
      ok = true
      break
    } catch (error) {
      errors.push(`${url} → ${error && error.message ? error.message : error}`)
    }
  }
  if (!ok) {
    const message = `ffmpeg 下载失败：\n${errors.join('\n')}\n也可以自己装 ffmpeg 后写进 settings.ffmpegPath。`
    writeState('ffmpeg', { status: 'failed', detail: message })
    throw new Error(message)
  }

  writeState('ffmpeg', { status: 'installing', detail: '解压' })
  const dest = path.join(tmp, 'ffmpeg')
  rmSync(dest, { recursive: true, force: true })
  await extractZip(zip, dest)

  const ffmpegExe = findFile(dest, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
  const ffprobeExe = findFile(dest, process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe')
  if (!ffmpegExe || !ffprobeExe) {
    const message = '解压后没找到 ffmpeg/ffprobe 可执行文件。'
    writeState('ffmpeg', { status: 'failed', detail: message })
    throw new Error(message)
  }

  ensureDir(binDir())
  const targetFfmpeg = path.join(binDir(), path.basename(ffmpegExe))
  const targetFfprobe = path.join(binDir(), path.basename(ffprobeExe))
  copyOver(ffmpegExe, targetFfmpeg)
  copyOver(ffprobeExe, targetFfprobe)

  const { stdout } = await run(targetFfmpeg, ['-version'], { timeoutMs: 60000 })
  const version = (stdout.split(/\r?\n/)[0] || '').trim()
  rmSync(zip, { force: true })
  rmSync(dest, { recursive: true, force: true })
  writeState('ffmpeg', { status: 'done', detail: version, path: targetFfmpeg })
  return { path: targetFfmpeg, ffprobe: targetFfprobe, source: 'bundled' }
}

function copyOver(from, to) {
  if (exists(to)) rmSync(to, { force: true })
  copyFileSync(from, to)
}

async function download(url, file, { signal } = {}) {
  // 一定要带 UA：不少 CDN 对没有 UA 的请求先回响应头再挂住，读不到字节。
  const response = await fetch(url, {
    signal,
    redirect: 'follow',
    headers: {
      'user-agent': 'dsh-video-to-script/1.0',
      accept: '*/*',
    },
  })
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`)

  ensureDir(path.dirname(file))
  const tmpFile = `${file}.part`
  const reader = response.body.getReader()
  const out = createWriteStream(tmpFile)
  let total = 0
  try {
    for (;;) {
      // 60 秒没有任何字节就当这条线路挂了，换下一个镜像
      const { done, value } = await withTimeout(reader.read(), 60 * 1000, () => reader.cancel().catch(() => {}))
      if (done) break
      total += value.length
      await new Promise((resolve, reject) => {
        out.write(value, (error) => (error ? reject(error) : resolve()))
      })
    }
    await new Promise((resolve, reject) => out.end((error) => (error ? reject(error) : resolve())))
  } catch (error) {
    out.destroy()
    rmSync(tmpFile, { force: true })
    throw error
  }

  if (total < 1024 * 1024) {
    rmSync(tmpFile, { force: true })
    throw new Error(`下载文件太小（${total} 字节），可能被拦了`)
  }
  renameSync(tmpFile, file)
  return total
}

function withTimeout(promise, ms, onTimeout) {
  let timer = null
  return Promise.race([
    promise.finally(() => {
      if (timer) clearTimeout(timer)
    }),
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        if (typeof onTimeout === 'function') onTimeout()
        reject(new Error(`超过 ${Math.round(ms / 1000)} 秒没有数据`))
      }, ms)
      if (typeof timer.unref === 'function') timer.unref()
    }),
  ])
}

async function extractZip(zip, dest) {
  ensureDir(dest)
  const attempts = []
  attempts.push(['tar', ['-xf', zip, '-C', dest]])
  if (process.platform === 'win32') {
    attempts.push(['powershell', ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${dest}' -Force`]])
  } else {
    attempts.push(['unzip', ['-o', zip, '-d', dest]])
  }
  const errors = []
  for (const [command, args] of attempts) {
    try {
      await run(command, args, { timeoutMs: 10 * 60 * 1000 })
      return
    } catch (error) {
      errors.push(`${command}: ${error && error.message ? error.message : error}`)
    }
  }
  throw new Error(`解压失败：\n${errors.join('\n')}`)
}

function findFile(dir, name) {
  const queue = [dir]
  let guard = 0
  while (queue.length && guard < 2000) {
    guard += 1
    const current = queue.shift()
    let entries = []
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) queue.push(full)
      else if (entry.name.toLowerCase() === name.toLowerCase()) return full
    }
  }
  return null
}

/* ------------------------------------------------------------- render venv */

/** 确认有能生成 docx/xlsx 的 python；缺了自动建一个小 venv。 */
export function ensureRenderPython(settings = readSettings(), options = {}) {
  return dedupe(async () => {
    const candidates = []
    if (settings.pythonPath) candidates.push(settings.pythonPath)
    const resolved = resolvePython(settings)
    if (resolved.path) candidates.push(resolved.path)
    const venv = venvPython(venvPath('render'))
    if (exists(venv)) candidates.push(venv)

    for (const candidate of candidates) {
      if (!exists(candidate)) continue
      if (verified.get(`render:${candidate}`)) return { path: candidate, source: candidate === venv ? 'venv' : 'python' }
      const { code } = await run(candidate, ['-c', 'import docx, openpyxl'], { timeoutMs: 60000, allowFailure: true })
      if (code === 0) {
        verified.set(`render:${candidate}`, true)
        return { path: candidate, source: candidate === venv ? 'venv' : 'python' }
      }
    }

    if (settings.autoInstall === false) {
      throw new Error('没有能生成 docx/xlsx 的 python（缺 python-docx/openpyxl），且关了自动安装。')
    }
    return installRenderVenv(settings, resolved.path, options)
  }, 'render')
}

async function installRenderVenv(settings, basePython, { signal } = {}) {
  const venv = venvPath('render')
  writeState('render', { status: 'installing', detail: '创建 venv 并装 python-docx/openpyxl' })
  try {
    const base = (await pickWorkingPython(settings, basePython)) || null
    if (!base) {
      throw new Error('本机找不到能用的 Python 3.10-3.12。DSH Desktop 自带运行时通常就有；没有的话装一个 Python 再点重试。')
    }
    if (!exists(venvPython(venv))) {
      await run(base.path, ['-m', 'venv', venv], { timeoutMs: 10 * 60 * 1000, signal })
    }
    const python = venvPython(venv)
    const index = String(settings.pipIndex || 'https://pypi.tuna.tsinghua.edu.cn/simple')
    await run(python, ['-m', 'pip', 'install', '--quiet', '--upgrade', 'pip', '-i', index], { timeoutMs: 10 * 60 * 1000, signal })
    await run(python, ['-m', 'pip', 'install', '--quiet', 'python-docx', 'openpyxl', '-i', index], { timeoutMs: 15 * 60 * 1000, signal })
    const { code } = await run(python, ['-c', 'import docx, openpyxl'], { timeoutMs: 60000, allowFailure: true })
    if (code !== 0) throw new Error('装完 python-docx/openpyxl 仍导入失败。')
    verified.set(`render:${python}`, true)
    writeState('render', { status: 'done', path: python, detail: 'python-docx + openpyxl' })
    return { path: python, source: 'venv' }
  } catch (error) {
    writeState('render', { status: 'failed', detail: String(error && error.message ? error.message : error) })
    throw error
  }
}

/* ---------------------------------------------------------------- asr venv */

/** 确认有能跑 funasr 的解释器；缺了自动建 venv 装 torch CPU + funasr。 */
export function ensureAsrPython(settings = readSettings(), options = {}) {
  return dedupe(async () => {
    const current = resolveAsrPython(settings)
    if (current.path) {
      if (verified.get(`asr:${current.path}`)) return { path: current.path, source: current.source }
      const ok = await run(current.path, ['-c', 'import funasr'], { timeoutMs: 180000, allowFailure: true }).then((r) => r.code === 0)
      if (ok) {
        verified.set(`asr:${current.path}`, true)
        return { path: current.path, source: current.source }
      }
    }
    if (settings.autoInstallAsr === false) {
      throw new Error('没有装 FunASR，而且设置里关了自动安装（autoInstallAsr: false）。用 video_script_doctor 的 install_asr 手动装。')
    }
    return installAsrVenv(settings, options)
  }, 'asr')
}

async function installAsrVenv(settings, { signal } = {}) {
  const venv = venvPath('asr')
  const index = String(settings.pipIndex || 'https://pypi.tuna.tsinghua.edu.cn/simple')
  const log = []
  writeState('asr', { status: 'installing', detail: '创建 venv 并装 PyTorch（约 3-5GB）' })
  try {
    const base = await pickWorkingPython(settings)
    if (!base) throw new Error('本机找不到能用的 Python 3.10-3.12，FunASR 装不了。DSH Desktop 自带运行时通常就有；没有的话先装一个 Python。')
    if (!exists(venvPython(venv))) {
      log.push(`创建 venv：${venv}`)
      await run(base.path, ['-m', 'venv', venv], { timeoutMs: 10 * 60 * 1000, signal })
    }
    const python = venvPython(venv)
    log.push('升级 pip')
    await run(python, ['-m', 'pip', 'install', '--quiet', '--upgrade', 'pip', '-i', index], { timeoutMs: 10 * 60 * 1000, signal })
    log.push('装 torch / torchaudio（CPU 版）')
    try {
      await run(python, ['-m', 'pip', 'install', '--quiet', 'torch', 'torchaudio', '--index-url', 'https://download.pytorch.org/whl/cpu'], {
        timeoutMs: 60 * 60 * 1000,
        signal,
      })
    } catch {
      log.push('官方 CPU 源失败，改走 pip 镜像')
      await run(python, ['-m', 'pip', 'install', '--quiet', 'torch', 'torchaudio', '-i', index], { timeoutMs: 60 * 60 * 1000, signal })
    }
    log.push('装 funasr / modelscope')
    await run(python, ['-m', 'pip', 'install', '--quiet', 'funasr', 'modelscope', '-i', index], { timeoutMs: 60 * 60 * 1000, signal })
    const { code, stdout } = await run(python, ['-c', 'import torch, funasr;print(torch.__version__)'], { timeoutMs: 180000, allowFailure: true })
    if (code !== 0) throw new Error('装完 torch/funasr 仍导入失败，看 provision.json 的 detail。')
    verified.set(`asr:${python}`, true)
    writeSettings({ asrPythonPath: python })
    writeState('asr', { status: 'done', path: python, detail: `torch ${stdout.trim()}` })
    return { path: python, source: 'venv' }
  } catch (error) {
    const detail = `${log.join('；')}｜${String(error && error.message ? error.message : error)}`
    writeState('asr', { status: 'failed', detail })
    throw error
  }
}

/**
 * 一次确认一组依赖。need: 'ffmpeg' | 'render' | 'asr' 的数组。
 * onProgress 收到一句中文进度，工具可以直接回给用户。
 */
export async function ensureDeps(need, settings, options = {}) {
  const out = {}
  const list = Array.isArray(need) ? need : [need]
  for (const item of list) {
    if (typeof options.onProgress === 'function') options.onProgress(`检查 ${item}…`)
    if (item === 'ffmpeg') out.ffmpeg = await ensureFfmpeg(settings, options)
    else if (item === 'render') out.render = await ensureRenderPython(settings, options)
    else if (item === 'asr') out.asr = await ensureAsrPython(settings, options)
  }
  return out
}
