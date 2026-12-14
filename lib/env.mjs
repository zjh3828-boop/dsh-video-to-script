import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

/**
 * 环境层：定位 ffmpeg / ffprobe / python，跑子进程，读写本插件自己的设置文件。
 * 设置文件固定放在 $DSH_HOME/video-to-script/settings.json（没有 DSH_HOME 时退回 ~/.dsh）。
 */

export const DEFAULTS = {
  /** 交付根目录，留空 = 桌面\视频转剧本 */
  outputRoot: '',
  /** 留空 = 自动探测 */
  ffmpegPath: '',
  ffprobePath: '',
  /** 装 funasr 的 venv 解释器，留空 = 自动探测 */
  asrPythonPath: '',
  /** 生成 docx/xlsx 用的解释器，留空 = 自动探测（优先 DSH 自带 python） */
  pythonPath: '',
  /** FunASR 模型 */
  asrModel: 'iic/speech_seaco_paraformer_large_asr_nat-zh-cn-16k-common-vocab8404-pytorch',
  vadModel: 'fsmn-vad',
  puncModel: 'ct-punc',
  hotwords: [],
  /** 同一角色的别名，写剧本时自动统一（如 {周淮安:'周念父亲'}） */
  nameAliases: {},
  /** 场景切换阈值，越大切点越少 */
  sceneThreshold: 0.22,
  /** 每集抽帧下限 / 上限 */
  minFrames: 8,
  maxFrames: 18,
  /** 关键帧最长边像素 */
  frameMaxEdge: 800,
  /** 单次转写最长等待（毫秒） */
  asrTimeoutMs: 30 * 60 * 1000,
  /** 缺 ffmpeg / python-docx 时自动下载安装 */
  autoInstall: true,
  /** 缺 FunASR 时自动安装（约 3-5GB，首次转写会用掉十分钟左右） */
  autoInstallAsr: true,
  /** pip 源，国内默认清华镜像 */
  pipIndex: 'https://pypi.tuna.tsinghua.edu.cn/simple',
  /** 是否在纯台词稿里保留“男声/女声”占位 */
  keepUnknownSpeaker: true,
  /** 写剧本引擎：agent = 走 DSH 的 agent 框架（质量高、慢）；direct = 一次直调模型（快） */
  writeEngine: 'direct',
  /** 写剧本时一次最多喂多少张关键帧 */
  writeImageLimit: 20,
}

export function settingsPath() {
  const home = process.env.DSH_HOME || path.join(homedir(), '.dsh')
  return path.join(home, 'video-to-script', 'settings.json')
}

export function readSettings() {
  const file = settingsPath()
  let saved = {}
  try {
    saved = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    saved = {}
  }
  return { ...DEFAULTS, ...(saved && typeof saved === 'object' ? saved : {}) }
}

export function writeSettings(patch) {
  const file = settingsPath()
  const next = { ...readSettings(), ...(patch || {}) }
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  return { file, settings: next }
}

export function defaultOutputRoot(settings = readSettings()) {
  if (settings.outputRoot) return path.resolve(expandHome(settings.outputRoot))
  const desktop = path.join(homedir(), 'Desktop')
  return path.join(existsSync(desktop) ? desktop : homedir(), '视频转剧本')
}

export function expandHome(value) {
  if (!value) return value
  if (value === '~') return homedir()
  if (value.startsWith('~/') || value.startsWith('~\\')) return path.join(homedir(), value.slice(2))
  return value
}

export function ensureDir(dir) {
  mkdirSync(dir, { recursive: true })
  return dir
}

export function exists(file) {
  try {
    return Boolean(file) && existsSync(file)
  } catch {
    return false
  }
}

/** 在 PATH 上找可执行文件，返回绝对路径或 null。 */
export function which(command) {
  if (!command) return null
  if (path.isAbsolute(command)) return exists(command) ? command : null
  const exts = process.platform === 'win32'
    ? (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
    : ['']
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean)
  const names = process.platform === 'win32' && !path.extname(command)
    ? [command, ...exts.map((ext) => command + ext.toLowerCase()), ...exts.map((ext) => command + ext)]
    : [command]
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name)
      if (exists(candidate)) return candidate
    }
  }
  return null
}

function dshRuntimePythons() {
  const home = process.env.DSH_HOME || path.join(homedir(), '.dsh')
  const root = path.join(home, 'dsh-runtimes')
  const found = []
  if (!exists(root)) return found
  try {
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const candidate = path.join(
        root,
        entry.name,
        'dependencies',
        'python',
        process.platform === 'win32' ? 'python.exe' : 'bin/python3',
      )
      if (exists(candidate)) found.push(candidate)
    }
  } catch {
    /* 忽略 */
  }
  return found
}

/** 跑一个子进程，返回 { code, stdout, stderr }；失败时抛出带 stderr 尾部的错误。 */
export function run(command, args, options = {}) {
  const {
    cwd,
    timeoutMs = 10 * 60 * 1000,
    signal,
    env = {},
    allowFailure = false,
    maxOutputBytes = 4 * 1024 * 1024,
  } = options

  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawn(command, args, {
        cwd,
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      reject(new Error(`启动失败：${command}（${error && error.message ? error.message : error}）`))
      return
    }

    const out = []
    const err = []
    let outBytes = 0
    let errBytes = 0
    let settled = false
    let timer = null

    const finish = (fn, value) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (signal) signal.removeEventListener('abort', onAbort)
      fn(value)
    }

    const onAbort = () => {
      try {
        child.kill('SIGKILL')
      } catch {
        /* 忽略 */
      }
      finish(reject, new Error(`已取消：${path.basename(command)}`))
    }
    if (signal) {
      if (signal.aborted) {
        onAbort()
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
    }

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch {
          /* 忽略 */
        }
        finish(reject, new Error(`超时（${Math.round(timeoutMs / 1000)} 秒）：${path.basename(command)}`))
      }, timeoutMs)
      if (typeof timer.unref === 'function') timer.unref()
    }

    child.stdout.on('data', (chunk) => {
      if (outBytes < maxOutputBytes) {
        out.push(chunk)
        outBytes += chunk.length
      }
    })
    child.stderr.on('data', (chunk) => {
      if (errBytes < maxOutputBytes) {
        err.push(chunk)
        errBytes += chunk.length
      }
    })
    child.on('error', (error) => {
      const message = error && error.code === 'ENOENT'
        ? `找不到可执行文件：${command}`
        : `执行失败：${command}（${error && error.message ? error.message : error}）`
      finish(reject, new Error(message))
    })
    child.on('close', (code) => {
      const stdout = Buffer.concat(out).toString('utf8')
      const stderr = Buffer.concat(err).toString('utf8')
      if (code === 0 || allowFailure) {
        finish(resolve, { code, stdout, stderr })
        return
      }
      const tail = stderr.trim().split(/\r?\n/).slice(-6).join('\n')
      finish(reject, new Error(`${path.basename(command)} 退出码 ${code}${tail ? `：\n${tail}` : ''}`))
    })
  })
}

/** 插件自己的 bin 目录：ffmpeg 放这里就不用改 PATH。 */
export function bundledBin(name) {
  const home = process.env.DSH_HOME || path.join(homedir(), '.dsh')
  const exe = process.platform === 'win32' ? `${name}.exe` : name
  const candidate = path.join(home, 'video-to-script', 'bin', exe)
  return exists(candidate) ? candidate : null
}
/** 找 ffmpeg / ffprobe。返回 { path, source } 或 { path: null }。 */
export function resolveFfmpeg(settings = readSettings()) {
  const explicit = expandHome(settings.ffmpegPath)
  if (explicit) {
    return exists(explicit)
      ? { path: explicit, source: 'settings', ffprobe: resolveFfprobe(settings, explicit) }
      : { path: null, source: 'settings', missing: explicit, ffprobe: null }
  }
  const envPath = expandHome(process.env.FFMPEG_PATH || '')
  if (envPath && exists(envPath)) {
    return { path: envPath, source: 'env', ffprobe: resolveFfprobe(settings, envPath) }
  }
  const bundled = bundledBin('ffmpeg')
  if (bundled) return { path: bundled, source: 'bundled', ffprobe: resolveFfprobe(settings, bundled) }
  const found = which('ffmpeg')
  return {
    path: found || null,
    source: found ? 'PATH' : 'none',
    ffprobe: resolveFfprobe(settings, found),
  }
}

function resolveFfprobe(settings, ffmpegPath) {
  const explicit = expandHome(settings.ffprobePath)
  if (explicit) return exists(explicit) ? explicit : null
  const sibling = ffmpegPath ? path.join(path.dirname(ffmpegPath), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe') : ''
  if (sibling && exists(sibling)) return sibling
  const bundled = bundledBin('ffprobe')
  if (bundled) return bundled
  return which('ffprobe')
}

/** 找 python。order: settings.pythonPath → DSH 自带运行时 → PATH。 */
export function resolvePython(settings = readSettings(), explicit = '') {
  const settingsPathValue = expandHome(explicit || settings.pythonPath || '')
  if (settingsPathValue) {
    return exists(settingsPathValue) ? { path: settingsPathValue, source: 'settings' } : { path: null, source: 'settings' }
  }
  const runtime = dshRuntimePythons()
  if (runtime.length) return { path: runtime[0], source: 'dsh-runtime' }
  const onPath = which(process.platform === 'win32' ? 'python' : 'python3') || which('python3')
  if (onPath) return { path: onPath, source: 'PATH' }
  if (process.platform === 'win32') {
    const launcher = which('py')
    if (launcher) return { path: launcher, source: 'py-launcher' }
  }
  return { path: null, source: 'none' }
}

/**
 * 挑一个真能跑的解释器：Windows 上 PATH 里的 python 可能只是应用商店占位符，
 * 直接 exists() 骗过检测但一执行就失败。这里逐个真跑一次。
 */
export async function pickWorkingPython(settings = readSettings(), explicit = '') {
  const candidates = []
  if (explicit) candidates.push(expandHome(explicit))
  if (settings.pythonPath) candidates.push(expandHome(settings.pythonPath))
  candidates.push(...dshRuntimePythons())
  for (const name of ['python', 'python3', 'py']) {
    const found = which(name)
    if (found) candidates.push(found)
  }
  const seen = new Set()
  for (const candidate of candidates) {
    if (!candidate || seen.has(candidate) || !exists(candidate)) continue
    seen.add(candidate)
    try {
      const { stdout } = await run(candidate, ['-c', 'import sys;print(sys.version.split()[0])'], { timeoutMs: 30000 })
      const version = String(stdout || '').trim()
      if (version) return { path: candidate, version }
    } catch {
      /* 占位符或坏掉的解释器，试下一个 */
    }
  }
  return null
}

/** 找装好 funasr 的解释器。 */
export function resolveAsrPython(settings = readSettings()) {
  const explicit = expandHome(settings.asrPythonPath)
  if (explicit) return exists(explicit) ? { path: explicit, source: 'settings' } : { path: null, source: 'settings' }
  const venv = path.join(process.env.DSH_HOME || path.join(homedir(), '.dsh'), 'video-to-script', 'venv')
  const candidate = process.platform === 'win32'
    ? path.join(venv, 'Scripts', 'python.exe')
    : path.join(venv, 'bin', 'python3')
  if (exists(candidate)) return { path: candidate, source: 'venv' }
  return { path: null, source: 'none' }
}

export async function pythonVersion(exe) {
  try {
    const { stdout } = await run(exe, ['-c', 'import sys;print(sys.version.split()[0])'], { timeoutMs: 20000 })
    return stdout.trim()
  } catch {
    return null
  }
}

export async function pythonHasModule(exe, moduleName) {
  try {
    const { code } = await run(exe, ['-c', `import ${moduleName}`], { timeoutMs: 60000, allowFailure: true })
    return code === 0
  } catch {
    return false
  }
}

/** 秒 → 00:00:12.345 */
export function formatTime(seconds) {
  const value = Math.max(0, Number(seconds) || 0)
  const totalMs = Math.round(value * 1000)
  const ms = totalMs % 1000
  const totalSec = Math.floor(totalMs / 1000)
  const s = totalSec % 60
  const m = Math.floor(totalSec / 60) % 60
  const h = Math.floor(totalSec / 3600)
  return `${pad(h)}:${pad(m)}:${pad(s)}.${String(ms).padStart(3, '0')}`
}

/** 秒 → 分:秒（[00:02]，超过一小时就把分钟累加上去），脚本和文字稿都用这个更短的写法 */
export function formatClock(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${pad(m)}:${pad(s)}`
}

/** 秒 → 文件名安全的时间码 00-02-13.400 */
export function formatTimeFile(seconds) {
  return formatTime(seconds).replace(/:/g, '-')
}

/** "00:02:13.400" / "2:13" / 133.4 → 秒 */
export function parseTime(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value !== 'string') return NaN
  const text = value.trim().replace(',', '.')
  if (!text) return NaN
  const parts = text.split(':')
  if (parts.some((part) => part === '' || Number.isNaN(Number(part)))) return NaN
  let seconds = 0
  for (const part of parts) seconds = seconds * 60 + Number(part)
  return seconds
}

function pad(value) {
  return String(value).padStart(2, '0')
}

/** 集号 → EP01 / EP001 */
export function episodeId(no, total = 99) {
  const width = total >= 100 ? 3 : 2
  return `EP${String(no).padStart(width, '0')}`
}
