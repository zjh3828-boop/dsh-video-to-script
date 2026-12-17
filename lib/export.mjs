import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { ensureDir, exists, formatClock, run } from './env.mjs'
import { deliverableNames, episodeDir, projectDirs, totalDuration, totalEpisodes } from './project.mjs'
import { readEpisodeScript, renderEpisodeScript } from './script.mjs'
import { renderEntry } from './asr.mjs'

/**
 * 导出层：只产出一个交付物 —— 剧本合集.docx（封面 + 剧情简介 + 主要人物 + 分集目录 + 正文 + 风险提示）。
 * 交给 python/render.py（python-docx）；不再产出 md / txt / xlsx / 还原说明。
 */

export function collectEpisodeScripts(project) {
  const result = []
  for (const episode of project.episodes) {
    const dir = episodeDir(project.root, episode.no, totalEpisodes(project))
    const script = readEpisodeScript(path.join(dir, 'script.json'))
    if (!script) continue
    const text = renderEpisodeScript(normalizeForRender(script), episode.no)
    result.push({ episode, script, text })
  }
  return result.sort((a, b) => a.episode.no - b.episode.no)
}

function normalizeForRender(script) {
  return {
    title: script.title || '',
    summary: script.summary || '',
    scenes: (script.scenes || []).map((scene) => ({
      time: scene.time || '夜',
      space: scene.space || '内',
      location: scene.location || '待补',
      start: Number(scene.start) || 0,
      end: Number(scene.end) || 0,
      flashback: Boolean(scene.flashback),
      screen: Boolean(scene.screen),
      characters: Array.isArray(scene.characters) ? scene.characters : [],
      beats: Array.isArray(scene.beats) ? scene.beats : [],
    })),
  }
}

function humanDuration(seconds) {
  const total = Math.round(Number(seconds) || 0)
  const hours = Math.floor(total / 3600)
  const minutes = Math.round((total % 3600) / 60)
  if (hours > 0) return `约 ${hours} 小时 ${String(minutes).padStart(2, '0')} 分`
  return `约 ${minutes} 分`
}

function clockLabel() {
  const now = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
}

/** 主要人物表：按出场集数排序，带首次/末次出场。 */
export function buildCastStats(project) {
  const map = new Map()
  for (const episode of project.episodes) {
    const dir = episodeDir(project.root, episode.no, totalEpisodes(project))
    const script = readEpisodeScript(path.join(dir, 'script.json'))
    if (!script) continue
    const names = new Set()
    for (const scene of Array.isArray(script.scenes) ? script.scenes : []) {
      for (const character of Array.isArray(scene.characters) ? scene.characters : []) {
        const name = String((character && character.name) || '').trim()
        if (name) names.add(name)
      }
    }
    for (const name of names) {
      const current = map.get(name) || { name, episodes: 0, first: episode.no, last: episode.no }
      current.episodes += 1
      current.first = Math.min(current.first, episode.no)
      current.last = Math.max(current.last, episode.no)
      map.set(name, current)
    }
  }
  const list = [...map.values()].sort((a, b) => b.episodes - a.episodes || a.first - b.first || a.name.localeCompare(b.name))
  // 只做一两集时没有「出场 2 集以上」的人物，退化成全列，免得人物表空着
  const recurring = list.filter((item) => item.episodes >= 2)
  return recurring.length ? recurring : list
}

export function buildBookSpec(project) {
  const collected = collectEpisodeScripts(project)
  const meta = project.meta || {}
  const episodes = collected.map(({ episode, script, text }) => {
    const scenes = Array.isArray(script.scenes) ? script.scenes : []
    const places = unique(scenes.map((scene) => String(scene.location || '').trim()).filter(Boolean))
    const people = unique(scenes.flatMap((scene) => (Array.isArray(scene.characters) ? scene.characters.map((item) => item.name) : [])))
    const lines = scenes.flatMap((scene, index) => (Array.isArray(scene.beats) ? scene.beats.filter((beat) => beat.type === 'line').map((beat) => ({
      ep: episode.no,
      scene: `${episode.no}-${index + 1}`,
      start: formatClock(Number(scene.start) || 0),
      end: formatClock(Number(scene.end) || 0),
      speaker: beat.speaker || '',
      kind: beat.kind || 'line',
      text: beat.text || '',
    })) : []))
    const lineChars = lines.reduce((total, line) => total + [...line.text].length, 0)
    const firstAction = scenes.flatMap((scene) => (Array.isArray(scene.beats) ? scene.beats.filter((beat) => beat.type === 'action') : [])).map((beat) => beat.text)[0] || ''
    const lastLine = lines.length ? lines[lines.length - 1].text : ''
    return {
      no: episode.no,
      title: script.title || episode.title || `第${episode.no}集`,
      scenes: scenes.length,
      places,
      people,
      summary: (script.summary || episode.summary || firstAction || '').slice(0, 200),
      hook: (script.hook || episode.hook || lastLine || '').slice(0, 200),
      lines: lines.length,
      lineChars,
      text,
      detail: lines,
    }
  })

  return {
    name: project.name,
    genre: String(meta.genre || ''),
    episodeCount: project.episodes.length,
    duration: humanDuration(totalDuration(project)),
    generatedAt: clockLabel(),
    logline: String(meta.logline || ''),
    synopsis: String(meta.synopsis || ''),
    cast: buildCastStats(project),
    episodes,
    lines: episodes.flatMap((episode) => episode.detail || []),
  }
}

function unique(list) {
  const seen = new Set()
  const out = []
  for (const item of list) {
    const key = String(item || '').trim()
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(key)
  }
  return out
}

/** 写唯一交付物：剧本合集.docx。 */
export async function exportProject({ project, python, renderScriptPath, signal, meta }) {
  if (meta && typeof meta === 'object') {
    project.meta = { ...(project.meta || {}), ...meta }
  }
  const dirs = projectDirs(project)
  const names = deliverableNames(project)
  ensureDir(dirs.root)

  const spec = buildBookSpec(project)
  if (!spec.episodes.length) {
    throw new Error('还没有任何一集的剧本，先点「开始」把剧本写完再导出。')
  }

  const workDir = ensureDir(path.join(dirs.root, 'work'))

  const script = renderScriptPath || renderEntry()
  if (!exists(script)) throw new Error(`缺少导出脚本：${script}`)
  if (!python) throw new Error('没有可用的 python（python-docx），docx 生成不了。先跑 video_script_doctor。')

  // 剧本合集.docx
  const specPath = path.join(workDir, 'book-spec.json')
  writeFileSync(specPath, `${JSON.stringify(spec, null, 2)}\n`, 'utf8')

  const bookPath = path.join(dirs.root, names.book)
  const { stdout, stderr } = await run(
    python,
    [script, '--spec', specPath, '--docx', bookPath],
    { timeoutMs: 20 * 60 * 1000, signal },
  )
  if (!exists(bookPath)) {
    throw new Error(`docx 没有生成：\n${String(stderr || stdout).split(/\r?\n/).slice(-8).join('\n')}`)
  }
  // 交付前自查：docx 能不能正常打开
  const verifyScript = [
    'import sys',
    'from docx import Document',
    'Document(sys.argv[1])',
    'print("ok")',
  ].join('\n')
  const verified = await run(python, ['-c', verifyScript, bookPath], { timeoutMs: 5 * 60 * 1000, signal, allowFailure: true })
  if (verified.code !== 0) {
    throw new Error(`docx 回读失败（文件可能损坏）：\n${String(verified.stderr || '').split(/\r?\n/).slice(-6).join('\n')}`)
  }

  project.exportedAt = new Date().toISOString()
  return { written: [bookPath], spec, names, stats: { episodes: spec.episodes.length, lines: spec.lines.length } }
}
