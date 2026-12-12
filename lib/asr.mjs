import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureDir, exists, formatTime, run } from './env.mjs'
import { DELIVERABLES, projectDirs, totalEpisodes } from './project.mjs'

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

/** 跑一次转写。返回 { sentences: [{i,start,end,text}], backend, raw } */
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

export function normalizeSentences(input) {
  const list = Array.isArray(input) ? input : []
  const sentences = []
  for (const item of list) {
    if (!item) continue
    const text = String(item.text != null ? item.text : item.sentence || '').replace(/\s+/g, ' ').trim()
    if (!text) continue
    const start = Number(item.start != null ? item.start : item.start_time) || 0
    const end = Number(item.end != null ? item.end : item.end_time) || start
    sentences.push({
      i: sentences.length,
      start: Math.round(start * 1000) / 1000,
      end: Math.round(Math.max(end, start) * 1000) / 1000,
      text,
    })
  }
  return sentences
}

/** 分集文字稿：纯台词 + 每句起止时间码。 */
export function renderTranscriptTxt(no, sentences, options = {}) {
  const lines = [`第${no}集`]
  if (options.title) lines.push(String(options.title))
  lines.push('')
  for (const sentence of sentences) {
    lines.push(`[${formatTime(sentence.start)} - ${formatTime(sentence.end)}] ${sentence.text}`)
  }
  lines.push('')
  return lines.join('\n')
}

export function writeTranscriptTxt(project, episode, sentences) {
  const dirs = projectDirs(project.root)
  ensureDir(dirs.transcripts)
  const file = path.join(dirs.transcripts, `第${episode.no}集.txt`)
  writeFileSync(file, renderTranscriptTxt(episode.no, sentences, { title: episode.title }), 'utf8')
  return file
}

export function episodePaths(project, episode) {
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
    lines: path.join(dirs(project).transcripts, `第${episode.no}集.txt`),
    scriptText: path.join(projectDirs(project.root).scripts, `第${episode.no}集.txt`),
  }
}

function dirs(project) {
  return projectDirs(project.root)
}

/** 汇总项目里所有集的台词，给「台词文字稿.txt」用。 */
export function collectTranscripts(project) {
  const chunks = []
  for (const episode of project.episodes) {
    const file = path.join(projectDirs(project.root).transcripts, `第${episode.no}集.txt`)
    if (existsSync(file)) chunks.push(readFileSync(file, 'utf8').trimEnd())
  }
  return chunks.join('\n\n')
}

export { DELIVERABLES }
