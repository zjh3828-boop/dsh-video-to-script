import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { formatClock } from './env.mjs'
import { episodePaths } from './asr.mjs'
import { episodeState, projectDirs, saveProject } from './project.mjs'
import { normalizeEpisodeScript, renderEpisodeScript, validateEpisodeScript } from './script.mjs'

/**
 * 面板里「写剧本」：插件自己把关键帧喂给当前模型，
 * 让它按固定格式吐场次 JSON，再走同一套校验和落盘。全程不离开面板。
 */

const SYSTEM_PROMPT = [
  '你是短剧剧本编辑。给你一集短剧的关键帧（按时间顺序，前面的方括号是时间码）和这一集的语音转写逐句稿。',
  '把这一集还原成分集剧本，只输出一个 JSON 对象，不要解释、不要 markdown 代码块。',
  '',
  'JSON 结构：',
  '{"title":"集名4-8字","summary":"【看点】60-100字：前情处境+本集关键动作或反转+结尾悬念","hook":"结尾钩子一句话",',
  ' "scenes":[{"time":"日|夜","space":"内|外","location":"具体地点","start":"MM:SS","end":"MM:SS",',
  '   "flashback":false,"screen":false,',
  '   "characters":[{"name":"角色名","note":"仅当集首次出场写：年龄+身份+衣服+发型+伤+手里拿什么"}],',
  '   "beats":[{"type":"action","text":"看得见的动作"},{"type":"line","speaker":"角色名","kind":"line|os|vo","text":"台词"}]}]}',
  '',
  '规则：',
  '1. 场次 2-4 场；同一地点同一内外只算一场，镜头切换不拆场；闪回、手机屏幕内容单独成场（整场闪回给 scene.flashback=true）。',
  '2. 场次时间码取该场首帧到末帧，写成 分:秒。',
  '3. 台词只能从转写原文里取，不许新增、不许扩写；可以删口水音、修正明显同音错字，同一说话人连续短句可合成一句（只用原文连续文字）。',
  '4. 说话人靠画面推断；判断不出人名就写「男声」「女声」；画外音 kind=vo，内心独白 kind=os。',
  '5. 行动线只写看得见的动作，每条 15-40 字，写环境、光线、道具；不写心理和气氛。',
  '   **行动线里绝对不许出现「他」「她」「他们」「她们」**，一律写人名，例：「她抬头」必须写成「周念抬头」。',
  '6. 每场 8-15 条动作，台词少的集靠动作撑场面；人物名全剧统一。',
  '7. 集名用具体物象或悬念，不要概括句。',
].join('\n')

/** 把模型输出里的 JSON 抠出来（允许 ```json 围栏或前后废话）。 */
export function extractJson(text) {
  const raw = String(text == null ? '' : text).trim()
  if (!raw) throw new Error('模型没有返回内容')
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced ? fenced[1].trim() : raw
  const start = candidate.indexOf('{')
  if (start < 0) throw new Error('模型输出里没有 JSON')
  let depth = 0
  let inString = false
  let escape = false
  for (let index = start; index < candidate.length; index += 1) {
    const char = candidate[index]
    if (inString) {
      if (escape) escape = false
      else if (char === '\\') escape = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = true
    else if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) {
        const slice = candidate.slice(start, index + 1)
        try {
          return JSON.parse(slice)
        } catch (error) {
          throw new Error(`模型输出的 JSON 不合法：${error && error.message ? error.message : error}`)
        }
      }
    }
  }
  throw new Error('模型输出的 JSON 不完整')
}

/** 读某集的帧清单（file/time/seconds），按时间排好。 */
export function readFrames(project, episode) {
  const dir = episodePaths(project, episode).frames
  const indexFile = path.join(dir, 'index.json')
  if (!existsSync(indexFile)) return { dir, frames: [] }
  try {
    const parsed = JSON.parse(readFileSync(indexFile, 'utf8'))
    const frames = (parsed.frames || [])
      .filter((item) => item && item.file)
      .map((item) => ({
        file: path.isAbsolute(item.file) ? item.file : path.join(dir, path.basename(item.file)),
        seconds: Number(item.seconds) || 0,
        time: item.time || formatClock(item.seconds || 0),
      }))
      .filter((item) => existsSync(item.file))
      .sort((a, b) => a.seconds - b.seconds)
    return { dir, frames, threshold: parsed.threshold, detected: parsed.detected }
  } catch {
    return { dir, frames: [] }
  }
}

/** 按上限均匀抽稀，保留首尾。 */
export function sampleFrames(frames, limit) {
  const max = Math.max(1, Number(limit) || frames.length)
  if (frames.length <= max) return frames.slice()
  const picked = []
  for (let index = 0; index < max; index += 1) {
    picked.push(frames[Math.round((index * (frames.length - 1)) / Math.max(1, max - 1))])
  }
  return [...new Set(picked)]
}

/** 组装给模型的一条用户消息内容（文本+图片交替）。 */
export function buildUserContent(episode, transcript, frames, refs) {
  const content = []
  const sentences = (transcript && transcript.sentences) || []
  content.push({
    type: 'text',
    text: [
      `第 ${episode.no} 集，时长约 ${Math.round(Number(episode.duration) || 0)} 秒。`,
      '语音转写逐句稿（时间码 + 原文，台词只能从这里取）：',
      ...sentences.map((sentence) => `[${formatClock(sentence.start)}] ${sentence.text}`),
      '',
      `下面按时间顺序给你 ${frames.length} 张关键帧：`,
    ].join('\n'),
  })
  frames.forEach((frame, index) => {
    content.push({ type: 'text', text: `[${frame.time}]` })
    content.push({ type: 'image', attachment: refs[index] })
  })
  content.push({ type: 'text', text: '按系统提示的 JSON 结构输出这一集的分集剧本。' })
  return content
}

function collectText(chunks) {
  let text = ''
  for (const chunk of chunks) {
    if (!chunk) continue
    if (chunk.type === 'text-delta') text += chunk.text
    if (chunk.type === 'finish' && chunk.reason && chunk.reason.kind === 'error') {
      const failure = chunk.reason.failure || {}
      throw new Error(`模型调用失败：${failure.message || '未知错误'}`)
    }
    if (chunk.type === 'finish' && chunk.reason && chunk.reason.kind === 'aborted') {
      throw new Error('模型调用被取消')
    }
  }
  return text
}

/** 调一次模型，返回解析后的场次 JSON。 */
export async function askModel(options) {
  const { llm, attachments, provider, model, episode, transcript, frames, signal, repair } = options
  const refs = []
  for (const frame of frames) {
    const data = new Uint8Array(readFileSync(frame.file))
    refs.push(await attachments.saveImage({ data, mediaType: 'image/jpeg', name: path.basename(frame.file) }))
  }
  const content = buildUserContent(episode, transcript, frames, refs)
  if (repair) {
    content.push({
      type: 'text',
      text: [
        '',
        '你上一版有这些问题，必须改掉后重新输出完整 JSON：',
        ...repair.issues.slice(0, 12).map((item) => `· ${item.message}`),
        '',
        '上一版：',
        repair.json,
      ].join('\n'),
    })
  }
  const chunks = []
  for await (const chunk of llm.stream({
    provider,
    model,
    signal,
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content }],
  })) {
    chunks.push(chunk)
  }
  return extractJson(collectText(chunks))
}

/** 确定性修补：行动线里的「他/她」换成本场唯一可指的人名。 */
export function repairActionPronouns(raw) {
  const clone = JSON.parse(JSON.stringify(raw || {}))
  for (const scene of clone.scenes || []) {
    const names = (scene.characters || []).map((item) => item && item.name).filter(Boolean)
    for (const beat of scene.beats || []) {
      if (!beat || beat.type !== 'action' || typeof beat.text !== 'string') continue
      if (!/[他她]/.test(beat.text)) continue
      const candidates = names.filter((name) => !beat.text.includes(name))
      const target = candidates.length === 1 ? candidates[0] : (names.length === 1 ? names[0] : null)
      if (target) beat.text = beat.text.replace(/[他她]/g, target)
    }
  }
  return clone
}

/** 只校验不落盘，返回 { normalized, check }。 */
export function checkScript(episode, raw) {
  const normalized = normalizeEpisodeScript(raw, episode.no)
  return { normalized, check: validateEpisodeScript(normalized, episode.no) }
}

/** 校验通过才落盘：script.json + 分集剧本 txt。 */
export function applyScript(project, episode, raw) {
  const { normalized, check } = checkScript(episode, raw)
  if (check.errors) {
    const detail = check.issues.filter((item) => item.level === 'error').slice(0, 5)
      .map((item) => `· ${item.message}`).join('\n')
    const error = new Error(`第 ${episode.no} 集校验没过：\n${detail}`)
    error.issues = check.issues
    throw error
  }
  const paths = episodePaths(project, episode)
  writeFileSync(paths.script, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8')
  const text = renderEpisodeScript(normalized, episode.no)
  const dirs = projectDirs(project)
  writeFileSync(path.join(dirs.scripts, `第${episode.no}集.txt`), text, 'utf8')
  episode.title = normalized.title
  episode.summary = normalized.summary
  episode.hook = normalized.hook
  saveProject(project)
  return { normalized, text, check }
}

/**
 * 一集写到底：模型出稿 → 代词自动修补 → 校验 → 不行就带着错误让模型改一次。
 * 全都不行才抛错，调用方继续下一集，不会因为一集卡住整本。
 */
export async function writeOneEpisode(project, episode, base) {
  const errorsOf = (check) => check.issues.filter((item) => item.level === 'error')
  const state = episodeState(project, episode)
  if (!state.transcript) throw new Error(`第 ${episode.no} 集还没转写，先点「开始」让它转写`)
  const transcript = JSON.parse(readFileSync(episodePaths(project, episode).transcript, 'utf8'))
  const { frames } = readFrames(project, episode)
  if (!frames.length) throw new Error(`第 ${episode.no} 集还没有关键帧，先点「开始」抽帧`)
  const picked = sampleFrames(frames, base.limit)

  let raw = await askModel({ ...base, episode, transcript, frames: picked })
  let { normalized, check } = checkScript(episode, repairActionPronouns(raw))
  if (!errorsOf(check).length) return applyScript(project, episode, repairActionPronouns(raw))

  // 让模型照着错误改一次（把上一版和错误清单一起给它）
  const firstIssues = errorsOf(check)
  raw = await askModel({
    ...base,
    episode,
    transcript,
    frames: picked,
    repair: { json: JSON.stringify(normalized), issues: firstIssues },
  })
  const repaired = repairActionPronouns(raw)
  ;({ normalized, check } = checkScript(episode, repaired))
  if (errorsOf(check).length) {
    const error = new Error(`第 ${episode.no} 集改了两遍还有问题：${errorsOf(check).slice(0, 3).map((item) => item.message).join('；')}`)
    error.issues = check.issues
    throw error
  }
  return applyScript(project, episode, repaired)
}

/** 面板「写剧本」：逐集跑，回调进度。 */
export async function runWriteScripts(project, episodes, options) {
  const { settings, llm, attachments, provider, model, signal, onProgress } = options
  const limits = (attachments && attachments.imageLimits) || {}
  const limit = Math.max(1, Math.min(
    Number(settings.writeImageLimit) || 20,
    Number(limits.maxImagesPerMessage) || 20,
  ))
  const results = []
  const failed = []
  for (let index = 0; index < episodes.length; index += 1) {
    const no = episodes[index]
    const episode = project.episodes.find((item) => item.no === no)
    if (!episode) continue
    if (onProgress) onProgress({ index: index + 1, total: episodes.length, episode: no, phase: 'start' })
    try {
      const applied = await writeOneEpisode(project, episode, { llm, attachments, provider, model, signal, limit })
      results.push({ no, title: applied.normalized.title })
    } catch (error) {
      // 一集失败不拖累整本，记下来继续写下一集
      failed.push({ no, message: String(error && error.message ? error.message : error) })
    }
    if (onProgress) onProgress({ index: index + 1, total: episodes.length, episode: no, phase: 'done' })
  }
  return { written: results, failed }
}

/** 读这一集转写稿的句数，给面板显示进度用。 */
export function transcriptCount(project, episode) {
  try {
    const data = JSON.parse(readFileSync(episodePaths(project, episode).transcript, 'utf8'))
    return (data.sentences || []).length
  } catch {
    return 0
  }
}
