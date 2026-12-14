/**
 * 视频转剧本 · DSH 插件入口
 *
 * 免责声明（完整版见仓库根目录 DISCLAIMER.md）：
 * 本插件及其产出仅用于个人学习、研究、评论与内部审阅，不得用于任何商业用途。
 * 原视频/音频/画面/台词的权利归原权利人所有；本插件不提供片源、不下载、不破解。
 * 转写与画面识别由机器完成，误差以原片为准，使用后果由使用者自行承担。
 */
import { appendFileSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  DEFAULTS,
  defaultOutputRoot,
  ensureDir,
  exists,
  expandHome,
  formatTime,
  readSettings,
  resolveAsrPython,
  resolveFfmpeg,
  resolvePython,
  run,
  settingsPath,
  writeSettings,
} from './lib/env.mjs'
import { episodePaths } from './lib/asr.mjs'
import {
  createProject,
  episodeState,
  findEpisode,
  loadProject,
  parseEpisodeSelection,
  projectDirs,
  sanitizeName,
  saveProject,
} from './lib/project.mjs'
import { normalizeEpisodeScript, renderEpisodeScript, SCRIPT_INPUT_SCHEMA, validateEpisodeScript } from './lib/script.mjs'
import { exportProject } from './lib/export.mjs'
import { ensureAsrPython, ensureFfmpeg, ensureRenderPython, readState } from './lib/provision.mjs'
import { collectProjects, panelSnapshot, revealPath, sanitizeSettingsPatch, startInstall } from './lib/panel.mjs'
import { forgetProject, rememberProject } from './lib/registry.mjs'
import { runExport, runMedia, runTranscribe } from './lib/pipeline.mjs'
import { runWriteScripts } from './lib/studio.mjs'
import { runWriteViaAgent } from './lib/agent-writer.mjs'
import { applyUpdate, checkUpdate } from './lib/update.mjs'

const PKG = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
const HERE = path.dirname(fileURLToPath(import.meta.url))

export const name = 'video-to-script'
export const inject = ['tools']

const SETTINGS_SHAPE = {
  type: 'object',
  description: '可选：顺手保存这些设置（只写给出的字段）。',
  additionalProperties: false,
  properties: {
    outputRoot: { type: 'string', description: '交付根目录，默认 桌面\\视频转剧本。' },
    ffmpegPath: { type: 'string', description: 'ffmpeg.exe 绝对路径，留空自动找。' },
    ffprobePath: { type: 'string', description: 'ffprobe.exe 绝对路径，留空自动找。' },
    asrPythonPath: { type: 'string', description: '装好 funasr 的 python 绝对路径。' },
    pythonPath: { type: 'string', description: '生成 docx/xlsx 的 python 绝对路径。' },
    hotwords: { type: 'array', items: { type: 'string' }, description: '热词表，人名、地名、专有名词。' },
    sceneThreshold: { type: 'number', description: '场景切换阈值，默认 0.22，越大切点越少。' },
    minFrames: { type: 'number', description: '每集最少抽帧数，默认 12（100 秒一集的短剧推荐 12）。' },
    maxFrames: { type: 'number', description: '每集最多抽帧数，默认 36（100 秒一集实测 57 个切点，36 帧覆盖约 6 成；要全切点填 57）。' },
    frameMaxEdge: { type: 'number', description: '关键帧最长边像素，默认 800。' },
    autoInstall: { type: 'boolean', description: '缺 ffmpeg / python-docx 时自动下载安装，默认 true。' },
    autoInstallAsr: { type: 'boolean', description: '缺 FunASR 时自动安装（约 3-5GB），默认 true。' },
    pipIndex: { type: 'string', description: 'pip 源，默认清华镜像。' },
  },
}

const PROJECT_PARAM = {
  type: 'string',
  description: '项目目录（video_script_init 返回的 root）。',
}

const EPISODES_PARAM = {
  description: '要处理的集：集号数组 [5,9]、区间写法 "5-10" / "1-10,20-30"，或 "all"。默认 "all"。',
  oneOf: [
    { type: 'array', items: { type: 'number' } },
    { type: 'string' },
  ],
}

function ok(payload, markdown) {
  return { ok: true, markdown, ...payload }
}

function fail(message, extra = {}) {
  return { ok: false, markdown: message, message, ...extra }
}

function textResult() {
  return {
    schema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean', description: '这一步是否成功。' },
        markdown: { type: 'string', description: '给人看的结果说明。' },
      },
      additionalProperties: true,
    },
    render(args, value) {
      if (value && typeof value === 'object' && typeof value.markdown === 'string') {
        return [{ type: 'text', text: value.markdown }]
      }
      return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
    },
  }
}

/**
 * 找项目：给了路径就用它；没给就把「设置里的交付根目录 + 桌面默认目录 + 建过的项目登记表」
 * 一起扫一遍，取最近更新的那个。新会话里用户只说「转写剧本」时，靠这个接上之前建的项目。
 */
function desktopOutputRoot() {
  const home = process.env.USERPROFILE || process.env.HOME || ''
  return path.join(home, 'Desktop', '视频转剧本')
}

function resolveProject(projectArg, settings) {
  const given = String(projectArg || '').trim()
  if (given) {
    const project = loadProject(given)
    rememberProject(project.root)
    return { project, implicit: false }
  }
  const configured = expandHome(String(settings.outputRoot || '')) || defaultOutputRoot(settings)
  const roots = [...new Set([configured, desktopOutputRoot()])]
  const projects = collectProjects(roots)
  if (!projects.length) {
    throw new Error(`还没找到项目。先给视频文件夹路径建一个（video_script_init），或在面板里点「新建项目」。已扫过：${roots.join('、')}`)
  }
  const latest = projects[0]
  rememberProject(latest.root)
  return {
    project: loadProject(latest.root),
    implicit: true,
    note: `用的是最近更新的项目：${latest.name}（${latest.root}）`,
  }
}

function pickEpisodes(project, spec) {
  const all = project.episodes.map((episode) => episode.no)
  const wanted = parseEpisodeSelection(spec)
  if (!wanted) return all
  const unknown = wanted.filter((no) => !all.includes(no))
  if (unknown.length) throw new Error(`项目里没有第 ${unknown.join('、')} 集（项目共 ${all.length} 集）。`)
  return wanted
}

async function withContext(config, work) {
  const settings = { ...DEFAULTS, ...readSettings(), ...(config && typeof config === 'object' ? config : {}) }
  const ffmpeg = resolveFfmpeg(settings)
  return work({ settings, ffmpeg })
}

/* ------------------------------------------------------------------ doctor */

async function doctor(args) {
  const saved = readSettings()
  if (args && args.settings && typeof args.settings === 'object') {
    writeSettings(args.settings)
  }
  const settings = { ...DEFAULTS, ...readSettings() }
  const ffmpeg = resolveFfmpeg(settings)
  const python = resolvePython(settings)
  const asrPython = resolveAsrPython(settings)
  const lines = []
  const checks = []

  checks.push({
    name: 'ffmpeg',
    ok: Boolean(ffmpeg.path),
    path: ffmpeg.path,
    hint: ffmpeg.path ? '' : '没找到 ffmpeg：装一个并把它放进 PATH，或在 video_script_doctor 的 settings.ffmpegPath 里写绝对路径。',
  })
  checks.push({
    name: 'ffprobe',
    ok: Boolean(ffmpeg.ffprobe),
    path: ffmpeg.ffprobe,
    hint: ffmpeg.ffprobe ? '' : 'ffprobe 通常和 ffmpeg 同一个目录，一起装。',
  })
  checks.push({
    name: 'python',
    ok: Boolean(python.path),
    path: python.path,
    source: python.source,
    hint: python.path ? '' : '没找到 python，docx/xlsx 生成不了。',
  })
  let pythonModules = false
  if (python.path) {
    const { code } = await run(python.path, ['-c', 'import docx, openpyxl'], { timeoutMs: 60000, allowFailure: true })
    pythonModules = code === 0
    checks.push({
      name: 'python-docx / openpyxl',
      ok: pythonModules,
      path: python.path,
      hint: pythonModules ? '' : `这个 python 缺 python-docx/openpyxl：${python.path} -m pip install python-docx openpyxl`,
    })
  }
  checks.push({
    name: 'funasr',
    ok: Boolean(asrPython.path),
    path: asrPython.path,
    source: asrPython.source,
    hint: asrPython.path
      ? ''
      : '没装 FunASR。第一次 video_script_transcribe 会自动装（约 3-5GB）；也可以现在就调 video_script_doctor 带 install_asr: true 装。',
  })
  if (asrPython.path) {
    const { code } = await run(asrPython.path, ['-c', 'import funasr'], { timeoutMs: 120000, allowFailure: true })
    const last = checks[checks.length - 1]
    last.ok = code === 0
    if (code !== 0) last.hint = '解释器在，但 import funasr 失败：检查是否装齐 torch/torchaudio/funasr。'
  }

  if (args && (args.install_asr === true)) {
    if (args.confirm !== true && settings.autoInstallAsr !== true) {
      return fail('安装 FunASR 要下载 PyTorch 和模型，约 3-5GB。确认请带 confirm: true 再调用。')
    }
    lines.push('## 装 FunASR')
    lines.push('')
    try {
      const installed = await ensureAsrPython({ ...settings, autoInstallAsr: true })
      lines.push(`完成：\`${installed.path}\`（来源 ${installed.source}）`)
      const entry = checks.find((item) => item.name === 'funasr')
      if (entry) {
        entry.path = installed.path
        entry.source = installed.source
        entry.ok = true
        entry.hint = ''
      }
    } catch (error) {
      lines.push(`失败：${String(error && error.message ? error.message : error)}`)
    }
    lines.push('')
  }

  const ready = checks.every((item) => item.ok)
  lines.push(`## 环境检查（${ready ? '就绪' : '缺东西'}）`)
  lines.push('')
  lines.push('| 检查项 | 状态 | 位置 |')
  lines.push('| --- | --- | --- |')
  for (const item of checks) {
    lines.push(`| ${item.name} | ${item.ok ? '✅' : '❌'} | ${item.path ? `\`${item.path}\`` : '—'} |`)
  }
  lines.push('')
  const hints = checks.filter((item) => !item.ok && item.hint).map((item) => `- ${item.name}：${item.hint}`)
  if (hints.length) {
    lines.push('## 怎么补')
    lines.push('')
    lines.push(...hints)
    lines.push('')
  }
  const state = readState()
  const recent = ['ffmpeg', 'render', 'asr'].filter((key) => state[key] && state[key].status !== 'done')
  if (recent.length) {
    lines.push('## 上次自动安装的记录')
    lines.push('')
    for (const key of recent) {
      lines.push(`- ${key}：${state[key].status}｜${String(state[key].detail || '').slice(0, 300)}`)
    }
    lines.push('')
  }
  lines.push(`设置文件：\`${settingsPath()}\``)
  lines.push(`默认交付根目录：\`${defaultOutputRoot(settings)}\``)
  lines.push(`自动安装：ffmpeg / docx 依赖 ${settings.autoInstall === false ? '关' : '开'}，FunASR ${settings.autoInstallAsr === false ? '关' : '开'}`)
  lines.push(
    `面板接口：${
      panelRoutes.registered.length
      ? `已注册 ${panelRoutes.registered.length}/${panelRoutes.total || panelRoutes.registered.length}（${panelRoutes.mode === 'late' ? '延迟补注册' : '启动时注册'}）`
        : `没注册上（${panelRoutes.mode}；webServer 不可用？看 ${routesLogPath()}）`
    }`,
  )
  lines.push('')
  lines.push('设置里没写的字段可以带 settings 参数一次写进去，例如 settings.ffmpegPath、settings.hotwords、settings.autoInstallAsr。')

  return ok(
    {
      ready,
      checks,
      settingsPath: settingsPath(),
      outputRoot: defaultOutputRoot(settings),
      funasrReady: Boolean(checks.find((item) => item.name === 'funasr' && item.ok)),
      provision: state,
      panelRoutes: { ...panelRoutes, log: routesLogPath() },
    },
    lines.join('\n'),
  )
}

/* -------------------------------------------------------------------- init */

async function init(args, config) {
  return withContext(config, async ({ settings }) => {
    const source = expandHome(String(args.source || '').trim())
    if (!source) return fail('要给 source：视频文件或存放视频的文件夹的绝对路径。')
    let ffmpeg = null
    try {
      ffmpeg = await ensureFfmpeg(settings)
    } catch {
      // 只有要读时长、按集均分时才必须 ffmpeg；给文件夹或整条当一集可以先建项目
      ffmpeg = null
    }
    const name = String(args.name || path.basename(source).replace(/\.[^.]+$/, '') || '未命名剧集')
    const outputRoot = expandHome(String(args.outputRoot || settings.outputRoot || '')) || defaultOutputRoot(settings)
    const segments = Array.isArray(args.segments) ? args.segments : []
    const episodeCount = Number(args.episodes) || 0
    const only = args.only != null && args.only !== '' ? args.only : null

    const existing = path.join(path.resolve(outputRoot), sanitizeName(name))
    if (exists(path.join(existing, 'project.json'))) {
      const reused = loadProject(existing)
      return ok(
        { root: reused.root, episodes: reused.episodes.length, reused: true },
        [
          `## 复用已有项目：${reused.name}`,
          '',
          `项目目录：\`${reused.root}\``,
          `集数：${reused.episodes.length}（已有 project.json，没有重建，之前的进度和设定都在）`,
          '',
          '要继续就 `video_script_status` 看进度，或直接 `video_script_media`。要换选集就换个剧名，或先删掉这个项目目录。',
        ].join('\n'),
      )
    }

    const project = await createProject({
      name,
      sourcePath: source,
      outputRoot: path.resolve(outputRoot),
      ffprobe: ffmpeg ? ffmpeg.ffprobe : null,
      episodeCount,
      segments,
      only,
    })

    rememberProject(project.root)
    const numbers = project.episodes.map((episode) => episode.no)
    const compact = numbers.length > 12 ? `${numbers.slice(0, 6).join('、')}…第${numbers[numbers.length - 1]}集` : numbers.map((no) => `第${no}集`).join('、')
    const lines = [
      `## 建好项目：${project.name}`,
      '',
      `项目目录：\`${project.root}\``,
      `源：\`${project.source.path}\`（${project.source.kind === 'folder' ? '文件夹' : '单个视频'}）`,
      `集数：${project.episodes.length}（${compact}）`,
      '',
      '| 集 | 源文件 | 起点 | 时长 |',
      '| --- | --- | --- | --- |',
    ]
    for (const episode of project.episodes.slice(0, 12)) {
      lines.push(`| 第${episode.no}集 | ${path.basename(episode.video)} | ${episode.start ? formatTime(episode.start) : '0'} | ${formatTime(episode.duration)} |`)
    }
    if (project.episodes.length > 12) lines.push(`| … | 共 ${project.episodes.length} 集 | | |`)
    lines.push('')
    lines.push('下一步：`video_script_media` 抽音轨和关键帧。')

    return ok({ root: project.root, episodes: project.episodes.length }, lines.join('\n'))
  })
}

/* ------------------------------------------------------------------- media */

async function media(args, config) {
  return withContext(config, async ({ settings }) => {
    let ffmpeg
    try {
      ffmpeg = await ensureFfmpeg(settings)
    } catch (error) {
      return fail(`ffmpeg 用不了：${String(error && error.message ? error.message : error)}\n（设置 autoInstall: true 时插件会自己下静态包到 %DSH_HOME%\\video-to-script\\bin。）`)
    }
    const resolved = resolveProject(args.project, settings)
    const project = resolved.project
    const selected = pickEpisodes(project, args.episodes)
    const threshold = Number.isFinite(Number(args.threshold)) ? Number(args.threshold) : Number(settings.sceneThreshold)
    const results = await runMedia(project, selected, { settings, ffmpeg, threshold, force: Boolean(args.force) })

    const lines = ['## 抽音轨 + 关键帧', '', ...(resolved.note ? [`> ${resolved.note}`] : [])]
    for (const item of results) {
      lines.push(`### 第${item.no}集`, '')
      lines.push(`音轨：\`${path.relative(project.root, item.audio)}\`${item.reused ? '（复用）' : ''}`)
      lines.push(`关键帧：${item.frames.length} 张（场景切换检出 ${item.detected}${item.merged ? `，合并 ${item.merged} 个近距切点` : ''}${item.filled ? `，均匀补 ${item.filled}` : ''}）`)
      lines.push('', '时间码：' + item.frames.map((frame) => frame.time).join(' / '), '')
    }
    lines.push('每张帧的文件名就是它在片子里的时间码。接下来用 read_image 逐帧看画面，把人物、场景、动作、景别、是否闪回、是否手机屏幕记下来，再写进 video_script_write 的 scenes。')
    return ok({ episodes: results.map((item) => ({ no: item.no, dir: item.dir, frames: item.frames })) }, lines.join('\n'))
  })
}

/* -------------------------------------------------------------- transcribe */

async function transcribeTool(args, config) {
  return withContext(config, async ({ settings }) => {
    const resolved = resolveProject(args.project, settings)
    const project = resolved.project
    const selected = pickEpisodes(project, args.episodes)
    let asrPython
    try {
      asrPython = await ensureAsrPython({ ...settings, ...(args.python ? { asrPythonPath: args.python } : {}) })
    } catch (error) {
      return fail(
        `FunASR 用不了：${String(error && error.message ? error.message : error)}\n`
        + '首次转写会自动装（torch CPU + funasr，约 3-5GB，十分钟左右）；关掉了自动安装就调 video_script_doctor 带 install_asr: true。',
      )
    }
    if (Array.isArray(args.hotwords) && args.hotwords.length) {
      writeSettings({ hotwords: args.hotwords })
      settings.hotwords = args.hotwords
    }
    const results = await runTranscribe(project, selected, { settings, python: asrPython.path, force: Boolean(args.force) })
    const lines = ['## 逐句转写', '', ...(resolved.note ? [`> ${resolved.note}`] : [])]
    for (const item of results) {
      if (item.skipped) {
        lines.push(`- 第${item.no}集：${item.reason}`)
        continue
      }
      if (item.reused) {
        lines.push(`- 第${item.no}集：已有转写（${item.sentences} 句），复用。`)
        continue
      }
      lines.push(`### 第${item.no}集：${item.sentences} 句`, '')
      lines.push('```')
      const data = JSON.parse(readFileSync(item.transcript, 'utf8'))
      lines.push(data.sentences.slice(0, 6).map((sentence) => `[${formatTime(sentence.start)}-${formatTime(sentence.end)}] ${sentence.text}`).join('\n'))
      lines.push('```', '')
    }
    lines.push('台词原文进了 `<剧名>_分集文字稿\\第N集.txt`。接下来配画面写剧本：用 video_script_write 传 scenes。')
    return ok({ episodes: results }, lines.join('\n'))
  })
}

/* ------------------------------------------------------------------- write */

function applyNameAliases(episode, aliases) {
  const pairs = Object.entries(aliases || {})
    .filter(([from, to]) => from && to && from !== to)
    .sort((a, b) => b[0].length - a[0].length)
  if (!pairs.length) return episode
  const map = (text) => {
    if (typeof text !== 'string') return text
    return pairs.reduce((value, [from, to]) => value.split(from).join(to), text)
  }
  for (const scene of episode.scenes || []) {
    for (const character of scene.characters || []) character.name = map(character.name)
    for (const beat of scene.beats || []) {
      if (beat.speaker) beat.speaker = map(beat.speaker)
      if (beat.type === 'action') beat.text = map(beat.text)
    }
  }
  return episode
}

async function write(args, config) {
  return withContext(config, async ({ settings }) => {
    const resolved = resolveProject(args.project, settings)
    const project = resolved.project
    const no = Number(args.episode)
    if (!Number.isFinite(no)) return fail('要给 episode：集号。')
    const episode = findEpisode(project, no)
    const input = args.script || args.scene || null
    if (!input || typeof input !== 'object') return fail('要给 script：这一集的场次 JSON（scenes 数组）。')

    const normalized = applyNameAliases(normalizeEpisodeScript(input, no), settings.nameAliases)
    const { issues, stats, errors, warnings } = validateEpisodeScript(normalized, no)
    const paths = episodePaths(project, episode)
    ensureDir(paths.dir)
    ensureDir(projectDirs(project).scripts)

    if (errors > 0 && !args.force) {
      return ok(
        {
          written: false,
          errors,
          warnings,
          issues,
          stats,
        },
        renderIssues(no, issues, stats, '发现问题，先没写文件。改完再调一次；确实要按现状落盘就带 force: true。'),
      )
    }

    writeFileSync(paths.script, `${JSON.stringify({ ...normalized, episode: no }, null, 2)}\n`, 'utf8')
    const text = renderEpisodeScript(normalized, no)
    const outFile = path.join(projectDirs(project).scripts, `第${no}集.txt`)
    writeFileSync(outFile, text, 'utf8')
    episode.title = normalized.title
    episode.summary = normalized.summary || episode.summary || ''
    episode.hook = normalized.hook || episode.hook || ''
    episode.lines = stats.lines
    saveProject(project)

    const head = `## 第${no}集写入完成`
    const body = renderIssues(no, issues, stats, '')
    return ok(
      { written: true, file: outFile, errors, warnings, issues, stats },
      [head, '', ...(resolved.note ? [`> ${resolved.note}`, ''] : []), `文件：\`${outFile}\``, '', body].filter(Boolean).join('\n'),
    )
  })
}

function renderIssues(no, issues, stats, tail) {
  const lines = []
  if (!issues.length) {
    lines.push('自查：没有发现问题。')
  } else {
    for (const level of ['error', 'warn']) {
      const list = issues.filter((item) => item.level === level)
      if (!list.length) continue
      lines.push(`### ${level === 'error' ? '必须改' : '建议改'}（${list.length}）`)
      lines.push('')
      for (const item of list) {
        lines.push(`- ${item.scene ? `第 ${item.scene} 场：` : ''}${item.message}`)
      }
      lines.push('')
    }
  }
  lines.push(`统计：${stats.scenes} 场 / ${stats.actions} 条动作 / ${stats.lines} 句台词 / ${stats.lineChars} 字 / ${stats.characters} 个角色`)
  if (tail) {
    lines.push('')
    lines.push(tail)
  }
  return lines.join('\n')
}

/* ------------------------------------------------------------------ export */

async function exportTool(args, config) {
  return withContext(config, async ({ settings }) => {
    const resolved = resolveProject(args.project, settings)
    const project = resolved.project
    let python
    try {
      python = await ensureRenderPython({ ...settings, ...(args.python ? { pythonPath: args.python } : {}) })
    } catch (error) {
      return fail(`生成 docx/xlsx 的 python 用不了：${String(error && error.message ? error.message : error)}\n（设置 autoInstall: true 时插件会自己建 venv 装 python-docx 和 openpyxl。）`)
    }
    const result = await exportProject({
      project,
      python: python.path,
      meta: args.meta && typeof args.meta === 'object' ? args.meta : undefined,
    })
    saveProject(project)
    const audit = result.audit || { issues: [], missing: [], duplicates: [], suspiciousTotal: 0, lineCount: 0, matched: 0 }
    const lines = [
      '## 交付物已生成',
      '',
      ...(resolved.note ? [`> ${resolved.note}`, ''] : []),
      ...result.written.map((file) => `- \`${file}\``),
      '',
      `共 ${result.stats.episodes} 集、${result.stats.lines} 句台词。`,
    ]
    if (audit.issues && audit.issues.length) {
      lines.push('', '## 自查结果（要处理就改完再导一次）', '')
      for (const issue of audit.issues) lines.push(`- ${issue.message}`)
      if (audit.suspicious && audit.suspicious.length) {
        lines.push('', '前几句原文对不上的台词：')
        for (const item of audit.suspicious.slice(0, 8)) {
          lines.push(`- 第${item.ep}集 ${item.scene}（相似度 ${item.score}）：${item.text}`)
        }
        lines.push('', '明细在 `work/audit.json`。')
      }
    } else {
      lines.push('', '自查：集数齐、集名不重、台词都能在转写里找到出处。')
    }
    lines.push('', '交付前按提示词第六节自查：集数齐、集名不重、场次号和集数对应、每场有时间码、台词能回查原文、docx/xlsx 能打开。')
    return ok({ written: result.written, stats: result.stats, audit }, lines.join('\n'))
  })
}

/* ------------------------------------------------------------------ status */

async function projectsTool(args, config) {
  return withContext(config, async ({ settings }) => {
    const configured = expandHome(String(args.root || settings.outputRoot || '')) || defaultOutputRoot(settings)
    const roots = [...new Set([configured, desktopOutputRoot()])]
    const projects = collectProjects(roots)
    if (!projects.length) {
      return ok(
        { outputRoot: configured, projects: [] },
        [
          '## 还没有项目',
          '',
          `扫过这些目录：${roots.map((root) => `\`${root}\``).join('、')}`,
          '',
          '先给视频文件夹路径建一个（`video_script_init`），或者在面板里点「新建项目」。',
        ].join('\n'),
      )
    }
    const lines = [
      '## 项目列表（按最近更新排序）',
      '',
      `扫过：${roots.map((root) => `\`${root}\``).join('、')}`,
      '',
      '| 剧名 | 集数 | 抽帧 | 转写 | 剧本 | 已导出 | 最近更新 | 路径 |',
      '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ]
    for (const item of projects) {
      const ready = item.ready || {}
      const updated = String(item.updatedAt || '').slice(0, 16).replace('T', ' ')
      lines.push(`| ${item.name} | ${ready.episodes || item.episodes} | ${ready.withFrames || 0} | ${ready.withTranscript || 0} | ${ready.withScript || 0} | ${item.exported ? '是' : '—'} | ${updated || '—'} | \`${item.root}\` |`)
    }
    lines.push('')
    lines.push(`**最近的是第一行**：\`${projects[0].root}\`。后续工具不带 \`project\` 参数时就用它。`)
    return ok({ outputRoot: configured, roots, projects }, lines.join('\n'))
  })
}

async function status(args, config) {
  return withContext(config, async ({ settings }) => {
    const resolved = resolveProject(args.project, settings)
    const project = resolved.project
    const rows = project.episodes.map((episode) => {
      const state = episodeState(project, episode)
      return { no: episode.no, ...state }
    })
    const done = rows.filter((row) => row.script === 'done').length
    const transcribed = rows.filter((row) => row.asr === 'done').length
    const mediaDone = rows.filter((row) => row.media === 'done').length
    const lines = [
      `## ${project.name}`,
      '',
      ...(resolved.note ? [`> ${resolved.note}`, ''] : []),
      `项目：\`${project.root}\``,
      `进度：抽帧 ${mediaDone}/${rows.length}，转写 ${transcribed}/${rows.length}，剧本 ${done}/${rows.length}`,
      '',
      '| 集 | 抽帧 | 帧数 | 转写 | 台词句数 | 剧本 | 标题 |',
      '| --- | --- | --- | --- | --- | --- | --- |',
    ]
    for (const row of rows) {
      const episode = project.episodes.find((item) => item.no === row.no)
      lines.push(`| ${row.no} | ${mark(row.media)} | ${row.frames} | ${mark(row.asr)} | ${row.lines} | ${mark(row.script)} | ${episode && episode.title ? episode.title : ''} |`)
    }
    lines.push('')
    return ok({ episodes: rows, totals: { media: mediaDone, asr: transcribed, script: done, total: rows.length } }, lines.join('\n'))
  })
}

function mark(state) {
  if (state === 'done') return '✅'
  if (state === 'partial') return '◐'
  return '⬜'
}

/* -------------------------------------------------------------------- skill */

function skillContent() {
  const file = path.join(HERE, 'skills', 'video-to-script', 'SKILL.md')
  if (!exists(file)) return null
  const raw = readFileSync(file, 'utf8')
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/)
  if (!match) return { description: '视频转剧本工作流', whenToUse: '', content: raw, dir: path.dirname(file) }
  const head = match[1]
  const body = match[2].trim()
  const pick = (key) => {
    const line = head.split(/\r?\n/).find((item) => item.trim().startsWith(`${key}:`))
    return line ? line.slice(line.indexOf(':') + 1).trim().replace(/^["']|["']$/g, '') : ''
  }
  return {
    description: pick('description') || '视频转剧本工作流',
    whenToUse: pick('whenToUse') || '',
    content: body,
    dir: path.dirname(file),
  }
}

/* ------------------------------------------------------------- panel routes */

function originAllowed(request) {
  let origin = null
  try {
    origin = request && request.headers ? request.headers.get('origin') : null
  } catch {
    origin = null
  }
  if (!origin) return true
  try {
    return new URL(origin).host === request.headers.get('host')
  } catch {
    return false
  }
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 1024 * 1024) throw new Error('请求体过大')
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8') || '{}'
  return JSON.parse(text)
}

function sendJson(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(payload))
}

/** 面板接口的注册状态，doctor 会把它回出来，排查用。 */
const panelRoutes = {
  total: 0,
  registered: [],
  attempts: 0,
  lastError: '',
  mode: 'pending',
  readyAt: '',
}

function routesLogPath() {
  const home = process.env.DSH_HOME || path.join(process.env.USERPROFILE || '', '.dsh')
  return path.join(home, 'video-to-script', 'routes.log')
}

function logRoutes(message) {
  panelRoutes.lastError = /失败|错误|不可用/.test(message) ? message : panelRoutes.lastError
  try {
    const file = routesLogPath()
    ensureDir(path.dirname(file))
    appendFileSync(file, `${new Date().toISOString()} ${message}\n`, 'utf8')
  } catch {
    /* 日志写不了不影响功能 */
  }
}

/**
 * 设置页与侧边栏面板用的四个接口。
 * webServer 不一定在 apply 那一刻就可用（插件加载顺序），所以先试一次，没等到就短轮询补注册。
 * 注册结果写进 video-to-script/routes.log，doctor 会显示。
 */
function registerPanelRoutes(ctx) {
  const routes = buildPanelRoutes(ctx)
  panelRoutes.total = routes.length
  const disposers = []
  let timer = null
  let attempts = 0
  let done = false

  const tryInstall = () => {
    if (done) return true
    let web = null
    try {
      web = ctx.get('webServer')
    } catch {
      web = null
    }
    if (!web) return false
    for (const route of routes) {
      try {
        disposers.push(web.register(route))
        panelRoutes.registered.push(route.path)
        logRoutes(`registered ${route.path}`)
      } catch (error) {
        logRoutes(`register failed ${route.path}: ${error && error.message ? error.message : error}`)
      }
    }
    done = true
    panelRoutes.mode = attempts ? 'late' : 'direct'
    panelRoutes.readyAt = new Date().toISOString()
    return true
  }

  ctx.effect(() => {
    if (!tryInstall()) {
      timer = setInterval(() => {
        attempts += 1
        panelRoutes.attempts = attempts
        if (tryInstall()) {
          clearInterval(timer)
          timer = null
          logRoutes(`webServer 延迟可用，第 ${attempts} 次重试注册成功`)
        } else if (attempts >= 150) {
          clearInterval(timer)
          timer = null
          panelRoutes.mode = 'unavailable'
          logRoutes('webServer 60 秒内一直不可用，面板接口没注册上')
        }
      }, 400)
      if (typeof timer.unref === 'function') timer.unref()
    }
    return () => {
      if (timer) clearInterval(timer)
      timer = null
      done = false
      for (const dispose of disposers.splice(0)) {
        try {
          dispose()
        } catch {
          /* 忽略 */
        }
      }
      panelRoutes.registered.length = 0
    }
  })
}

/** 面板上点的批量任务：一次只跑一个，状态给 status 接口轮询。 */
let currentJob = null

function describeJob() {
  if (!currentJob) return null
  return {
    kind: currentJob.kind,
    phase: currentJob.phase || '',
    root: currentJob.root,
    name: currentJob.name,
    total: currentJob.total,
    done: currentJob.done,
    current: currentJob.current,
    startedAt: currentJob.startedAt,
    finishedAt: currentJob.finishedAt,
    error: currentJob.error,
    message: currentJob.message,
  }
}

async function createProjectFromPanel(body) {
  const source = expandHome(String(body.source || '').trim())
  if (!source) return { ok: false, message: '先填视频文件夹或视频文件的路径' }
  const name = String(body.name || '').trim() || path.basename(source).replace(/\.[^.]+$/, '') || '未命名剧集'
  const settings = readSettings()
  const outputRoot = expandHome(String(body.outputRoot || '').trim()) || defaultOutputRoot(settings)
  const existing = path.join(path.resolve(outputRoot), sanitizeName(name))
  if (exists(path.join(existing, 'project.json'))) {
    const reused = loadProject(existing)
    return { ok: true, root: reused.root, name: reused.name, episodes: reused.episodes.length, numbers: reused.episodes.map((e) => e.no), reused: true }
  }
  let ffmpeg = null
  try {
    // 建项目只读时长，用现成的 ffmpeg 就好；没有就先建，抽帧时再自动装
    const resolved = resolveFfmpeg(settings)
    if (resolved.path && resolved.ffprobe) ffmpeg = resolved
  } catch {
    ffmpeg = null
  }
  const project = await createProject({
    name,
    sourcePath: source,
    outputRoot: path.resolve(outputRoot),
    ffprobe: ffmpeg ? ffmpeg.ffprobe : null,
    only: body.only || null,
  })
  rememberProject(project.root)
  return { ok: true, root: project.root, name: project.name, episodes: project.episodes.length, numbers: project.episodes.map((e) => e.no) }
}

function liveModel(ctx) {
  const read = (name) => (ctx && typeof ctx.get === 'function' ? ctx.get(name) : undefined)
  const llm = read('llm')
  const attachments = read('attachments')
  const subagents = read('subagents')
  const agents = read('agents')
  const defaultModel = read('agentDefaultModel')
  const selection = defaultModel && typeof defaultModel.currentSelection === 'function'
    ? defaultModel.currentSelection()
    : null
  return {
    llm,
    attachments,
    subagents,
    agents,
    provider: selection && selection.provider,
    model: selection && selection.model,
  }
}

/** 直调模型必须确认当前模型能看图。 */
async function visionServices(ctx) {
  const services = liveModel(ctx)
  if (!services.llm || !services.attachments) {
    throw new Error('当前 DSH 版本不支持在插件里调模型，换新版 DSH 再试')
  }
  if (!services.provider || !services.model) {
    throw new Error('没取到当前模型：先在对话里随便发一句，再回来点')
  }
  const info = await services.llm.resolveModelInfo(services.provider, services.model)
  const modalities = (info && info.inputModalities) || []
  if (!modalities.includes('image')) {
    throw new Error(`当前模型「${services.model}」不看图，写剧本要选支持图片的模型`)
  }
  return services
}

/**
 * 写剧本：默认走 DSH 的 Agent 框架（subagent），失败或没装就退回一次直调模型。
 */
async function writeScriptsStep(project, episodes, settings, ctx, job) {
  const services = liveModel(ctx)
  const onProgress = (progress) => {
    job.done = progress.index - 1
    job.current = progress.episode
  }
  const engine = settings.writeEngine === 'direct' ? 'direct' : 'agent'
  if (engine === 'agent' && services.subagents && services.agents) {
    try {
      const outcome = await runWriteViaAgent(project, episodes, {
        settings, subagents: services.subagents, agents: services.agents, onProgress,
      })
      if (outcome.written.length || !outcome.failed.length) return { ...outcome, engine: 'agent' }
      job.message = `Agent 模式没写成，改用直调模型重试：${outcome.failed[0].message}`
    } catch (error) {
      job.message = `Agent 模式不可用（${String(error && error.message ? error.message : error)}），改用直调模型`
    }
  }
  const vision = await visionServices(ctx)
  const outcome = await runWriteScripts(project, episodes, {
    settings,
    llm: vision.llm,
    attachments: vision.attachments,
    provider: vision.provider,
    model: vision.model,
    onProgress,
  })
  return { ...outcome, engine: 'direct' }
}

async function startPanelJob(body, ctx) {
  if (currentJob && !currentJob.finishedAt) throw new Error('还有任务在跑，等它结束再点')
  const project = loadProject(body.root)
  const step = String(body.step || '')
  const episodes = pickEpisodes(project, body.episodes)
  const settings = readSettings()
  const job = {
    kind: step,
    root: project.root,
    name: project.name,
    total: step === 'export' ? 1 : episodes.length,
    done: 0,
    current: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    error: '',
    message: '',
  }
  currentJob = job

  const task = (async () => {
    if (step === 'all') {
      job.phase = '抽帧'
      const ffmpeg = await ensureFfmpeg(settings)
      await runMedia(project, episodes, {
        settings,
        ffmpeg,
        threshold: Number(settings.sceneThreshold),
        force: false,
        onProgress: (progress) => {
          job.done = progress.index - 1
          job.current = progress.episode
        },
      })
      job.phase = '转写'
      job.done = 0
      const asr = await ensureAsrPython(settings)
      await runTranscribe(project, episodes, {
        settings,
        python: asr.path,
        force: false,
        onProgress: (progress) => {
          job.done = progress.index - 1
          job.current = progress.episode
        },
      })
      job.phase = '写剧本'
      job.done = 0
      const outcome = await writeScriptsStep(project, episodes, settings, ctx, job)
      job.message = `写完 ${outcome.written.length} 集`
      if (outcome.failed.length) {
        job.error = `第 ${outcome.failed.map((item) => item.no).join('、')} 集没写成：${outcome.failed[0].message}`
      }
      if (!outcome.failed.length) {
        job.phase = '导出'
        job.done = 0
        try {
          const python = await ensureRenderPython(settings)
          await runExport(project, { python: python.path })
          job.message = `写完 ${outcome.written.length} 集，已导出`
        } catch (error) {
          job.error = `剧本写完了，导出失败：${String(error && error.message ? error.message : error)}`
        }
      }
    } else if (step === 'media') {
      const ffmpeg = await ensureFfmpeg(settings)
      await runMedia(project, episodes, {
        settings,
        ffmpeg,
        threshold: Number(settings.sceneThreshold),
        force: Boolean(body.force),
        onProgress: (progress) => {
          job.done = progress.index - 1
          job.current = progress.episode
        },
      })
    } else if (step === 'transcribe') {
      const asr = await ensureAsrPython(settings)
      await runTranscribe(project, episodes, {
        settings,
        python: asr.path,
        force: Boolean(body.force),
        onProgress: (progress) => {
          job.done = progress.index - 1
          job.current = progress.episode
        },
      })
    } else if (step === 'export') {
      const python = await ensureRenderPython(settings)
      await runExport(project, { python: python.path })
    } else if (step === 'write') {
      const outcome = await writeScriptsStep(project, episodes, settings, ctx, job)
      job.message = `写完 ${outcome.written.length} 集`
      if (outcome.failed.length) {
        job.error = `第 ${outcome.failed.map((item) => item.no).join('、')} 集没写成：${outcome.failed[0].message}`
      }
    } else {
      throw new Error(`不认识的任务：${step}`)
    }
  })()

  task
    .then(() => {
      job.done = job.total
      if (!job.error) job.message = job.message || '完成'
    })
    .catch((error) => {
      job.error = String(error && error.message ? error.message : error)
    })
    .finally(() => {
      job.finishedAt = new Date().toISOString()
      job.current = null
    })

  return { ok: true, job: { kind: step, total: job.total } }
}

/** 面板接口定义，跟注册分开，方便测试和延后注册。 */
function buildPanelRoutes(ctx) {
  return [
    {
      kind: 'exact',
      path: '/api/video-to-script/status',
      resource: async (request) => {
        if (!originAllowed(request)) return jsonResponse({ ok: false, message: 'forbidden origin' }, 403)
        try {
          const snapshot = await panelSnapshot(readSettings())
          return jsonResponse({ ...snapshot, job: describeJob() })
        } catch (error) {
          return jsonResponse({ ok: false, message: String(error && error.message ? error.message : error) }, 500)
        }
      },
    },
    postRoute('/api/video-to-script/project', (body) => createProjectFromPanel(body)),
    postRoute('/api/video-to-script/run', (body) => startPanelJob(body, ctx)),
    postRoute('/api/video-to-script/settings', async (body) => {
      const patch = sanitizeSettingsPatch(body)
      if (!Object.keys(patch).length) return { ok: false, message: '没有可保存的字段' }
      writeSettings(patch)
      return panelSnapshot(readSettings(), { force: true })
    }),
    postRoute('/api/video-to-script/install', async (body) => {
      const target = String(body.target || '')
      const result = startInstall(target, readSettings(), { force: Boolean(body.force) })
      return { ok: true, ...result }
    }),
    postRoute('/api/video-to-script/delete', async (body) => {
      const root = path.resolve(String(body.root || ''))
      if (!root || !existsSync(path.join(root, 'project.json'))) return { ok: false, message: '没找到这个项目' }
      if (currentJob && !currentJob.finishedAt && path.resolve(currentJob.root) === root) {
        return { ok: false, message: '这个项目正在跑任务，等它结束再删' }
      }
      try {
        rmSync(root, { recursive: true, force: true })
      } catch (error) {
        // Windows 上文件夹/文件被占用（资源管理器预览、Word 打开产物）时先改名再删，
        // 改完名就不再出现在列表里；还失败就如实报错，别假装删成功。
        const parked = `${root}.deleting-${Date.now()}`
        try {
          renameSync(root, parked)
          rmSync(parked, { recursive: true, force: true })
        } catch (second) {
          const detail = String((second && second.message) || (error && error.message) || '').split('\n')[0]
          return { ok: false, message: `删不掉，文件夹正被占用（关掉资源管理器预览/Word 里的产物再试）：${detail}` }
        }
      }
      forgetProject(root)
      return { ok: true, root }
    }),
    postRoute('/api/video-to-script/reveal', async (body) => {
      const result = await revealPath(String(body.path || ''), { create: Boolean(body.create) })
      return result.ok ? { ok: true, path: result.path } : { ok: false, message: result.message }
    }),
    postRoute('/api/video-to-script/update-check', async () => {
      const result = await checkUpdate()
      return { ok: true, ...result }
    }),
    postRoute('/api/video-to-script/update-apply', async () => {
      const result = applyUpdate()
      return result.ok ? { ok: true, ...result } : { ok: false, message: result.message }
    }),
  ]
}

function postRoute(pathname, action) {
  return {
    kind: 'exact',
    path: pathname,
    handler: async (req, res) => {
      try {
        const origin = req.headers ? req.headers.origin : null
        if (origin && new URL(origin).host !== req.headers.host) {
          sendJson(res, 403, { ok: false, message: 'forbidden origin' })
          return
        }
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, message: 'method not allowed' })
          return
        }
        const body = await readJsonBody(req)
        sendJson(res, 200, await action(body || {}))
      } catch (error) {
        sendJson(res, 200, { ok: false, message: String(error && error.message ? error.message : error) })
      }
    },
  }
}


/* --------------------------------------------------------------------- apply */

export function apply(ctx, config = {}) {
  registerPanelRoutes(ctx)

  const tools = [
    {
      name: 'video_script_doctor',
      description: [
        '检查视频转剧本的本地环境：ffmpeg、ffprobe、python（docx/xlsx）、装了 funasr 的解释器，并读写本插件设置。',
        '缺的依赖插件会自己装（ffmpeg 静态包放 %DSH_HOME%\\video-to-script\\bin，python-docx/openpyxl 建小 venv，FunASR 建 venv 装 torch CPU + funasr），装上以后各工具直接能用，不用手动 pip。',
        '第一次用、或任何一步报「找不到 ffmpeg / python / funasr」时先调它；install_asr 可以现在就装 FunASR（约 3-5GB），不装的话首次转写会自动装。',
      ].join(''),
      parameters: {
        type: 'object',
        properties: {
          settings: SETTINGS_SHAPE,
          install_asr: { type: 'boolean', description: 'true 时立刻装 FunASR 环境（约 3-5GB）。' },
          confirm: { type: 'boolean', description: 'autoInstallAsr 关掉时，装 FunASR 需要 confirm: true。' },
        },
      },
      timeoutMs: 90 * 60 * 1000,
      execute: (args) => doctor(args || {}),
    },
    {
      name: 'video_script_init',
      description: [
        '建一个视频转剧本项目：给一个视频文件夹（一集一个文件，按文件名自然排序）或单个视频文件，得到项目目录和集数计划。',
        '集数不设上限（85 集、200 集都行）；只想做一部分就用 only 选：only: "5-10" 或 "1,3,7" 或 "1-10,20-30"，选中的集保持原集号。',
        '单个视频要拆成多集时给 episodes（按时长均分）或 segments（给每段起止）。',
        '项目目录里会新建 <剧名>_分集文字稿/、<剧名>_分集剧本/、episodes/ 三个位置。同名项目已存在会直接复用。',
      ].join(''),
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '剧名，也是项目目录名。' },
          source: { type: 'string', description: '视频文件夹或视频文件的绝对路径。' },
          only: {
            type: 'string',
            description: '只做其中几集：\"5-10\"、\"1,3,7\"、\"1-10,20-30\"。不填就全做。集号按源文件自然排序后的顺序；选中的集保持原集号，不重新编号。',
          },
          episodes: { type: 'number', description: '单个视频要拆几集（按时长均分）；文件夹方式不用填。集数不设上限。' },
          segments: {
            type: 'array',
            description: '单个视频要按给定起止切时用：[{start:"00:00:00", end:"00:02:10"}]。',
            items: {
              type: 'object',
              properties: { start: { type: 'string' }, end: { type: 'string' } },
              required: ['start', 'end'],
            },
          },
          outputRoot: { type: 'string', description: '交付根目录，默认桌面\\视频转剧本。' },
        },
        required: ['name', 'source'],
      },
      timeoutMs: 10 * 60 * 1000,
      execute: (args) => init(args || {}, config),
    },
    {
      name: 'video_script_media',
      description: [
        '给指定集抽 16k 单声道音轨，并按场景切换（select=gt(scene,T)，不按固定秒数）抽关键帧。',
        '每张帧的文件名就是它在片中的时间码；文件存在 episodes/EPxx/frames/ 下。',
        '缺 ffmpeg 时会自动下载静态包（约 200MB），不用手动装。返回每集的时间码清单，之后用 read_image 逐帧看画面。',
      ].join(''),
      parameters: {
        type: 'object',
        properties: {
          project: PROJECT_PARAM,
          episodes: EPISODES_PARAM,
          threshold: { type: 'number', description: '场景切换阈值，默认取设置里的 0.22。' },
          force: { type: 'boolean', description: 'true 时重抽，不复用已有音轨。' },
        },
        
      },
      timeoutMs: 120 * 60 * 1000,
      execute: (args) => media(args || {}, config),
    },
    {
      name: 'video_script_transcribe',
      description: [
        '用 FunASR（Paraformer-Large + FSMN-VAD + CT-Punc）把音轨转成逐句文字，带每句起止时间码，写 transcript.json 和 <剧名>_分集文字稿\\第N集.txt。',
        'hotwords 传人名、地名、专有名词，能明显减少同音错字；会顺手存进设置。',
        '缺 FunASR 时首次调用会自动装（torch CPU + funasr，约 3-5GB，十分钟上下），装完接着转。已有转写默认复用，force: true 才重跑。',
      ].join(''),
      parameters: {
        type: 'object',
        properties: {
          project: PROJECT_PARAM,
          episodes: EPISODES_PARAM,
          hotwords: { type: 'array', items: { type: 'string' }, description: '热词表，全剧人名、地名、专有名词。' },
          force: { type: 'boolean', description: 'true 时重新转写。' },
          python: { type: 'string', description: '临时指定装好 funasr 的解释器。' },
        },
        
      },
      timeoutMs: 120 * 60 * 1000,
      execute: (args) => transcribeTool(args || {}, config),
    },
    {
      name: 'video_script_write',
      description: [
        '把一集的场次 JSON 校验成规范剧本，再写 <剧名>_分集剧本\\第N集.txt 和 episodes/EPxx/script.json。',
        '场次里可以用 beats 把动作和台词按画面顺序交替排；闪回插叙给 beat 加 flashback: true，会自动包【闪回】…【闪回结束】。',
        '校验不通过时先不落盘，返回要改的清单（场次号、时间码、人物标注、行动线代词、说话人是否在本场人物行里等）。',
        '行动线不要写他/她，不要写心理和气氛；台词一律来自转写原文，不许编。',
        '确认要按现状落盘时带 force: true。',
      ].join(''),
      parameters: {
        type: 'object',
        properties: {
          project: PROJECT_PARAM,
          episode: { type: 'number', description: '集号。' },
          script: SCRIPT_INPUT_SCHEMA,
          force: { type: 'boolean', description: 'true 时有 error 也写入。' },
        },
        required: ['episode', 'script'],
      },
      timeoutMs: 5 * 60 * 1000,
      execute: (args) => write(args || {}, config),
    },
    {
      name: 'video_script_export',
      description: [
        '把各集剧本汇总成交付物，命名跟成品对齐：',
        '<剧名>_<N>集台词文字稿.txt（合并纯台词）、<剧名>_<N>集剧本合集.docx（封面/剧情简介/主要人物/分集目录/正文）、<剧名>_剧集索引.xlsx（分集索引 + 台词全文两张表）、<剧名>_还原说明.docx（原料、流程、交付清单、误差提示）。',
        '不出 md。没有能生成 docx/xlsx 的 python 时自动建一个小 venv 装 python-docx 和 openpyxl。',
        'meta 可传 logline（一句话）、synopsis（剧情简介）、genre（类型）、cast；合集里的主要人物表按出场自动统计。',
      ].join(''),
      parameters: {
        type: 'object',
        properties: {
          project: PROJECT_PARAM,
          python: { type: 'string', description: '临时指定生成 docx/xlsx 的 python。' },
          meta: {
            type: 'object',
            description: '合集用的元信息，可省略。',
            properties: {
              logline: { type: 'string' },
              synopsis: { type: 'string' },
              genre: { type: 'string', description: '类型，如 悬疑、都市、战神。' },
              cast: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: { name: { type: 'string' }, note: { type: 'string' } },
                  required: ['name'],
                },
              },
            },
          },
        },
        
      },
      timeoutMs: 30 * 60 * 1000,
      execute: (args) => exportTool(args || {}, config),
    },
    {
      name: 'video_script_status',
      description: '查看项目进度：每集抽帧、转写、剧本各到哪一步，帧数和台词句数。接着干之前先看一眼。',
      parameters: {
        type: 'object',
        properties: { project: PROJECT_PARAM },
        
      },
      timeoutMs: 2 * 60 * 1000,
      execute: (args) => status(args || {}, config),
    },
    {
      name: 'video_script_projects',
      description: [
        '列出交付目录里已有的视频转剧本项目：剧名、集数、抽帧/转写/剧本进度、是否已导出、最近更新时间，最近更新的排第一。',
        '新会话、或者用户说「继续转写 / 写剧本 / 导出」但没给项目路径时，先调它；后续工具不带 project 参数就会用第一行那个项目。',
      ].join(''),
      parameters: {
        type: 'object',
        properties: {
          root: { type: 'string', description: '交付根目录，默认取设置里的 outputRoot（桌面\\视频转剧本）。' },
        },
      },
      timeoutMs: 2 * 60 * 1000,
      execute: (args) => projectsTool(args || {}, config),
    },
  ]

  for (const definition of tools) {
    const output = textResult()
    ctx.effect(() =>
      ctx.tools.register({
        name: definition.name,
        description: definition.description,
        parameters: definition.parameters,
        output,
        timeoutMs: definition.timeoutMs,
        isConcurrencySafe: () => false,
        execute: definition.execute,
      }),
    )
  }

  const skills = ctx.get('skills')
  const skill = skillContent()
  if (skills && skill) {
    try {
      ctx.effect(() =>
        skills.register({
          name: 'video-to-script',
          description: skill.description,
          whenToUse: skill.whenToUse,
          content: skill.content,
          source: 'runtime',
          resourceBase: { kind: 'directory', path: skill.dir },
          invocation: { modelInvocable: true, userInvocable: true },
        }),
      )
    } catch (error) {
      console.warn(`[video-to-script] 技能注册失败：${error && error.message ? error.message : error}`)
    }
  }
}
