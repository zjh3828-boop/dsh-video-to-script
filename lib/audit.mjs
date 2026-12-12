import path from 'node:path'
import { episodeDir, totalEpisodes } from './project.mjs'
import { readTranscript } from './asr.mjs'
import { readEpisodeScript } from './script.mjs'

/**
 * 交付前自查（对应提示词第六节）：
 *   1. 集数齐全——每一集都有剧本；
 *   2. 集名不重复；
 *   3. 剧本里的每一句台词都能在当集转写里找到出处（防编造、防扩写）；
 *   4. 场次号、时间码由 video_script_write 逐集卡过了，这里只做跨集检查。
 */

const PUNCT = /[\s\u3000，。！？、；：,.!?;:"'“”‘’（）()【】\[\]…—\-～~·]/g

export function normalizeForMatch(text) {
  // 他/她/它 在转写里经常混用（同音），比对前统一，免得把正常修正当成编造
  return String(text == null ? '' : text).replace(PUNCT, '').replace(/[他她它]/g, '他')
}

function bigrams(text) {
  const map = new Map()
  for (let index = 0; index < text.length - 1; index += 1) {
    const key = text.slice(index, index + 2)
    map.set(key, (map.get(key) || 0) + 1)
  }
  return map
}

function dice(left, right) {
  if (!left.length || !right.length) return left === right ? 1 : 0
  const a = bigrams(left)
  const b = bigrams(right)
  let overlap = 0
  let total = 0
  for (const [key, count] of a) {
    total += count
    const other = b.get(key) || 0
    if (other) overlap += Math.min(count, other)
  }
  for (const count of b.values()) total += count
  return total ? (2 * overlap) / total : 0
}

/** 一句台词在整集转写里最像的那一段有多像（0-1）。 */
export function bestMatchScore(needle, haystack) {
  if (!needle) return 0
  if (!haystack) return 0
  if (haystack.includes(needle)) return 1
  const target = needle.length
  let best = 0
  for (let length = Math.max(4, target - 3); length <= target + 4; length += 1) {
    if (length > haystack.length) break
    for (let start = 0; start + length <= haystack.length; start += 1) {
      const score = dice(needle, haystack.slice(start, start + length))
      if (score > best) {
        best = score
        if (best >= 0.98) return best
      }
    }
  }
  return best
}

function levenshtein(left, right) {
  const a = [...left]
  const b = [...right]
  const rows = a.length + 1
  const cols = b.length + 1
  let previous = Array.from({ length: cols }, (_, index) => index)
  for (let i = 1; i < rows; i += 1) {
    const current = [i]
    for (let j = 1; j < cols; j += 1) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    previous = current
  }
  return previous[cols - 1]
}

/** 全剧人物名里找「一字之差」的两种写法，比如 陈瑾 / 沉瑾。 */
function findNameVariants(castNames) {
  const names = [...castNames.keys()]
  const pairs = []
  for (let i = 0; i < names.length; i += 1) {
    for (let j = i + 1; j < names.length; j += 1) {
      const left = names[i]
      const right = names[j]
      if (left.length !== right.length || left.length < 2) continue
      if (levenshtein(left, right) !== 1) continue
      pairs.push({
        a: left,
        b: right,
        episodesA: [...(castNames.get(left) || [])].slice(0, 8),
        episodesB: [...(castNames.get(right) || [])].slice(0, 8),
      })
    }
  }
  return pairs.slice(0, 10)
}

export function auditProject(project, { threshold = 0.62, limit = 40 } = {}) {
  const total = totalEpisodes(project)
  const missing = []
  const titles = new Map()
  const castNames = new Map()
  const suspicious = []
  let lineCount = 0
  let matched = 0

  for (const episode of project.episodes) {
    const dir = episodeDir(project.root, episode.no, total)
    const script = readEpisodeScript(path.join(dir, 'script.json'))
    if (!script) {
      missing.push(episode.no)
      continue
    }
    const title = String(script.title || '').trim()
    if (title) {
      const list = titles.get(title) || []
      list.push(episode.no)
      titles.set(title, list)
    }

    const transcript = readTranscript(project, episode)
    const haystack = transcript && Array.isArray(transcript.sentences)
      ? normalizeForMatch(transcript.sentences.map((item) => item.text).join(''))
      : ''

    for (const scene of Array.isArray(script.scenes) ? script.scenes : []) {
      for (const character of Array.isArray(scene.characters) ? scene.characters : []) {
        const name = String((character && character.name) || '').trim()
        if (!name) continue
        const seen = castNames.get(name) || new Set()
        seen.add(episode.no)
        castNames.set(name, seen)
      }
      for (const beat of Array.isArray(scene.beats) ? scene.beats : []) {
        if (beat.type !== 'line') continue
        lineCount += 1
        const needle = normalizeForMatch(beat.text)
        if (!needle) continue
        if (!haystack) {
          suspicious.push({ ep: episode.no, scene: scene.no || '', text: beat.text, score: 0, reason: '本集没有转写' })
          continue
        }
        const score = bestMatchScore(needle, haystack)
        if (score >= threshold) matched += 1
        else suspicious.push({ ep: episode.no, scene: scene.no || '', text: beat.text, score: Math.round(score * 100) / 100, reason: '转写里找不到对应原文' })
      }
    }
  }

  const duplicates = [...titles.entries()]
    .filter(([, list]) => list.length > 1)
    .map(([title, list]) => ({ title, episodes: list }))

  const nameVariants = findNameVariants(castNames)

  const issues = []
  if (missing.length) issues.push({ level: 'warn', code: 'missing-scripts', message: `${missing.length} 集还没有剧本：${missing.slice(0, 20).join('、')}${missing.length > 20 ? '…' : ''}` })
  if (duplicates.length) issues.push({ level: 'warn', code: 'duplicate-titles', message: `集名重复：${duplicates.map((item) => `「${item.title}」第${item.episodes.join('/')}集`).join('；')}` })
  if (nameVariants.length) {
    issues.push({
      level: 'warn',
      code: 'name-variants',
      message: `人物名疑似两种写法：${nameVariants.map((item) => `「${item.a}」（第${item.episodesA.join('/')}集）与「${item.b}」（第${item.episodesB.join('/')}集）`).join('；')}`,
    })
  }
  if (suspicious.length) issues.push({ level: 'warn', code: 'unmatched-lines', message: `${suspicious.length} 句台词在转写里找不到高相似原文（占 ${lineCount ? Math.round((suspicious.length / lineCount) * 100) : 0}%），建议逐句核对` })

  return {
    ok: issues.length === 0,
    episodes: project.episodes.length,
    scripts: project.episodes.length - missing.length,
    missing,
    duplicates,
    nameVariants,
    lineCount,
    matched,
    suspicious: suspicious.slice(0, limit),
    suspiciousTotal: suspicious.length,
    threshold,
    issues,
  }
}
