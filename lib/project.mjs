import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { ensureDir, exists, episodeId, formatTime, parseTime } from './env.mjs'
import { listVideoFiles, naturalCompare, probe } from './media.mjs'

/**
 * 项目层：一个视频 = 一个项目目录，project.json 记录集数、每集的视频来源与起止时间、交付状态。
 * 交付目录沿用提示词里的结构：分集文字稿/第N集.txt、分集剧本/第N集.txt、台词文字稿.txt、剧本合集.docx/md、剧集索引.xlsx。
 */

export const DELIVERABLES = {
  transcripts: '分集文字稿',
  scripts: '分集剧本',
  lines: '台词文字稿.txt',
  bookDocx: '剧本合集.docx',
  bookMd: '剧本合集.md',
  index: '剧集索引.xlsx',
}

export function sanitizeName(name, fallback = '未命名剧集') {
  const cleaned = String(name || '')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, '')
    .trim()
  return cleaned || fallback
}

export function projectDirs(root) {
  return {
    root,
    projectFile: path.join(root, 'project.json'),
    episodes: path.join(root, 'episodes'),
    work: path.join(root, 'work'),
    transcripts: path.join(root, DELIVERABLES.transcripts),
    scripts: path.join(root, DELIVERABLES.scripts),
  }
}

export function episodeDir(root, no, total) {
  return path.join(root, 'episodes', episodeId(no, total))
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

/** 建项目。返回 project 对象。 */
export async function createProject({ name, sourcePath, outputRoot, ffprobe, episodeCount = 0, segments = [], signal }) {
  const root = path.join(outputRoot, sanitizeName(name))
  const dirs = projectDirs(root)
  ensureDir(dirs.episodes)
  ensureDir(dirs.transcripts)
  ensureDir(dirs.scripts)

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

  for (const item of planned) {
    if (!(item.duration > 0) && ffprobe) {
      const info = await probe(ffprobe, item.video, { signal })
      item.duration = info.duration
    }
  }

  const now = new Date().toISOString()
  const project = {
    version: 1,
    name: sanitizeName(name),
    root,
    createdAt: now,
    updatedAt: now,
    source: {
      path: path.resolve(sourcePath),
      kind: files.length ? 'folder' : 'file',
      duration: Math.round(duration * 1000) / 1000,
    },
    meta: { logline: '', synopsis: '', cast: [] },
    episodes: planned.map((item) => ({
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
  saveProject(project)
  return project
}

function isDirectory(target) {
  try {
    return exists(target) && statSync(target).isDirectory()
  } catch {
    return false
  }
}

export function saveProject(project) {
  const dirs = projectDirs(project.root)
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

/** 读某集磁盘状态：抽帧、音轨、转写、剧本各到哪一步。 */
export function episodeState(project, episode) {
  const dir = episodeDir(project.root, episode.no, totalEpisodes(project))
  const frameIndex = path.join(dir, 'frames', 'index.json')
  const audio = path.join(dir, 'audio.wav')
  const transcript = path.join(dir, 'transcript.json')
  const script = path.join(dir, 'script.json')
  const txt = path.join(projectDirs(project.root).scripts, `第${episode.no}集.txt`)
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
