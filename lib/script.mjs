import { existsSync, readFileSync } from 'node:fs'
import { formatClock, parseTime } from './env.mjs'

/**
 * 剧本层：把「一集剧本 JSON」校验成规范格式，再渲染成分集剧本文本。
 * 格式跟成品对齐：
 *
 *   第1集　十点钟的皮带
 *
 *   【看点】一句话说清这集看什么。
 *
 *   1-1　夜／内　周念卧室　[00:00-00:40]
 *   人物：周念（18岁，校服，马尾）、陈瑾（35岁上下，黑色高领毛衣）
 *   △ 动作
 *   周念OS：内心独白
 *   【闪回】动作（整段闪回插叙）
 *   【闪回结束】
 *   周念：台词
 *   【第1集完】
 */

const FULL = '\u3000'
const DAY_KEYS = new Set(['日', '白天', '早', '上午', '中午', '下午'])
const NIGHT_KEYS = new Set(['夜', '晚上', '夜晚', '深夜', '凌晨', '傍晚'])
const IN_KEYS = new Set(['内', '内景', '室内'])
const OUT_KEYS = new Set(['外', '外景', '室外'])
const PSEUDO_SPEAKERS = new Set(['男声', '女声', '群声', '旁白', '众声'])

export const SCRIPT_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    episode: { type: 'number', description: '集号，可省略；给了就必须和目标集一致。' },
    title: { type: 'string', description: '集名，4 到 8 个字，从剧情里取。' },
    summary: { type: 'string', description: '【看点】：一句话说清这集看什么，会印在剧本标题下面和分集目录里。' },
    hook: { type: 'string', description: '结尾钩子，一句话；会写进剧本合集。' },
    scenes: {
      type: 'array',
      description: '本集场次，2 到 4 场。同一地点同一内外只算一场，镜头切换不要拆场。',
      items: {
        type: 'object',
        required: ['time', 'space', 'location', 'start', 'end', 'characters'],
        properties: {
          no: { type: 'string', description: '场次号，可省略，自动按「集号-序号」生成。' },
          time: { type: 'string', description: '日 或 夜。' },
          space: { type: 'string', description: '内 或 外。' },
          location: { type: 'string', description: '具体地点，如卧室、楼道、医院走廊、车内。' },
          start: { type: 'string', description: '本场起时间码，如 00:00 或 00:00:12.300。' },
          end: { type: 'string', description: '本场止时间码。' },
          flashback: { type: 'boolean', description: '整场都是闪回时用，场次头会标（闪回）。' },
          screen: { type: 'boolean', description: '手机屏幕/监控画面单独成场时标 true。' },
          characters: {
            type: 'array',
            description: '本场出场人物，只列一行。在当集第一次出场时写标注。',
            items: {
              type: 'object',
              required: ['name'],
              properties: {
                name: { type: 'string', description: '角色名，同一角色全剧统一。' },
                note: { type: 'string', description: '当集首次出场才写：年龄、衣服、发型、有没有伤、手里拿着什么。' },
              },
            },
          },
          beats: {
            type: 'array',
            description: '按画面顺序排的动作和台词，动作和台词可以交替。给了 beats 就以它为准（actions 只作兜底）。闪回插叙把相关 beat 的 flashback 设为 true，会自动包上【闪回】…【闪回结束】。',
            items: {
              type: 'object',
              properties: {
                type: { type: 'string', enum: ['action', 'line'], description: 'action 动作、line 台词；省略时按有没有 speaker 判断。' },
                text: { type: 'string', description: '动作写看得见的事；台词写原文，不得扩写。' },
                speaker: { type: 'string', description: '台词才有：说话人，推断不出人名写男声或女声。' },
                kind: { type: 'string', enum: ['line', 'os', 'vo'], description: '台词类型，默认 line。' },
                flashback: { type: 'boolean', description: '这条属于闪回插叙。' },
              },
              required: ['text'],
            },
          },
          actions: {
            type: 'array',
            description: '兼容写法：只给动作、不排顺序时用，会排在台词前面。',
            items: { type: 'string' },
          },
          lines: {
            type: 'array',
            description: '兼容写法：只给台词、不排顺序时用。',
            items: {
              type: 'object',
              required: ['speaker', 'text'],
              properties: {
                speaker: { type: 'string' },
                kind: { type: 'string', enum: ['line', 'os', 'vo'] },
                text: { type: 'string' },
              },
            },
          },
        },
      },
    },
  },
}

function normalizeKind(kind) {
  const value = String(kind || 'line').toLowerCase()
  if (['os', 'monologue', 'inner'].includes(value)) return 'os'
  if (['vo', 'voiceover', 'narration'].includes(value)) return 'vo'
  return 'line'
}

function normalizeDayNight(value) {
  const text = String(value || '').trim()
  if (!text) return ''
  if (DAY_KEYS.has(text) || /日|白天|早|上午|中午|下午/.test(text)) return '日'
  if (NIGHT_KEYS.has(text) || /夜|晚|凌晨|傍晚/.test(text)) return '夜'
  return ''
}

function normalizeSpace(value) {
  const text = String(value || '').trim()
  if (!text) return ''
  if (IN_KEYS.has(text) || text.includes('内')) return '内'
  if (OUT_KEYS.has(text) || text.includes('外')) return '外'
  return ''
}

function cleanText(value) {
  return String(value == null ? '' : value).replace(/\r\n/g, '\n').trim()
}

function stripActionPrefix(value) {
  return cleanText(value).replace(/^[△▲\s]+/, '')
}

function normalizeBeat(raw) {
  if (typeof raw === 'string') {
    return { type: 'action', text: stripActionPrefix(raw), speaker: '', kind: 'line', flashback: false }
  }
  if (!raw || typeof raw !== 'object') return null
  const speaker = cleanText(raw.speaker || raw.character || raw.name)
  const text = raw.type === 'action' ? stripActionPrefix(raw.text) : cleanText(raw.text || raw.line || raw.content)
  const type = raw.type === 'action' || (!speaker && raw.type !== 'line') ? 'action' : (raw.type === 'line' || speaker ? 'line' : 'action')
  if (!text) return null
  return {
    type: type === 'line' && speaker ? 'line' : type,
    text,
    speaker: type === 'line' ? speaker : '',
    kind: normalizeKind(raw.kind || raw.lineType),
    flashback: Boolean(raw.flashback),
  }
}

/** 把外部 JSON 规范化成内部结构。 */
export function normalizeEpisodeScript(input, episodeNo) {
  const source = input && typeof input === 'object' ? input : {}
  const scenes = Array.isArray(source.scenes) ? source.scenes : []
  return {
    episode: Number(source.episode) || Number(episodeNo) || 0,
    title: cleanText(source.title).replace(/\s+/g, ''),
    summary: cleanText(source.summary || source.points || source.spotlight),
    hook: cleanText(source.hook),
    scenes: scenes.map((raw, index) => {
      const scene = raw && typeof raw === 'object' ? raw : {}
      const characters = (Array.isArray(scene.characters) ? scene.characters : []).map((item) => {
        if (typeof item === 'string') return { name: cleanText(item), note: '' }
        return {
          name: cleanText(item && (item.name || item.character || '')),
          note: cleanText(item && (item.note || item.annotation || item.desc)),
        }
      }).filter((item) => item.name)
      const seen = new Set()
      const uniqueCharacters = characters.filter((item) => {
        if (seen.has(item.name)) return false
        seen.add(item.name)
        return true
      })
      const actions = (Array.isArray(scene.actions) ? scene.actions : (Array.isArray(scene.action) ? scene.action : []))
        .map(stripActionPrefix)
        .filter(Boolean)
      const lines = (Array.isArray(scene.lines) ? scene.lines : (Array.isArray(scene.dialogues) ? scene.dialogues : []))
        .map((item) => {
          if (typeof item === 'string') return { speaker: '', kind: 'line', text: cleanText(item) }
          return {
            speaker: cleanText(item && (item.speaker || item.character || item.name)),
            kind: normalizeKind(item && (item.kind || item.type)),
            text: cleanText(item && (item.text || item.line || item.content)),
          }
        })
        .filter((item) => item.text)

      let beats = (Array.isArray(scene.beats) ? scene.beats : []).map(normalizeBeat).filter(Boolean)
      if (!beats.length) {
        beats = [
          ...actions.map((text) => ({ type: 'action', text, speaker: '', kind: 'line', flashback: false })),
          ...lines.map((line) => ({ type: 'line', text: line.text, speaker: line.speaker, kind: line.kind, flashback: false })),
        ]
      }

      const start = parseTime(scene.start != null ? scene.start : scene.startTime)
      const end = parseTime(scene.end != null ? scene.end : scene.endTime)
      const no = cleanText(scene.no || scene.id || '') || `${Number(episodeNo) || 0}-${index + 1}`
      return {
        no,
        time: normalizeDayNight(scene.time || scene.dayNight || scene.dayTime),
        space: normalizeSpace(scene.space || scene.inOut || scene.interior),
        location: cleanText(scene.location || scene.place || scene.sceneName || scene.setting).replace(/（闪回）|\(闪回\)/g, ''),
        flashback: Boolean(scene.flashback || scene.isFlashback),
        screen: Boolean(scene.screen || scene.isScreen || /手机屏幕|监控/.test(String(scene.location || scene.place || ''))),
        start: Number.isFinite(start) ? start : NaN,
        end: Number.isFinite(end) ? end : NaN,
        characters: uniqueCharacters,
        beats,
      }
    }),
  }
}

const PRONOUN = /(?<!其)他们?|(?<!其)她们?/g

/** 校验一集。返回 { issues, stats } */
export function validateEpisodeScript(episode, episodeNo) {
  const issues = []
  const push = (level, code, message, sceneIndex) => {
    issues.push({ level, code, message, ...(sceneIndex == null ? {} : { scene: sceneIndex + 1 }) })
  }

  if (!episode.title) push('error', 'title-missing', '缺集名：4 到 8 个字，从剧情里取，不能写未命名。')
  else {
    const length = [...episode.title].length
    if (length < 4 || length > 8) push('error', 'title-length', `集名「${episode.title}」${length} 个字，要 4 到 8 个字。`)
  }

  if (!episode.summary) push('warn', 'points-missing', '缺【看点】：一句话说清这集看什么，会印在标题下面和分集目录里。')
  else {
    const pointLength = [...episode.summary].length
    if (pointLength < 60) push('warn', 'point-short', `【看点】只有 ${pointLength} 字，建议 60-100 字（前情处境 + 关键动作或反转 + 结尾悬念）。`)
    if (pointLength > 120) push('warn', 'point-long', `【看点】${pointLength} 字偏长，压到 60-100 字更像钩子。`)
  }

  const scenes = episode.scenes
  if (!scenes.length) push('error', 'scenes-empty', '这一集没有场次。')
  if (scenes.length === 1) push('warn', 'scenes-few', '只有 1 场，规范是 2 到 4 场。')
  if (scenes.length > 4) push('warn', 'scenes-many', `${scenes.length} 场，规范是 2 到 4 场，同一地点同一内外不要拆场。`)

  const seenCharacter = new Set()
  let previousEnd = -1

  scenes.forEach((scene, index) => {
    const expectedNo = `${episodeNo}-${index + 1}`
    if (String(scene.no) !== expectedNo) {
      push('error', 'scene-no', `场次号应为 ${expectedNo}，现在是 ${scene.no || '空'}。第 ${episodeNo} 集只能出现 ${episodeNo}-1、${episodeNo}-2。`, index)
    }
    if (!scene.time) push('error', 'scene-time', '场次头缺「日」或「夜」。', index)
    if (!scene.space) push('error', 'scene-space', '场次头缺「内」或「外」。', index)
    if (!scene.location) push('error', 'scene-location', '场次头缺具体地点（卧室、楼道、车内等）。', index)
    if (!Number.isFinite(scene.start) || !Number.isFinite(scene.end)) {
      push('error', 'scene-code', '这一场缺起止时间码（[起-止]），照着画面时间写。', index)
    } else {
      if (scene.end <= scene.start) push('error', 'scene-range', `这一场止时间不晚于起时间（${formatClock(scene.start)} → ${formatClock(scene.end)}）。`, index)
      if (previousEnd >= 0 && scene.start + 0.5 < previousEnd) {
        push('warn', 'scene-overlap', '这一场的起时间早于上一场的止时间，检查时间码。', index)
      }
      previousEnd = scene.end
    }
    if (scene.screen && !/手机屏幕|监控/.test(scene.location)) {
      push('warn', 'screen-location', '屏幕内容单独成场时，地点写明是「手机屏幕」还是「监控画面」。', index)
    }

    const names = new Set()
    for (const character of scene.characters) {
      if (names.has(character.name)) push('error', 'character-dup', `人物行里「${character.name}」写了两次，一行列一次。`, index)
      names.add(character.name)
      if (!seenCharacter.has(character.name)) {
        seenCharacter.add(character.name)
        if (!character.note) {
          push('error', 'character-note', `「${character.name}」在当集第一次出场，姓名后面要标注年龄、衣服、发型、有没有伤、手里拿着什么。`, index)
        } else if (!/[0-9]+\s*岁|多岁|岁上下|来岁|出头/.test(character.note)) {
          push('warn', 'character-age', `「${character.name}」的标注里没写年龄，补成「18岁，…」或「35岁上下，…」更好对人对不上。`, index)
        }
      } else if (character.note) {
        push('warn', 'character-note-repeat', `「${character.name}」本集已经标过，第二次出场只写名字。`, index)
      }
    }
    if (!scene.characters.length) push('error', 'characters-empty', '每场都要有一行「人物：」，把出场者一次列齐。', index)

    const beats = Array.isArray(scene.beats) ? scene.beats : []
    if (!beats.length) push('error', 'beats-empty', '这一场没有动作也没有台词。', index)
    let actionCount = 0
    for (const beat of beats) {
      if (beat.type === 'action') {
        actionCount += 1
        const matches = beat.text.match(PRONOUN)
        if (matches) push('error', 'action-pronoun', `行动线里用了代词「${[...new Set(matches)].join('/')}」：${beat.text}　→ 换成具体人名。`, index)
        if (/空气凝固|满场死寂|死一般|气氛|空气安静|气场|杀气|压迫感/.test(beat.text)) {
          push('warn', 'action-abstract', `这句可能拍不出来：${beat.text}　→ 改写成看得见的动作。`, index)
        }
      } else {
        if (!beat.speaker) push('error', 'line-speaker', `有台词没写说话人：${beat.text}`, index)
        else if (!names.has(beat.speaker) && !PSEUDO_SPEAKERS.has(beat.speaker)) {
          push('error', 'line-speaker-unknown', `说话人「${beat.speaker}」不在本场人物行里：${beat.text}`, index)
        }
      }
    }
    if (!actionCount) push('warn', 'actions-empty', '这一场没有行动线，全靠台词撑不起来。', index)
  })

  const allText = JSON.stringify(episode)
  if (/#{1,6}\s/.test(allText)) push('error', 'markdown-heading', '剧本里不要出现 # 标题。')
  if (/\|---/.test(allText)) push('error', 'markdown-table', '剧本里不要出现 markdown 表格。')
  if (/AI生成|由AI生成|人工智能生成|以上内容由/.test(allText)) push('error', 'ai-notice', '剧本里不要出现「AI生成」这类说明文字。')

  const stats = {
    scenes: scenes.length,
    actions: scenes.reduce((total, scene) => total + scene.beats.filter((beat) => beat.type === 'action').length, 0),
    lines: scenes.reduce((total, scene) => total + scene.beats.filter((beat) => beat.type === 'line').length, 0),
    lineChars: scenes.reduce((total, scene) => total + scene.beats.filter((beat) => beat.type === 'line').reduce((sum, beat) => sum + [...beat.text].length, 0), 0),
    characters: seenCharacter.size,
    start: scenes.length ? scenes[0].start : 0,
    end: scenes.length ? scenes[scenes.length - 1].end : 0,
  }
  const errors = issues.filter((item) => item.level === 'error').length
  const warnings = issues.filter((item) => item.level === 'warn').length

  return { issues, stats, errors, warnings }
}

function lineLabel(beat) {
  return beat.kind === 'os' ? `${beat.speaker}OS` : beat.kind === 'vo' ? `${beat.speaker}VO` : beat.speaker
}

/** 渲染成分集剧本文本。 */
export function renderEpisodeScript(episode, episodeNo) {
  const out = [`第${episodeNo}集${FULL}${episode.title}`]
  if (episode.summary) {
    out.push('')
    out.push(`【看点】${episode.summary}`)
  }

  episode.scenes.forEach((scene, index) => {
    const no = `${episodeNo}-${index + 1}`
    const suffix = `${scene.flashback ? '（闪回）' : ''}${scene.screen && !/手机屏幕|监控/.test(scene.location) ? '（屏幕）' : ''}`
    const head = `${no}${FULL}${scene.time}／${scene.space}${FULL}${scene.location}${suffix}${FULL}[${formatClock(scene.start)}-${formatClock(scene.end)}]`
    const people = scene.characters.map((item) => (item.note ? `${item.name}（${item.note}）` : item.name)).join('、')
    const body = [head, `人物：${people || '待补'}`]
    let inFlashback = false

    for (const beat of scene.beats) {
      if (beat.flashback && !inFlashback) {
        inFlashback = true
        if (beat.type === 'action') {
          body.push(`【闪回】${beat.text}`)
          continue
        }
        body.push('【闪回】')
      } else if (!beat.flashback && inFlashback) {
        body.push('【闪回结束】')
        inFlashback = false
      }
      body.push(beat.type === 'action' ? `△ ${beat.text}` : `${lineLabel(beat)}：${beat.text}`)
    }
    if (inFlashback) body.push('【闪回结束】')

    out.push('')
    out.push(body.join('\n'))
  })

  out.push('')
  out.push(`【第${episodeNo}集完】`)
  return `${out.join('\n')}\n`
}

/** 读回已落盘的 script.json。 */
export function readEpisodeScript(file) {
  if (!existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/** 人物名别名替换：人物行、说话人、动作行里的旧写法统一成同一个名字。 */
export function applyNameAliases(episode, aliases) {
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
