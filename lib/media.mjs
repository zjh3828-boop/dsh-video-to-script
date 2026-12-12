import { readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { ensureDir, exists, formatTime, formatTimeFile, run } from './env.mjs'

/**
 * 媒体层：ffprobe 读取时长、ffmpeg 抽 16k 单声道 wav、按场景切换抽关键帧。
 * 抽帧不按固定秒数，用 select='gt(scene,T)' 做场景变化检测；检出的镜头不足下限时按均匀间隔补帧。
 */

const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.mov', '.avi', '.flv', '.wmv', '.ts', '.m4v', '.webm', '.mpg', '.mpeg'])

/** 两个切点间隔小于这个秒数就算同一次切换（闪白、甩镜、抽帧特效）。 */
export const MIN_FRAME_GAP = 0.35

export function isVideoFile(file) {
  return VIDEO_EXTS.has(path.extname(file).toLowerCase())
}

/** 目录里按「第1集、第2集…第10集」的自然顺序列出视频文件。 */
export function listVideoFiles(dir) {
  const entries = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && isVideoFile(entry.name))
    .map((entry) => path.join(dir, entry.name))
  return entries.sort((a, b) => naturalCompare(path.basename(a), path.basename(b)))
}

export function naturalCompare(a, b) {
  const chunk = (text) => String(text).match(/\d+|\D+/g) || []
  const left = chunk(a)
  const right = chunk(b)
  const length = Math.max(left.length, right.length)
  for (let i = 0; i < length; i += 1) {
    const x = left[i]
    const y = right[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    const nx = Number(x)
    const ny = Number(y)
    if (Number.isFinite(nx) && Number.isFinite(ny) && /^\d+$/.test(x) && /^\d+$/.test(y)) {
      if (nx !== ny) return nx - ny
      continue
    }
    if (x !== y) return x < y ? -1 : 1
  }
  return 0
}

export async function probe(ffprobe, file, options = {}) {
  if (!ffprobe) throw new Error('没有找到 ffprobe，先运行 video_script_doctor 检查环境。')
  const { stdout } = await run(
    ffprobe,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
    { timeoutMs: 120000, signal: options.signal },
  )
  const data = JSON.parse(stdout || '{}')
  const stream = (data.streams || []).find((item) => item.codec_type === 'video') || {}
  const duration = Number(data.format && data.format.duration) || Number(stream.duration) || 0
  const width = Number(stream.width) || 0
  const height = Number(stream.height) || 0
  return {
    file,
    duration,
    width,
    height,
    size: Number(data.format && data.format.size) || safeSize(file),
    videoCodec: stream.codec_name || null,
    hasAudio: (data.streams || []).some((item) => item.codec_type === 'audio'),
    fps: parseFps(stream.avg_frame_rate || stream.r_frame_rate),
  }
}

function parseFps(value) {
  if (!value || typeof value !== 'string') return null
  const [num, den] = value.split('/').map(Number)
  if (!den) return null
  return Math.round((num / den) * 100) / 100
}

function safeSize(file) {
  try {
    return statSync(file).size
  } catch {
    return 0
  }
}

/** 抽 16k 单声道 wav（给 FunASR 用）。 */
export async function extractAudio({ ffmpeg, video, out, start, duration, signal }) {
  ensureDir(path.dirname(out))
  const args = ['-hide_banner', '-nostdin', '-y']
  if (Number.isFinite(start) && start > 0) args.push('-ss', String(start))
  args.push('-i', video)
  if (Number.isFinite(duration) && duration > 0) args.push('-t', String(duration))
  args.push('-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', out)
  await run(ffmpeg, args, { timeoutMs: 60 * 60 * 1000, signal })
  if (!exists(out)) throw new Error(`音轨没有生成：${out}`)
  return { file: out, bytes: safeSize(out) }
}

function scaleFilter(maxEdge) {
  // 末尾的 format=yuvj420p 是给 jpg 用的：新版 ffmpeg 的 mjpeg 编码器拒绝非全范围 YUV，
  // 不加会直接 “Could not open encoder before EOF”。
  return `scale='min(${maxEdge},iw)':'min(${maxEdge},ih)':force_original_aspect_ratio=decrease,format=yuvj420p`
}

/**
 * 场景切换抽帧。返回 { frames: [{file, seconds, time}], detected, filled, pruned }
 * 时间码来自 showinfo 的 pts_time，不按固定秒数抽样。
 */
export async function extractFrames({ ffmpeg, video, dir, threshold = 0.22, minFrames = 8, maxFrames = 18, maxEdge = 800, minGap = MIN_FRAME_GAP, start = 0, duration, signal }) {
  ensureDir(dir)
  for (const name of readdirSync(dir)) {
    if (/\.(jpg|jpeg|png)$/i.test(name)) rmSync(path.join(dir, name), { force: true })
  }

  const pattern = path.join(dir, 'frame_%05d.jpg')
  const vf = `select='gt(scene,${threshold})',showinfo,${scaleFilter(maxEdge)}`
  const base = ['-hide_banner', '-nostdin', '-y']
  if (start > 0) base.push('-ss', String(start))
  const input = ['-i', video]
  const tail = []
  if (Number.isFinite(duration) && duration > 0) tail.push('-t', String(duration))
  // 上限多取一些，最后按 maxFrames 均匀裁剪，锚点保留首尾
  const frameCap = Math.min(600, Math.max(120, maxFrames * 20))
  tail.push('-an', '-frames:v', String(frameCap), '-q:v', '3', pattern)

  let stderr = ''
  try {
    const result = await run(ffmpeg, [...base, ...input, '-vf', vf, '-fps_mode', 'vfr', ...tail], {
      timeoutMs: 60 * 60 * 1000,
      signal,
    })
    stderr = result.stderr
  } catch (error) {
    if (!/fps_mode|Unrecognized option|Option not found/i.test(String(error && error.message))) throw error
    const result = await run(ffmpeg, [...base, ...input, '-vf', vf, '-vsync', 'vfr', ...tail], {
      timeoutMs: 60 * 60 * 1000,
      signal,
    })
    stderr = result.stderr
  }

  const detectedTimes = parseShowinfoTimes(stderr)
  const files = readdirSync(dir)
    .filter((name) => /^frame_\d+\.jpg$/i.test(name))
    .sort((a, b) => naturalCompare(a, b))
    .map((name) => path.join(dir, name))

  let frames = []
  if (files.length && files.length === detectedTimes.length) {
    frames = files.map((file, index) => ({ file, seconds: start + detectedTimes[index] }))
  } else if (files.length) {
    // showinfo 行与文件对不上时（少见），按序号均分整段时长，避免帧与时间码错位
    const span = Number.isFinite(duration) && duration > 0 ? duration : 0
    frames = files.map((file, index) => ({
      file,
      seconds: start + (span ? (span * index) / Math.max(1, files.length) : index * 3),
    }))
  }

  const detected = frames.length

  // 相邻切点太近（闪白、抽帧特效、甩镜）会白占名额，先合并再按上限裁剪
  const gap = Number.isFinite(minGap) && minGap >= 0 ? minGap : MIN_FRAME_GAP
  const unique = dedupeCloseFrames(frames.slice().sort((a, b) => a.seconds - b.seconds), gap)
  const merged = Math.max(0, detected - unique.length)
  if (merged) {
    const keepSet = new Set(unique.map((frame) => frame.file))
    for (const frame of frames) if (!keepSet.has(frame.file)) rmSync(frame.file, { force: true })
    frames = unique
  }

  if (frames.length > maxFrames) {
    const keep = pickEvenly(frames, maxFrames)
    const keepSet = new Set(keep.map((frame) => frame.file))
    for (const frame of frames) if (!keepSet.has(frame.file)) rmSync(frame.file, { force: true })
    frames = keep
  }

  let filled = 0
  if (frames.length < minFrames) {
    const span = Number.isFinite(duration) && duration > 0
      ? duration
      : (frames.length ? frames[frames.length - 1].seconds - start + 3 : 0)
    if (span > 0) {
      const wanted = []
      for (let index = 0; index < minFrames; index += 1) {
        wanted.push(start + (span * (index + 0.5)) / minFrames)
      }
      // 去重半径跟着补帧间隔走：短片子半秒就够，长片子放宽到 0.5 秒
      const tolerance = Math.max(0.15, Math.min(0.5, (span / Math.max(1, minFrames)) * 0.5))
      for (const seconds of wanted) {
        if (frames.length >= minFrames) break
        if (frames.some((frame) => Math.abs(frame.seconds - seconds) < tolerance)) continue
        const file = path.join(dir, `${formatTimeFile(seconds)}.jpg`)
        try {
          await extractFrameAt({ ffmpeg, video, seconds, out: file, maxEdge, signal })
          frames.push({ file, seconds })
          filled += 1
        } catch {
          /* 单帧补抽失败不致命 */
        }
      }
      frames.sort((a, b) => a.seconds - b.seconds)
    }
  }

  const renamed = []
  for (const frame of frames) {
    const target = path.join(dir, `${formatTimeFile(frame.seconds)}.jpg`)
    let file = frame.file
    if (path.basename(file) !== path.basename(target)) {
      if (exists(target)) rmSync(target, { force: true })
      renameSync(file, target)
      file = target
    }
    renamed.push({ file, seconds: Math.round(frame.seconds * 1000) / 1000, time: formatTime(frame.seconds) })
  }

  const index = renamed.map((frame, position) => ({
    i: position,
    file: path.relative(dir, frame.file).split(path.sep).join('/'),
    time: frame.time,
    seconds: frame.seconds,
  }))
  writeFileSync(path.join(dir, 'index.json'), `${JSON.stringify({ frames: index, threshold, detected, filled }, null, 2)}\n`, 'utf8')

  return { dir, frames: index, detected, filled, merged, pruned: Math.max(0, detected - renamed.length) }
}

/** 抽单帧。 */
export async function extractFrameAt({ ffmpeg, video, seconds, out, maxEdge = 800, signal }) {
  ensureDir(path.dirname(out))
  await run(
    ffmpeg,
    [
      '-hide_banner', '-nostdin', '-y',
      '-ss', String(Math.max(0, seconds)),
      '-i', video,
      '-frames:v', '1',
      '-vf', scaleFilter(maxEdge),
      '-q:v', '3',
      out,
    ],
    { timeoutMs: 120000, signal },
  )
  return { file: out, seconds }
}

/** 从 showinfo 的 stderr 里按出现顺序取 pts_time。 */
export function parseShowinfoTimes(stderr) {
  return [...String(stderr || '').matchAll(/pts_time:\s*(-?[0-9]+(?:\.[0-9]+)?)/g)]
    .map((match) => Number(match[1]))
    .filter((value) => Number.isFinite(value) && value >= 0)
}

/** 相邻两步以内的帧视为同一个切点，只留第一张。 */
export function dedupeCloseFrames(frames, minGap = MIN_FRAME_GAP) {
  const out = []
  for (const frame of frames) {
    const last = out[out.length - 1]
    if (last && frame.seconds - last.seconds < minGap) continue
    out.push(frame)
  }
  return out
}

/** 均分挑 n 个，始终保留首尾。 */
export function pickEvenly(items, n) {
  if (items.length <= n) return items.slice()
  if (n <= 0) return []
  if (n === 1) return [items[0]]
  const picked = []
  for (let index = 0; index < n; index += 1) {
    const position = Math.round((index * (items.length - 1)) / (n - 1))
    const item = items[position]
    if (!picked.includes(item)) picked.push(item)
  }
  let cursor = 0
  while (picked.length < n && cursor < items.length) {
    if (!picked.includes(items[cursor])) picked.push(items[cursor])
    cursor += 1
  }
  return picked.sort((a, b) => items.indexOf(a) - items.indexOf(b))
}
