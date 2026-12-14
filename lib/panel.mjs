import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { defaultOutputRoot, ensureDir, exists, readSettings, resolveAsrPython, resolveFfmpeg, resolvePython, run } from './env.mjs'
import { binDir, ensureAsrPython, ensureFfmpeg, ensureRenderPython, readState, venvPath } from './provision.mjs'
import { deliverableNames, projectDirs } from './project.mjs'
import { projectReadiness } from './pipeline.mjs'
import { knownProjectRoots } from './registry.mjs'

/**
 * 面板数据层：给「设置 → 视频转剧本」和侧边栏面板用。
 * 只做读取和小动作（安装、打开目录），真正的流水线仍在工具里。
 */

const cache = { at: 0, deps: null }

function pythonSitePackages(exe) {
  const dir = path.dirname(exe)
  return [
    path.join(dir, 'Lib', 'site-packages'),
    path.join(dir, '..', 'Lib', 'site-packages'),
    path.join(dir, '..', 'lib', 'python3', 'site-packages'),
  ]
}

function hasPackage(pythonExe, name) {
  return pythonSitePackages(pythonExe).some((dir) => exists(path.join(dir, name)) || exists(path.join(dir, name.toLowerCase())))
}

async function ffmpegVersion(exe) {
  if (!exe) return null
  try {
    const { stdout } = await run(exe, ['-version'], { timeoutMs: 20000, allowFailure: true })
    const first = String(stdout || '').split(/\r?\n/)[0] || ''
    const match = first.match(/ffmpeg version ([^\s]+)/i)
    return match ? match[1] : first.trim().slice(0, 40)
  } catch {
    return null
  }
}

/** 三项依赖的现状。带 20 秒缓存，界面轮询不会把进程打满。 */
export async function depsStatus(settings = readSettings(), { force = false } = {}) {
  if (!force && cache.deps && Date.now() - cache.at < 20000) return cache.deps

  const ffmpeg = resolveFfmpeg(settings)
  const pythonResolved = resolvePython(settings)
  const renderVenv = process.platform === 'win32'
    ? path.join(venvPath('render'), 'Scripts', 'python.exe')
    : path.join(venvPath('render'), 'bin', 'python3')
  const asrResolved = resolveAsrPython(settings)
  const asrVenvPython = process.platform === 'win32'
    ? path.join(venvPath('asr'), 'Scripts', 'python.exe')
    : path.join(venvPath('asr'), 'bin', 'python3')

  const pythonPath = exists(renderVenv) ? renderVenv : pythonResolved.path
  const pythonOk = Boolean(pythonPath) && hasPackage(pythonPath, 'docx') && hasPackage(pythonPath, 'openpyxl')

  const asrPath = asrResolved.path || (exists(asrVenvPython) ? asrVenvPython : null)
  const asrOk = Boolean(asrPath) && hasPackage(asrPath, 'funasr') && hasPackage(asrPath, 'torch')

  const deps = {
    ffmpeg: {
      ok: Boolean(ffmpeg.path && ffmpeg.ffprobe),
      path: ffmpeg.path,
      ffprobe: ffmpeg.ffprobe,
      source: ffmpeg.source,
      version: await ffmpegVersion(ffmpeg.path),
    },
    python: {
      ok: pythonOk,
      path: pythonPath,
      source: exists(renderVenv) ? 'venv-render' : pythonResolved.source,
      packages: ['python-docx', 'openpyxl'],
    },
    asr: {
      ok: asrOk,
      path: asrPath,
      source: asrResolved.source,
      version: asrOk ? 'FunASR（Paraformer-Large + FSMN-VAD + CT-Punc）' : null,
    },
    checkedAt: new Date().toISOString(),
  }
  cache.at = Date.now()
  cache.deps = deps
  return deps
}

export function invalidateDeps() {
  cache.deps = null
  cache.at = 0
}

/** 最近更新的那个项目（新会话里没给路径时用）。 */
export function latestProject(outputRoot) {
  const root = outputRoot || defaultOutputRoot()
  const projects = collectProjects([root])
  if (!projects.length) return null
  return { outputRoot: root, project: projects[0], projects }
}

export function projectSummaries(outputRoot) {
  return listProjects(outputRoot)
}

/** 读一个项目目录的概况。 */
export function describeProject(dir) {
  const file = path.join(dir, 'project.json')
  if (!exists(file)) return null
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    const project = { ...parsed, root: dir }
    const dirs = projectDirs(project)
    const names = deliverableNames(project)
    return {
      name: project.name || path.basename(dir),
      root: dir,
      episodes: Array.isArray(project.episodes) ? project.episodes.length : 0,
      transcripts: countFiles(dirs.transcripts),
      scripts: countFiles(dirs.scripts),
      exported: exists(path.join(dir, names.book)),
      ready: projectReadiness(project),
      updatedAt: project.updatedAt || project.createdAt || null,
    }
  } catch {
    return null
  }
}

/** 交付根目录下的项目一览。 */
export function listProjects(outputRoot) {
  const root = outputRoot || defaultOutputRoot()
  const projects = []
  if (!exists(root)) return { outputRoot: root, projects }
  let entries = []
  try {
    entries = readdirSync(root, { withFileTypes: true })
  } catch {
    return { outputRoot: root, projects }
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const described = describeProject(path.join(root, entry.name))
    if (described) projects.push(described)
  }
  projects.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
  return { outputRoot: root, projects: projects.slice(0, 100) }
}

/** 扫多个根目录 + 登记表里的项目，去重后按更新时间倒序。 */
export function collectProjects(roots = []) {
  const seen = new Set()
  const projects = []
  const push = (item) => {
    if (!item) return
    const key = path.resolve(item.root).toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    projects.push(item)
  }
  for (const root of roots) {
    if (!root) continue
    for (const item of listProjects(root).projects) push(item)
    push(describeProject(path.join(root)))
  }
  for (const root of knownProjectRoots()) push(describeProject(root))
  projects.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
  return projects
}

function countFiles(dir) {
  if (!exists(dir)) return 0
  try {
    return readdirSync(dir).filter((name) => name.endsWith('.txt')).length
  } catch {
    return 0
  }
}

/** 面板上正在跑的安装任务。 */
const installing = new Map()

export function installState() {
  const list = []
  for (const [target, info] of installing) list.push({ target, startedAt: info.startedAt })
  return list
}

export function startInstall(target, settings = readSettings(), { force = false } = {}) {
  const goals = { ffmpeg: ensureFfmpeg, render: ensureRenderPython, asr: ensureAsrPython }
  const goal = goals[target]
  if (!goal) throw new Error(`不认识的安装项：${target}`)
  if (installing.has(target)) return { started: false, running: true }

  if (force && target === 'ffmpeg') {
    if (settings.ffmpegPath) throw new Error('ffmpeg 路径是手动配置的（settings.ffmpegPath），先清掉再重装。')
    for (const name of ['ffmpeg', 'ffprobe']) {
      rmSync(path.join(binDir(), process.platform === 'win32' ? `${name}.exe` : name), { force: true })
    }
    invalidateDeps()
  }
  if (force && target === 'render') {
    rmSync(venvPath('render'), { recursive: true, force: true })
    invalidateDeps()
  }

  const task = Promise.resolve()
    .then(() => goal(target === 'asr' ? { ...settings, autoInstallAsr: true } : { ...settings, autoInstall: true }))
    .then(() => {
      invalidateDeps()
      return { ok: true }
    })
    .catch((error) => ({ ok: false, message: String(error && error.message ? error.message : error) }))
    .finally(() => {
      installing.delete(target)
    })

  installing.set(target, { startedAt: new Date().toISOString(), task })
  return { started: true }
}

/** 允许打开的范围：交付根目录、插件的 %DSH_HOME%/video-to-script。 */
function allowedRoots(settings = readSettings()) {
  const home = process.env.DSH_HOME || path.join(process.env.USERPROFILE || '', '.dsh')
  return [defaultOutputRoot(settings), path.join(home, 'video-to-script')].map((item) => path.resolve(item))
}

function insideAllowed(resolved, settings) {
  const target = resolved.toLowerCase()
  return allowedRoots(settings).some((root) => target === root.toLowerCase() || target.startsWith(`${root.toLowerCase()}${path.sep}`))
}

/** 在资源管理器 / Finder 里打开目录，失败不报错。create 时先把目录建出来。 */
export async function revealPath(target, { create = false, allowAny = false } = {}) {
  const raw = String(target || '').trim()
  if (!raw) return { ok: false, message: '路径为空' }
  const resolved = path.resolve(raw)
  if (!allowAny && !insideAllowed(resolved, readSettings())) {
    return { ok: false, message: `只允许打开交付目录或插件数据目录下的路径：${resolved}` }
  }

  let openTarget = resolved
  try {
    if (!exists(resolved)) {
      if (!create) return { ok: false, message: '路径还不存在' }
      const dir = path.extname(resolved) ? path.dirname(resolved) : resolved
      ensureDir(dir)
      openTarget = dir
    } else if (!statSync(resolved).isDirectory()) {
      openTarget = path.dirname(resolved)
    }
  } catch (error) {
    return { ok: false, message: String(error && error.message ? error.message : error) }
  }

  try {
    if (process.platform === 'win32') {
      // start 走 ShellExecute，窗口会到前台；explorer.exe 有时候开在后面
      await run('cmd.exe', ['/c', 'start', '', openTarget], { allowFailure: true, timeoutMs: 10000 })
    } else if (process.platform === 'darwin') await run('open', [openTarget], { allowFailure: true, timeoutMs: 10000 })
    else await run('xdg-open', [openTarget], { allowFailure: true, timeoutMs: 10000 })
    return { ok: true, path: openTarget }
  } catch (error) {
    return { ok: false, message: String(error && error.message ? error.message : error) }
  }
}

/** 面板一次取齐的所有东西。 */
/** 桌面默认目录（不跟 settings.outputRoot 走），面板要同时看这里。 */
function desktopOutputRoot() {
  const home = process.env.USERPROFILE || process.env.HOME || ''
  return path.join(home, 'Desktop', '视频转剧本')
}

export async function panelSnapshot(settings = readSettings(), options = {}) {
  const deps = await depsStatus(settings, options)
  const outputRoot = defaultOutputRoot(settings)
  const projects = collectProjects([outputRoot, desktopOutputRoot()])
  return {
    ok: true,
    deps,
    provision: readState(),
    installing: installState(),
    settings: publicSettings(settings),
    outputRoot,
    settingsPath: settingsPathSafe(),
    projects,
    version: packageVersion(),
  }
}

function packageVersion() {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
  } catch {
    return ''
  }
}

function settingsPathSafe() {
  const home = process.env.DSH_HOME || path.join(process.env.USERPROFILE || '', '.dsh')
  return path.join(home, 'video-to-script', 'settings.json')
}

export function publicSettings(settings) {
  return {
    outputRoot: settings.outputRoot || '',
    ffmpegPath: settings.ffmpegPath || '',
    asrPythonPath: settings.asrPythonPath || '',
    hotwords: Array.isArray(settings.hotwords) ? settings.hotwords : [],
    sceneThreshold: Number(settings.sceneThreshold) || 0.22,
    minFrames: Number(settings.minFrames) || 8,
    maxFrames: Number(settings.maxFrames) || 18,
    frameMaxEdge: Number(settings.frameMaxEdge) || 800,
    autoInstall: settings.autoInstall !== false,
    autoInstallAsr: settings.autoInstallAsr !== false,
    pipIndex: settings.pipIndex || 'https://pypi.tuna.tsinghua.edu.cn/simple',
    writeEngine: settings.writeEngine === 'direct' ? 'direct' : (settings.writeEngine === 'agent' ? 'agent' : ''),
  }
}

const EDITABLE = new Set([
  'outputRoot', 'ffmpegPath', 'asrPythonPath', 'pythonPath', 'hotwords',
  'sceneThreshold', 'minFrames', 'maxFrames', 'frameMaxEdge',
  'autoInstall', 'autoInstallAsr', 'pipIndex', 'writeEngine',
])

/** 面板保存设置：只接受白名单字段，数值做一次收敛。 */
export function sanitizeSettingsPatch(patch) {
  const source = patch && typeof patch === 'object' ? patch : {}
  const out = {}
  for (const [key, value] of Object.entries(source)) {
    if (!EDITABLE.has(key)) continue
    if (key === 'hotwords') {
      out.hotwords = (Array.isArray(value) ? value : String(value || '').split(/[,，\s]+/))
        .map((word) => String(word).trim())
        .filter(Boolean)
        .slice(0, 200)
      continue
    }
    if (key === 'autoInstall' || key === 'autoInstallAsr') {
      out[key] = Boolean(value)
      continue
    }
    if (['sceneThreshold', 'minFrames', 'maxFrames', 'frameMaxEdge'].includes(key)) {
      const number = Number(value)
      if (!Number.isFinite(number)) continue
      out[key] = key === 'sceneThreshold' ? Math.min(1, Math.max(0.01, number)) : Math.round(Math.max(1, number))
      continue
    }
    out[key] = String(value == null ? '' : value).trim()
  }
  if (out.minFrames && out.maxFrames && out.minFrames > out.maxFrames) {
    const swap = out.minFrames
    out.minFrames = out.maxFrames
    out.maxFrames = swap
  }
  return out
}
