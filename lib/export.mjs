import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { ensureDir, exists, formatTime, run } from './env.mjs'
import { DELIVERABLES, episodeDir, projectDirs, totalEpisodes } from './project.mjs'
import { readEpisodeScript, renderEpisodeScript } from './script.mjs'
import { renderEntry } from './asr.mjs'

/**
 * 导出层：台词文字稿.txt、剧本合集.md/.docx、剧集索引.xlsx。
 * docx/xlsx 交给 python/render.py（python-docx + openpyxl），md 在这里直接拼。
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
    scenes: (script.scenes || []).map((scene) => ({
      time: scene.time || '夜',
      space: scene.space || '内',
      location: scene.location || '待补',
      start: Number(scene.start) || 0,
      end: Number(scene.end) || 0,
      flashback: Boolean(scene.flashback),
      screen: Boolean(scene.screen),
      characters: Array.isArray(scene.characters) ? scene.characters : [],
      actions: Array.isArray(scene.actions) ? scene.actions : [],
      lines: Array.isArray(scene.lines) ? scene.lines : [],
    })),
  }
}

export function buildBookSpec(project) {
  const collected = collectEpisodeScripts(project)
  const meta = project.meta || {}
  const episodes = collected.map(({ episode, script, text }) => {
    const scenes = Array.isArray(script.scenes) ? script.scenes : []
    const places = unique(scenes.map((scene) => String(scene.location || '').trim()).filter(Boolean))
    const people = unique(scenes.flatMap((scene) => (Array.isArray(scene.characters) ? scene.characters.map((item) => item.name) : [])))
    const lines = scenes.flatMap((scene, index) => (Array.isArray(scene.lines) ? scene.lines.map((line) => ({
      ep: episode.no,
      scene: `${episode.no}-${index + 1}`,
      time: `${formatTime(Number(scene.start) || 0)}-${formatTime(Number(scene.end) || 0)}`,
      speaker: line.speaker || '',
      kind: line.kind || 'line',
      text: line.text || '',
    })) : []))
    const lineChars = lines.reduce((total, line) => total + [...line.text].length, 0)
    const firstAction = scenes.flatMap((scene) => (Array.isArray(scene.actions) ? scene.actions : []))[0] || ''
    const lastLine = lines.length ? lines[lines.length - 1].text : ''
    return {
      no: episode.no,
      title: script.title || episode.title || `第${episode.no}集`,
      scenes: scenes.length,
      places,
      people,
      summary: (script.summary || episode.summary || firstAction || '').slice(0, 120),
      hook: (script.hook || episode.hook || lastLine || '').slice(0, 120),
      lines: lines.length,
      lineChars,
      text,
      detail: lines,
    }
  })

  const cast = Array.isArray(meta.cast) && meta.cast.length
    ? meta.cast.map((item) => (typeof item === 'string' ? { name: item, note: '' } : { name: String(item.name || ''), note: String(item.note || '') }))
    : buildCast(collected)

  return {
    name: project.name,
    logline: String(meta.logline || ''),
    synopsis: String(meta.synopsis || ''),
    cast,
    generatedAt: new Date().toISOString().slice(0, 10),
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

/** 没给人物表时，从各集人物行里凑：取第一次出现的标注当人物小传，后来补的标注用来填空。 */
function buildCast(collected) {
  const map = new Map()
  for (const { script } of collected) {
    for (const scene of Array.isArray(script.scenes) ? script.scenes : []) {
      for (const character of Array.isArray(scene.characters) ? scene.characters : []) {
        const name = String(character && character.name ? character.name : '').trim()
        if (!name) continue
        const note = String(character && character.note ? character.note : '').trim()
        const current = map.get(name)
        if (!current) map.set(name, { name, note })
        else if (!current.note && note) current.note = note
      }
    }
  }
  return [...map.values()]
}

export function buildBookMarkdown(spec) {
  const out = []
  out.push(`# ${spec.name}`)
  out.push('')
  out.push('## 剧情简介')
  out.push('')
  if (spec.logline) out.push(`一句话：${spec.logline}`)
  out.push('')
  if (spec.synopsis) out.push(spec.synopsis)
  else out.push(`共 ${spec.episodes.length} 集，由原视频逐集还原。`)
  out.push('')
  out.push('## 人物表')
  out.push('')
  if (spec.cast.length) {
    for (const person of spec.cast) out.push(`- ${person.name}${person.note ? `：${person.note}` : ''}`)
  } else {
    out.push('- 待补：可在 video_script_export 的 meta.cast 里补人物表')
  }
  out.push('')
  out.push('## 分集目录')
  out.push('')
  for (const episode of spec.episodes) {
    out.push(`第${episode.no}集　${episode.title}（${episode.scenes} 场・${episode.lines} 句・${episode.lineChars} 字）`)
  }
  out.push('')
  out.push('## 正文')
  out.push('')
  for (const episode of spec.episodes) {
    out.push(episode.text.trimEnd())
    out.push('')
  }
  out.push('')
  return out.join('\n')
}

/** 写全部交付物。 */
export async function exportProject({ project, python, renderScriptPath, signal, meta }) {
  if (meta && typeof meta === 'object') {
    project.meta = { ...(project.meta || {}), ...meta }
  }
  const dirs = projectDirs(project.root)
  ensureDir(dirs.root)
  const spec = buildBookSpec(project)
  if (!spec.episodes.length) {
    throw new Error('还没有任何一集的剧本（script.json），先跑 video_script_write。')
  }

  const written = []

  // 1. 台词文字稿.txt
  const linesPath = path.join(dirs.root, DELIVERABLES.lines)
  const lineChunks = []
  for (const episode of project.episodes) {
    const file = path.join(dirs.transcripts, `第${episode.no}集.txt`)
    if (!existsSync(file)) continue
    lineChunks.push(readFileSync(file, 'utf8').trimEnd())
  }
  if (lineChunks.length) {
    writeFileSync(linesPath, `${lineChunks.join('\n\n')}\n`, 'utf8')
    written.push(linesPath)
  }

  // 2. 剧本合集.md
  const mdPath = path.join(dirs.root, DELIVERABLES.bookMd)
  writeFileSync(mdPath, `${buildBookMarkdown(spec)}\n`, 'utf8')
  written.push(mdPath)

  // 3. 剧本合集.docx + 剧集索引.xlsx
  const script = renderScriptPath || renderEntry()
  if (!exists(script)) throw new Error(`缺少导出脚本：${script}`)
  if (!python) throw new Error('没有可用的 python，docx/xlsx 生成不了。先跑 video_script_doctor。')

  const specPath = path.join(dirs.root, 'work', 'book-spec.json')
  ensureDir(path.dirname(specPath))
  writeFileSync(specPath, `${JSON.stringify(spec, null, 2)}\n`, 'utf8')

  const docxPath = path.join(dirs.root, DELIVERABLES.bookDocx)
  const xlsxPath = path.join(dirs.root, DELIVERABLES.index)
  const { stdout, stderr } = await run(
    python,
    [script, '--spec', specPath, '--docx', docxPath, '--xlsx', xlsxPath],
    { timeoutMs: 20 * 60 * 1000, signal },
  )
  if (!exists(docxPath) || !exists(xlsxPath)) {
    throw new Error(`docx/xlsx 没有生成：\n${String(stderr || stdout).split(/\r?\n/).slice(-8).join('\n')}`)
  }
  written.push(docxPath, xlsxPath)

  project.exportedAt = new Date().toISOString()
  return { written, spec, stats: { episodes: spec.episodes.length, lines: spec.lines.length } }
}
