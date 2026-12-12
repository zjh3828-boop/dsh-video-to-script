import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureDir, exists, formatClock, run } from './env.mjs'
import { projectDirs, totalEpisodes } from './project.mjs'

/**
 * 语音层：调 python/asr_funasr.py 跑 FunASR（Paraformer-Large + FSMN-VAD + CT-Punc），
 * 拿句级时间戳，写 transcript.json 和分集文字稿。
 */

export function moduleRoot() {
  return path.dirname(path.dirname(fileURLToPath(import.meta.url)))
}

export function asrEntry() {
  return path.join(moduleRoot(), 'python', 'asr_funasr.py')
}

export function renderEntry() {
  return path.join(moduleRoot(), 'python', 'render.py')
}

/** 跑一次转写。返回 { sentences: [{i,start,end,text}], backend } */
export async function transcribe({ python, audioFile, outFile, settings, signal, status }) {
  const script = asrEntry()
  if (!exists(script)) throw new Error(`缺少 ASR 脚本：${script}`)
  if (!exists(audioFile)) throw new Error(`没有音轨文件：${audioFile}`)

  const hotwords = Array.isArray(settings.hotwords) ? settings.hotwords.filter(Boolean) : []
  const args = [
    script,
    '--audio', audioFile,
    '--out', outFile,
    '--model', String(settings.asrModel || 'paraformer-zh'),
    '--vad', String(settings.vadModel || 'fsmn-vad'),
    '--punc', String(settings.puncModel || 'ct-punc'),
    '--device', String(settings.asrDevice || 'cpu'),
  ]
  if (hotwords.length) args.push('--hotwords', hotwords.join(' '))

  if (typeof status === 'function') status(`转写 ${path.basename(audioFile)}（首次运行会下载模型）`)

  const { stdout, stderr } = await run(python, args, {
    timeoutMs: Number(settings.asrTimeoutMs) || 30 * 60 * 1000,
    signal,
    env: { PYTHONUNBUFFERED: '1' },
  })

  let data = null
  try {
    data = JSON.parse(readFileSync(outFile, 'utf8'))
  } catch (error) {
    const tail = [stdout, stderr].filter(Boolean).join('\n').trim().split(/\r?\n/).slice(-8).join('\n')
    throw new Error(`转写结果读不出来：${outFile}${tail ? `\n${tail}` : ''}`)
  }

  const sentences = normalizeSentences(data && (data.sentences || data.sentence_info || data))
  if (!sentences.length) {
    throw new Error(`没转出任何句子，检查音轨或模型配置。\n${String(stderr || '').split(/\r?\n/).slice(-6).join('\n')}`)
  }
  const payload = {
    version: 1,
    backend: (data && data.backend) || 'funasr',
    model: (data && data.model) || String(settings.asrModel || 'paraformer-zh'),
    generatedAt: new Date().toISOString(),
    audio: path.basename(audioFile),
    sentences,
    text: sentences.map((item) => item.text).join(''),
  }
  writeFileSync(outFile, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  return payload
}

const SPLIT_MARKS = '，,、。！？!?…；;'

function round3(value) {
  return Math.round(value * 1000) / 1000
}

/** 长句按标点再切细，时间按字数比例分配；FunASR 有时会把好几句合成一句。 */
export function splitSentence(text, start, end) {
  const trimmed = String(text || '').trim()
  if (!trimmed) return []
  const parts = []
  let buffer = ''
  for (const char of trimmed) {
    buffer += char
    if (SPLIT_MARKS.includes(char)) {
      parts.push(buffer)
      buffer = ''
    }
  }
  if (buffer.trim()) parts.push(buffer)

  const cleaned = []
  for (const part of parts) {
    const value = part.trim()
    if (!value) continue
    // 只有标点的碎片并回前一句
    if (/^[\p{P}\p{S}]+$/u.test(value) && cleaned.length) cleaned[cleaned.length - 1] += value
    else cleaned.push(value)
  }
  if (cleaned.length <= 1) return [{ start: round3(start), end: round3(end), text: trimmed }]

  const totalChars = cleaned.reduce((sum, part) => sum + [...part].length, 0) || 1
  const span = Math.max(0, end - start)
  let cursor = start
  return cleaned.map((part, index) => {
    const begin = cursor
    const finish = index === cleaned.length - 1 ? end : cursor + (([...part].length / totalChars) * span)
    cursor = finish
    return { start: round3(begin), end: round3(Math.max(finish, begin)), text: part }
  })
}

export function normalizeSentences(input) {
  const list = Array.isArray(input) ? input : []
  const sentences = []
  for (const item of list) {
    if (!item) continue
    const text = String(item.text != null ? item.text : item.sentence || '').replace(/\s+/g, ' ').trim()
    if (!text) continue
    const start = Number(item.start != null ? item.start : item.start_time) || 0
    const end = Number(item.end != null ? item.end : item.end_time) || start
    for (const piece of splitSentence(text, start, Math.max(end, start))) {
      sentences.push({ i: sentences.length, start: piece.start, end: piece.end, text: piece.text })
    }
  }
  return sentences
}

/** 分集文字稿：纯台词 + 每句起止时间码，格式跟成品一致 */
export function renderTranscriptTxt(no, sentences) {
  const lines = [
    `第${no}集　台词文字稿`,
    '（语音自动转写，时间戳为该句起止）',
    '==================================',
  ]
  for (const sentence of sentences) {
    lines.push(`[${formatClock(sentence.start)}-${formatClock(sentence.end)}] ${sentence.text}`)
  }
  return `${lines.join('\n')}\n`
}

export function writeTranscriptTxt(project, episode, sentences) {
  const dirs = projectDirs(project)
  ensureDir(dirs.transcripts)
  const file = path.join(dirs.transcripts, `第${episode.no}集.txt`)
  writeFileSync(file, renderTranscriptTxt(episode.no, sentences), 'utf8')
  return file
}

export function episodePaths(project, episode) {
  const dirs = projectDirs(project)
  const width = totalEpisodes(project) >= 100 ? 3 : 2
  const id = `EP${String(episode.no).padStart(width, '0')}`
  const dir = path.join(project.root, 'episodes', id)
  return {
    dir,
    audio: path.join(dir, 'audio.wav'),
    frames: path.join(dir, 'frames'),
    frameIndex: path.join(dir, 'frames', 'index.json'),
    transcript: path.join(dir, 'transcript.json'),
    script: path.join(dir, 'script.json'),
    lines: path.join(dirs.transcripts, `第${episode.no}集.txt`),
    scriptText: path.join(dirs.scripts, `第${episode.no}集.txt`),
  }
}

/** 读一集的转写（没有就返回 null） */
export function readTranscript(project, episode) {
  const file = episodePaths(project, episode).transcript
  if (!existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}
