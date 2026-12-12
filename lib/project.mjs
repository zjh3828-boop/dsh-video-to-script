import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { ensureDir, exists, episodeId, formatTime, parseTime } from './env.mjs'
import { listVideoFiles, naturalCompare, probe } from './media.mjs'

/**
 * 项目层：一个视频 = 一个项目目录，project.json 记录集数、每集的视频来源与起止时间、交付状态。
 * 交付命名跟成品对齐：
 *   <剧名>_分集文字稿\第N集.txt
 *   <剧名>_分集剧本\第N集.txt
 *   <剧名>_<N>集台词文字稿.txt
 *   <剧名>_<N>集剧本合集.docx
 *   <剧名>_剧集索引.xlsx
 *   <剧名>_还原说明.docx
 */

export function deliverableNames(project) {
  const name = String((project && project.name) || '未命名剧集')
  const count = Array.isArray(project && project.episodes) ? project.episodes.length : 0
  const suffix = count > 0 ? `${count}集` : '全'
  return {
    transcriptsDir: `${name}_分集文字稿`,
    scriptsDir: `${name}_分集剧本`,
    lines: `${name}_${suffix}台词文字稿.txt`,
    book: `${name}_${suffix}剧本合集.docx`,
    index: `${name}_剧集索引.xlsx`,
    notes: `${name}_还原说明.docx`,
  }
}

export function projectDirs(project) {
  const root = project.root
  const names = deliverableNames(project)
  return {
    root,
    names,
    projectFile: path.join(root, 'project.json'),
    episodes: path.join(root, 'episodes'),
    work: path.join(root, 'work'),
    transcripts: path.join(root, names.transcriptsDir),
    scripts: path.join(root, names.scriptsDir),
  }
}

export function episodeDir(root, no, total) {
  return path.join(root, 'episodes', episodeId(no, total))
}

export function sanitizeName(name, fallback = '未命名剧集') {
  const cleaned = String(name || '')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, '')
    .trim()
  return cleaned || fallback
}

/**
 * 规划集数：
 * - 给文件夹：按文件名自然排序，一个视频一集；
 * - 给单个视频 + 集数：按时长均分；
 * - 给单个视频 + segments：按给定起止切；
 * - 给单个视频且不给集数：整条当一集。
 */
export function planEpisodes({ sourcePath, files = [], episodeCount = 0, segments = [], duration = 0 }) {
  if (Array.isArray(segments) && segments.length) {
    return segments.map((segment, index) => {
      const start = parseTime(segment.start)
      const end = parseTime(segment.end)
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
        throw new Error(`第 ${index + 1} 段起止时间不合法：${JSON.stringify(segment)}`)
      }
      return { no: index + 1, video: sourcePath, start, duration: end - start }
    })
  }

  if (files.length) {
    return files
      .slice()
      .sort((a, b) => naturalCompare(path.basename(a), path.basename(b)))
      .map((file, index) => ({ no: index + 1, video: file, start: 0, duration: 0 }))
  }

  if (episodeCount > 1) {
    if (!(duration > 0)) throw new Error('单个视频要按时长均分，必须先拿到视频时长。')
    const each = duration / episodeCount
    return Array.from({ length: episodeCount }, (_, index) => ({
      no: index + 1,
      video: sourcePath,
      start: Math.round(index * each * 1000) / 1000,
      duration: Math.round(each * 1000) / 1000,
    }))
  }

  return [{ no: 1, video: sourcePath, start: 0, duration: duration || 0 }]
}

function isDirectory(target) {
  try {
    return exists(target) && statSync(target).isDirectory()
  } catch {
    return false
  }
}

/**
 * 选集写法：
 *   5          第 5 集
 *   "5-10"     第 5 到第 10 集
 *   "1,3,7"    第 1、3、7 集
 *   "1-10,20-30"、数组 [5, 9] 也认
 * 返回去重升序的集号数组；null / 空表示全做。
 */
export function parseEpisodeSelection(input, total = 0) {
  if (input == null) return null
  if (typeof input === 'string' && !input.trim()) return null
  if (typeof input === 'string' && input.trim().toLowerCase() === 'all') return null
  if (typeof input === 'number') {
    const one = Math.round(input)
    if (!Number.isFinite(one) || one < 1) throw new Error(`选集里没有有效的集号：${input}`)
    return [one]
  }

  const numbers = []
  const expand = (text) => {
    for (const raw of String(text).split(/[,，、;；\s]+/).filter(Boolean)) {
      const range = raw.match(/^(\d+)\s*[-~～到至]\s*(\d+)$/)
      if (range) {
        const a = Number(range[1])
        const b = Number(range[2])
        const low = Math.min(a, b)
        const high = Math.max(a, b)
        if (high - low > 5000) throw new Error(`选集区间太大：${raw}`)
        for (let value = low; value <= high; value += 1) numbers.push(value)
        continue
      }
      if (/^\d+$/.test(raw)) {
        numbers.push(Number(raw))
        continue
      }
      throw new Error(`选集写法看不懂：${raw}（用 5、5-10、1-10,20-30 这种）`)
    }
  }

  if (Array.isArray(input)) {
    for (const item of input) {
      if (typeof item === 'number') numbers.push(Math.round(item))
      else if (typeof item === 'string') expand(item)
      else throw new Error('选集数组里只能是集号或 "5-10" 这样的字符串')
    }
  } else if (typeof input === 'string') {
    expand(input)
  } else {
    return null
  }

  const unique = [...new Set(numbers.filter((value) => Number.isFinite(value) && value > 0))].sort((a, b) => a - b)
  if (!unique.length) throw new Error(`选集里没有有效的集号：${JSON.stringify(input)}`)
  if (total > 0) {
    const max = unique[unique.length - 1]
    if (max > total) throw new Error(`选集里有第 ${max} 集，但源只有 ${total} 集。`)
  }
  return unique
}

/**
 * 建项目。只做选中的集时，集号保持源顺序（不做 1..N 重编号），
 * 这样第 65 集仍然叫第 65 集，跟源文件对得上。
 */
export async function createProject({ name, sourcePath, outputRoot, ffprobe, episodeCount = 0, segments = [], only = null, signal }) {
  const safeName = sanitizeName(name)
  const root = path.join(outputRoot, safeName)
  ensureDir(root)

  const isDir = isDirectory(sourcePath)
  const files = isDir ? listVideoFiles(sourcePath) : []
  if (isDir && !files.length) throw new Error(`这个目录里没有视频文件：${sourcePath}`)
  const single = isDir ? null : sourcePath
  if (!isDir && !exists(single)) throw new Error(`找不到视频：${single}`)

  let duration = 0
  if (single && ffprobe) {
    const info = await probe(ffprobe, single, { signal })
    duration = info.duration
  }

  const planned = planEpisodes({ sourcePath: single, files, episodeCount, segments, duration })
  if (!planned.length) throw new Error('没有可处理的视频。')

  const selection = parseEpisodeSelection(only, planned.length)
  const chosen = selection ? planned.filter((item) => selection.includes(item.no)) : planned
  if (!chosen.length) throw new Error(`选集 ${JSON.stringify(only)} 没有命中任何一集（源共 ${planned.length} 集）。`)

  for (const item of chosen) {
    if (!(item.duration > 0) && ffprobe) {
      const info = await probe(ffprobe, item.video, { signal })
      item.duration = info.duration
    }
  }

  const now = new Date().toISOString()
  const project = {
    version: 1,
    name: safeName,
    root,
    createdAt: now,
    updatedAt: now,
    source: {
      path: path.resolve(sourcePath),
      kind: files.length ? 'folder' : 'file',
      duration: Math.round(duration * 1000) / 1000,
    },
    meta: { logline: '', synopsis: '', genre: '', cast: [] },
    episodes: chosen.map((item) => ({
      no: item.no,
      title: '',
      video: item.video,
      start: item.start,
      duration: Math.round(Number(item.duration) * 1000) / 1000,
      summary: '',
      hook: '',
      frames: 0,
      lines: 0,
    })),
  }
  const dirs = projectDirs(project)
  ensureDir(dirs.episodes)
  ensureDir(dirs.transcripts)
  ensureDir(dirs.scripts)
  saveProject(project)
  return project
}

export function saveProject(project) {
  const dirs = projectDirs(project)
  ensureDir(dirs.root)
  project.updatedAt = new Date().toISOString()
  writeFileSync(dirs.projectFile, `${JSON.stringify(project, null, 2)}\n`, 'utf8')
  return project
}

export function loadProject(projectPath) {
  const target = path.resolve(String(projectPath || ''))
  const direct = exists(target) && target.endsWith('.json') ? target : path.join(target, 'project.json')
  if (!exists(direct)) {
    throw new Error(`不是一个项目目录（缺少 project.json）：${target}。先用 video_script_init 建项目。`)
  }
  const project = JSON.parse(readFileSync(direct, 'utf8'))
  project.root = path.dirname(direct)
  return project
}

export function findEpisode(project, no) {
  const episode = project.episodes.find((item) => Number(item.no) === Number(no))
  if (!episode) throw new Error(`项目里没有第 ${no} 集（共 ${project.episodes.length} 集）。`)
  return episode
}

export function totalEpisodes(project) {
  return project.episodes.length
}

export function totalDuration(project) {
  return project.episodes.reduce((sum, episode) => sum + (Number(episode.duration) || 0), 0)
}

/** 读某集磁盘状态：抽帧、音轨、转写、剧本各到哪一步。 */
export function episodeState(project, episode) {
  const dirs = projectDirs(project)
  const dir = episodeDir(project.root, episode.no, totalEpisodes(project))
  const frameIndex = path.join(dir, 'frames', 'index.json')
  const audio = path.join(dir, 'audio.wav')
  const transcript = path.join(dir, 'transcript.json')
  const script = path.join(dir, 'script.json')
  const txt = path.join(dirs.scripts, `第${episode.no}集.txt`)
  const frameCount = readFrameCount(frameIndex)
  const lines = readSentenceCount(transcript)
  return {
    no: episode.no,
    dir,
    media: exists(audio) && frameCount > 0 ? 'done' : frameCount > 0 ? 'partial' : 'todo',
    asr: exists(transcript) ? 'done' : 'todo',
    script: exists(script) && exists(txt) ? 'done' : 'todo',
    frames: frameCount,
    lines,
    audio: exists(audio),
    transcript: exists(transcript),
    text: exists(txt),
  }
}

function readFrameCount(file) {
  if (!exists(file)) return 0
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    return Array.isArray(data.frames) ? data.frames.length : 0
  } catch {
    return 0
  }
}

function readSentenceCount(file) {
  if (!exists(file)) return 0
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    return Array.isArray(data.sentences) ? data.sentences.length : 0
  } catch {
    return 0
  }
}

export function describeRange(episode) {
  const start = episode.start + 0
  return `${formatTime(start)} → ${formatTime(start + episode.duration)}`
}

/** 交付根目录里怎么找项目：扫一层子目录里的 project.json。 */
export function listProjectDirs(root) {
  const out = []
  if (!exists(root)) return out
  let entries = []
  try {
    entries = readdirSync(root, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const dir = path.join(root, entry.name)
    if (exists(path.join(dir, 'project.json'))) out.push(dir)
  }
  return out
}
