import { existsSync, readFileSync } from 'node:fs'
import { formatTime, parseTime } from './env.mjs'

/**
 * 剧本层：把「一集剧本 JSON」校验成规范格式，再渲染成分集剧本文本。
 * 校验只报问题，不替模型编内容；有问题时默认不落盘，除非 force。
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
    summary: { type: 'string', description: '本集梗概，可省略（导出时进剧集索引）。' },
    hook: { type: 'string', description: '结尾钩子，可省略（导出时进剧集索引）。' },
    scenes: {
      type: 'array',
      description: '本集场次，2 到 4 场。同一地点同一内外只算一场，镜头切换不要拆场。',
      items: {
        type: 'object',
        required: ['time', 'space', 'location', 'start', 'end', 'characters', 'lines'],
        properties: {
          no: { type: 'string', description: '场次号，可省略，自动按「集号-序号」生成。' },
          time: { type: 'string', description: '日 或 夜。' },
          space: { type: 'string', description: '内 或 外。' },
          location: { type: 'string', description: '具体地点，如卧室、楼道、医院走廊、车内。' },
          start: { type: 'string', description: '本场起时间码，如 00:00:00.000 或 0:00。' },
          end: { type: 'string', description: '本场止时间码。' },
          flashback: { type: 'boolean', description: '是否闪回场。' },
          screen: { type: 'boolean', description: '是否手机屏幕/监控画面单独成场。' },
          characters: {
            type: 'array',
            description: '本场出场人物，只列一行。在当集第一次出场时写标注。',
            items: {
              type: 'object',
              required: ['name'],
              properties: {
                name: { type: 'string', description: '角色名，同一角色全剧统一。' },
                note: { type: 'string', description: '当集首次出场才写：年龄感、衣服、发型、有没有伤、手里拿着什么。' },
              },
            },
          },
          actions: {
            type: 'array',
            description: '行动线，每条一句看得见的动作，不写心理和气氛，不用他/她。',
            items: { type: 'string' },
          },
          lines: {
            type: 'array',
            description: '台词，按时间顺序。',
            items: {
              type: 'object',
              required: ['speaker', 'text'],
              properties: {
                speaker: { type: 'string', description: '说话人；推断不出人名就写男声或女声。' },
                kind: { type: 'string', enum: ['line', 'os', 'vo'], description: 'line 台词（默认）、os 内心独白、vo 画外音。' },
                text: { type: 'string', description: '台词原文，不得扩写、不得编造。' },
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

/** 把外部 JSON 规范化成内部结构。 */
export function normalizeEpisodeScript(input, episodeNo) {
  const source = input && typeof input === 'object' ? input : {}
  const scenes = Array.isArray(source.scenes) ? source.scenes : []
  return {
    episode: Number(source.episode) || Number(episodeNo) || 0,
    title: cleanText(source.title).replace(/\s+/g, ''),
    summary: cleanText(source.summary),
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
      const lines = (Array.isArray(scene.lines) ? scene.lines : (Array.isArray(scene.dialogues) ? scene.dialogues : [])).map((item) => {
        if (typeof item === 'string') return { speaker: '', kind: 'line', text: cleanText(item) }
        return {
          speaker: cleanText(item && (item.speaker || item.character || item.name)),
          kind: normalizeKind(item && (item.kind || item.type)),
          text: cleanText(item && (item.text || item.line || item.content)),
        }
      }).filter((item) => item.text)
      const actions = (Array.isArray(scene.actions) ? scene.actions : (Array.isArray(scene.action) ? scene.action : []))
        .map(stripActionPrefix)
        .filter(Boolean)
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
        actions,
        lines,
        rawTime: cleanText(scene.time || scene.dayNight || ''),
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

  const scenes = episode.scenes
  if (!scenes.length) push('error', 'scenes-empty', '这一集没有场次。')
  if (scenes.length === 1) push('warn', 'scenes-few', '只有 1 场，规范是 2 到 4 场。')
  if (scenes.length > 4) push('warn', 'scenes-many', `${scenes.length} 场，规范是 2 到 4 场，同一地点同一内外不要拆场。`)

  const seenCharacter = new Set()
  let lineChars = 0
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
      if (scene.end <= scene.start) push('error', 'scene-range', `这一场止时间不晚于起时间（${formatTime(scene.start)} → ${formatTime(scene.end)}）。`, index)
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
          push('error', 'character-note', `「${character.name}」在当集第一次出场，姓名后面要标注年龄感、衣服、发型、有没有伤、手里拿着什么。`, index)
        }
      } else if (character.note) {
        push('warn', 'character-note-repeat', `「${character.name}」本集已经标过，第二次出场只写名字。`, index)
      }
    }
    if (!scene.characters.length) push('error', 'characters-empty', '每场都要有一行「人物：」，把出场者一次列齐。', index)

    for (const action of scene.actions) {
      if (/^[△▲]/.test(action)) push('warn', 'action-symbol', '行动线会统一加 △，不用自己带。', index)
      const matches = action.match(PRONOUN)
      if (matches) {
        push('error', 'action-pronoun', `行动线里用了代词「${[...new Set(matches)].join('/')}」：${action}　→ 换成具体人名。`, index)
      }
      if (/空气凝固|满场死寂|死一般|气氛|空气安静|气场|杀气|压迫感/.test(action)) {
        push('warn', 'action-abstract', `这句可能拍不出来：${action}　→ 改写成看得见的动作。`, index)
      }
    }
    if (!scene.actions.length) push('warn', 'actions-empty', '这一场没有行动线，靠台词撑不起来。', index)

    for (const line of scene.lines) {
      if (!line.speaker) {
        push('error', 'line-speaker', `有台词没写说话人：${line.text}`, index)
      } else if (!names.has(line.speaker) && !PSEUDO_SPEAKERS.has(line.speaker)) {
        push('error', 'line-speaker-unknown', `说话人「${line.speaker}」不在本场人物行里：${line.text}`, index)
      }
      lineChars += [...line.text].length
    }
  })

  const { errors, warnings } = summarize(issues)
  const allText = JSON.stringify(episode)
  if (/#{1,6}\s/.test(allText)) push('error', 'markdown-heading', '剧本里不要出现 # 标题。')
  if (/\|---/.test(allText)) push('error', 'markdown-table', '剧本里不要出现 markdown 表格。')
  if (/AI生成|由AI生成|人工智能生成|以上内容由/.test(allText)) push('error', 'ai-notice', '剧本里不要出现「AI生成」这类说明文字。')
  if (!episode.scenes.length) push('error', 'end-mark', '没有场次内容，无法标记【第N集完】。')

  if (lineChars && (lineChars < 300 || lineChars > 500)) {
    push('warn', 'line-chars', `本集台词 ${lineChars} 字，规范是 300 到 500 字核心台词。`)
  }

  const stats = {
    scenes: scenes.length,
    actions: scenes.reduce((total, scene) => total + scene.actions.length, 0),
    lines: scenes.reduce((total, scene) => total + scene.lines.length, 0),
    lineChars,
    characters: seenCharacter.size,
    start: scenes.length ? scenes[0].start : 0,
    end: scenes.length ? scenes[scenes.length - 1].end : 0,
  }

  return { issues, stats, errors: errors.length, warnings: warnings.length }
}

function summarize(issues) {
  return {
    errors: issues.filter((item) => item.level === 'error'),
    warnings: issues.filter((item) => item.level === 'warn'),
  }
}

/** 渲染成分集剧本文本（严格按提示词里的格式）。 */
export function renderEpisodeScript(episode, episodeNo) {
  const out = [`第${episodeNo}集${FULL}${episode.title}`]
  episode.scenes.forEach((scene, index) => {
    const no = `${episodeNo}-${index + 1}`
    const suffix = `${scene.flashback ? '（闪回）' : ''}${scene.screen && !/手机屏幕|监控/.test(scene.location) ? '（屏幕）' : ''}`
    const head = `${no}${FULL}${scene.time}／${scene.space}${FULL}${scene.location}${suffix}${FULL}[${formatTime(scene.start)}-${formatTime(scene.end)}]`
    const people = scene.characters.map((item) => (item.note ? `${item.name}（${item.note}）` : item.name)).join('、')
    const body = []
    body.push(head)
    body.push(`人物：${people || '待补'}`)
    if (scene.flashback) body.push('【闪回】')
    for (const action of scene.actions) body.push(`△${action}`)
    for (const line of scene.lines) {
      const label = line.kind === 'os' ? `${line.speaker}OS` : line.kind === 'vo' ? `${line.speaker}VO` : line.speaker
      body.push(`${label}：${line.text}`)
    }
    if (scene.flashback) body.push('【闪回结束】')
    out.push(body.join('\n'))
  })
  out.push(`【第${episodeNo}集完】`)
  return `${out.join('\n\n')}\n`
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

export function episodeMeta(episode) {
  return {
    title: episode.title,
    summary: episode.summary,
    hook: episode.hook,
  }
}
