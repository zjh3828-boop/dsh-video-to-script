import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { ensureDir, exists, formatClock, readSettings, run } from './env.mjs'
import { deliverableNames, episodeDir, projectDirs, totalDuration, totalEpisodes } from './project.mjs'
import { readEpisodeScript, renderEpisodeScript } from './script.mjs'
import { readTranscript, renderEntry } from './asr.mjs'
import { auditProject } from './audit.mjs'

/**
 * 导出层：台词文字稿.txt、剧本合集.docx、剧集索引.xlsx、还原说明.docx。
 * 不再产出 md；docx/xlsx 交给 python/render.py（python-docx + openpyxl）。
 *
 * 免责声明（完整版见 DISCLAIMER.md）随每次导出一并写进还原说明的「六、免责声明」：
 * 仅限个人学习研究、不得商用；素材版权归原权利人；机器误差以原片为准；使用者自负后果。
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
    summary: script.summary || '',
    scenes: (script.scenes || []).map((scene) => ({
      time: scene.time || '夜',
      space: scene.space || '内',
      location: scene.location || '待补',
      start: Number(scene.start) || 0,
      end: Number(scene.end) || 0,
      flashback: Boolean(scene.flashback),
      screen: Boolean(scene.screen),
      characters: Array.isArray(scene.characters) ? scene.characters : [],
      beats: Array.isArray(scene.beats) ? scene.beats : [],
    })),
  }
}

function humanDuration(seconds) {
  const total = Math.round(Number(seconds) || 0)
  const hours = Math.floor(total / 3600)
  const minutes = Math.round((total % 3600) / 60)
  if (hours > 0) return `约 ${hours} 小时 ${String(minutes).padStart(2, '0')} 分`
  return `约 ${minutes} 分`
}

function clockLabel() {
  const now = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
}

/** 主要人物表：按出场集数排序，带首次/末次出场。 */
export function buildCastStats(project) {
  const map = new Map()
  for (const episode of project.episodes) {
    const dir = episodeDir(project.root, episode.no, totalEpisodes(project))
    const script = readEpisodeScript(path.join(dir, 'script.json'))
    if (!script) continue
    const names = new Set()
    for (const scene of Array.isArray(script.scenes) ? script.scenes : []) {
      for (const character of Array.isArray(scene.characters) ? scene.characters : []) {
        const name = String((character && character.name) || '').trim()
        if (name) names.add(name)
      }
    }
    for (const name of names) {
      const current = map.get(name) || { name, episodes: 0, first: episode.no, last: episode.no }
      current.episodes += 1
      current.first = Math.min(current.first, episode.no)
      current.last = Math.max(current.last, episode.no)
      map.set(name, current)
    }
  }
  const list = [...map.values()].sort((a, b) => b.episodes - a.episodes || a.first - b.first || a.name.localeCompare(b.name))
  // 只做一两集时没有「出场 2 集以上」的人物，退化成全列，免得人物表空着
  const recurring = list.filter((item) => item.episodes >= 2)
  return recurring.length ? recurring : list
}

export function buildBookSpec(project) {
  const collected = collectEpisodeScripts(project)
  const meta = project.meta || {}
  const episodes = collected.map(({ episode, script, text }) => {
    const scenes = Array.isArray(script.scenes) ? script.scenes : []
    const places = unique(scenes.map((scene) => String(scene.location || '').trim()).filter(Boolean))
    const people = unique(scenes.flatMap((scene) => (Array.isArray(scene.characters) ? scene.characters.map((item) => item.name) : [])))
    const lines = scenes.flatMap((scene, index) => (Array.isArray(scene.beats) ? scene.beats.filter((beat) => beat.type === 'line').map((beat) => ({
      ep: episode.no,
      scene: `${episode.no}-${index + 1}`,
      start: formatClock(Number(scene.start) || 0),
      end: formatClock(Number(scene.end) || 0),
      speaker: beat.speaker || '',
      kind: beat.kind || 'line',
      text: beat.text || '',
    })) : []))
    const lineChars = lines.reduce((total, line) => total + [...line.text].length, 0)
    const firstAction = scenes.flatMap((scene) => (Array.isArray(scene.beats) ? scene.beats.filter((beat) => beat.type === 'action') : [])).map((beat) => beat.text)[0] || ''
    const lastLine = lines.length ? lines[lines.length - 1].text : ''
    return {
      no: episode.no,
      title: script.title || episode.title || `第${episode.no}集`,
      scenes: scenes.length,
      places,
      people,
      summary: (script.summary || episode.summary || firstAction || '').slice(0, 200),
      hook: (script.hook || episode.hook || lastLine || '').slice(0, 200),
      lines: lines.length,
      lineChars,
      text,
      detail: lines,
    }
  })

  return {
    name: project.name,
    genre: String(meta.genre || ''),
    episodeCount: project.episodes.length,
    duration: humanDuration(totalDuration(project)),
    generatedAt: clockLabel(),
    logline: String(meta.logline || ''),
    synopsis: String(meta.synopsis || ''),
    cast: buildCastStats(project),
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

/** 合并版台词文字稿（格式跟成品一致）。 */
export function buildMergedTranscript(project) {
  const lines = [
    `《${project.name}》${'\u3000'}全 ${project.episodes.length} 集台词文字稿`,
    '（FunASR 语音转写，按集分节；[分:秒-分:秒] 为该句起止；机转文本存在同音字误差，以剧本合集为准）',
    `生成时间：${clockLabel()}`,
    '============================================================',
  ]
  let sections = 0
  for (const episode of project.episodes) {
    const transcript = readTranscript(project, episode)
    if (!transcript || !Array.isArray(transcript.sentences) || !transcript.sentences.length) continue
    sections += 1
    lines.push('')
    lines.push(`第${episode.no}集`)
    lines.push('------------------------------')
    for (const sentence of transcript.sentences) {
      lines.push(`[${formatClock(sentence.start)}-${formatClock(sentence.end)}] ${sentence.text}`)
    }
  }
  if (!sections) return null
  lines.push('')
  return `${lines.join('\n')}\n`
}

export function buildNotesSpec(project, spec, written, audit) {
  const source = project.source || {}
  const meta = project.meta || {}
  const settings = readSettings()
  const items = [
    `源视频：\`${source.path || ''}\`（${project.episodes.length} 个${source.kind === 'folder' ? '文件' : '片段'}，总时长 ${spec.duration.replace('约 ', '')}）`,
  ]
  if (meta.genre) items.push(`剧集类型：${meta.genre}`)
  const checkItems = audit
    ? [
      `集数：${audit.scripts}/${audit.episodes} 集有剧本${audit.missing.length ? `；缺 ${audit.missing.slice(0, 20).join('、')}` : ''}。`,
      `台词：${audit.lineCount} 句，${audit.matched} 句在当集转写里找到高相似原文${audit.suspiciousTotal ? `，${audit.suspiciousTotal} 句建议核对` : ''}。`,
      `集名：${audit.duplicates.length ? `有 ${audit.duplicates.length} 组重名（${audit.duplicates.map((item) => item.title).join('、')}）` : '无重名'}。`,
      `人物名：${audit.nameVariants && audit.nameVariants.length ? `${audit.nameVariants.length} 组疑似两种写法（${audit.nameVariants.map((item) => `${item.a}/${item.b}`).join('、')}）` : '无近形重名'}。`,
    ]
    : ['未执行自动自查。']
  return {
    title: `《${project.name}》${spec.episodeCount} 集文字稿 + 分集剧本 还原说明`,
    generatedAt: spec.generatedAt,
    sections: [
      { heading: '一、原料', items },
      {
        heading: '二、处理流程',
        items: [
          '音轨提取：ffmpeg -vn -ac 1 -ar 16000 -c:a pcm_s16le，每集 16k 单声道 wav。',
          '语音识别：FunASR（Paraformer-Large + FSMN-VAD + CT-Punc），开启句级时间戳；人名、地名、专有名词走热词表。',
          `画面抽帧：ffmpeg select='gt(scene,${settings.sceneThreshold || 0.22})' 场景切换检测 + showinfo 取每帧时间码，按时间戳命名；每集 ${settings.minFrames || 8}-${settings.maxFrames || 18} 帧，最长边 ${settings.frameMaxEdge || 800}px。`,
          '画面识别：逐帧读取在场人物、地点、动作、景别、是否闪回/手机屏幕，用来给台词定说话人和场次。',
          '对齐合成：台词按时间戳落进对应场次；场次按地点是否更换划分，画面切换但同地点不另起场；台词只修同音错字和口水音，不新增、不扩写。',
        ],
      },
      {
        heading: '三、交付清单',
        table: [
          ['文件', '内容'],
          ...written.map((file) => [`${path.basename(file)}`, describeDeliverable(file, spec)]),
        ],
      },
      { heading: '四、自查结果', items: checkItems },
      {
        heading: '五、误差提示',
        items: [
          '同音字：机转对易混词（皮带/凭条、戴上/带上等）有误判；剧本正文按上下文修正，纯台词稿保留原样便于核对。',
          '说话人：由画面推断，旁白、群戏可能标错；标「男声」「女声」的即无法确定。',
          '场次时间码：[起-止] 是该场第一帧与最后一帧的时间，场内镜头切换不等于换场。',
          '画面识别：AI 仿真人剧集同一角色不同镜头服装/发型可能不一致，人物标注以当集画面为准。',
        ],
      },
      {
        heading: '六、风险提示',
        items: [
          '本工具仅作为技术辅助工具提供。',
          '工具输出的字幕、文案、脚本内容的版权、合规性、真实性由使用者自行负责。',
          '使用本工具处理视频前，请确保你拥有对应视频的合法使用、转录权限，不得用于侵权、违法内容。',
          '本工具不保证识别准确率、结果无差错，因使用本工具产生的一切后果由使用者自行承担。',
          '详细条款见随附 LICENSE 的「补充风险说明」：本说明作为 MIT License 的补充，不替代、修改 MIT License 本身的条款。',
        ],
      },
    ],
  }
}

function describeDeliverable(file, spec) {
  const name = path.basename(file)
  if (name.endsWith('台词文字稿.txt')) return `${spec.episodeCount} 集纯台词，带每句起止时间码`
  if (name.endsWith('剧本合集.docx')) return '封面 + 剧情简介 + 主要人物 + 分集目录 + 全部集剧本正文'
  if (name.endsWith('剧集索引.xlsx')) return '分集索引（集名/场次/场景/人物/梗概/钩子/台词字数）+ 台词全文表'
  if (name.endsWith('还原说明.docx')) return '本文件'
  if (name.includes('分集剧本')) return `${spec.episodeCount} 个单集剧本`
  if (name.includes('分集文字稿')) return `${spec.episodeCount} 个单集台词稿`
  return ''
}

/** 写全部交付物。 */
export async function exportProject({ project, python, renderScriptPath, signal, meta }) {
  if (meta && typeof meta === 'object') {
    project.meta = { ...(project.meta || {}), ...meta }
  }
  const dirs = projectDirs(project)
  const names = deliverableNames(project)
  ensureDir(dirs.root)
  ensureDir(dirs.transcripts)
  ensureDir(dirs.scripts)

  const spec = buildBookSpec(project)
  if (!spec.episodes.length) {
    throw new Error('还没有任何一集的剧本（script.json），先跑 video_script_write。')
  }

  // 交付前自查：集数齐不齐、集名重不重、台词有没有出处
  const audit = auditProject(project)
  const workDir = ensureDir(path.join(dirs.root, 'work'))
  writeFileSync(path.join(workDir, 'audit.json'), `${JSON.stringify(audit, null, 2)}\n`, 'utf8')

  const written = []

  // 1. 台词文字稿.txt
  const merged = buildMergedTranscript(project)
  if (merged) {
    const linesPath = path.join(dirs.root, names.lines)
    writeFileSync(linesPath, merged, 'utf8')
    written.push(linesPath)
  }

  const script = renderScriptPath || renderEntry()
  if (!exists(script)) throw new Error(`缺少导出脚本：${script}`)
  if (!python) throw new Error('没有可用的 python，docx/xlsx 生成不了。先跑 video_script_doctor。')

  // 2. 剧本合集.docx + 剧集索引.xlsx
  const specPath = path.join(workDir, 'book-spec.json')
  writeFileSync(specPath, `${JSON.stringify(spec, null, 2)}\n`, 'utf8')

  const bookPath = path.join(dirs.root, names.book)
  const indexPath = path.join(dirs.root, names.index)
  const { stdout, stderr } = await run(
    python,
    [script, '--spec', specPath, '--docx', bookPath, '--xlsx', indexPath],
    { timeoutMs: 20 * 60 * 1000, signal },
  )
  if (!exists(bookPath) || !exists(indexPath)) {
    throw new Error(`docx/xlsx 没有生成：\n${String(stderr || stdout).split(/\r?\n/).slice(-8).join('\n')}`)
  }
  // 交付前自查：docx / xlsx 能不能正常打开（对应提示词第六节第 5 条）
  const verifyScript = [
    'import sys',
    'from docx import Document',
    'from openpyxl import load_workbook',
    'Document(sys.argv[1])',
    'load_workbook(sys.argv[2])',
    'print("ok")',
  ].join('\n')
  const verified = await run(python, ['-c', verifyScript, bookPath, indexPath], { timeoutMs: 5 * 60 * 1000, signal, allowFailure: true })
  if (verified.code !== 0) {
    throw new Error(`docx/xlsx 回读失败（文件可能损坏）：\n${String(verified.stderr || '').split(/\r?\n/).slice(-6).join('\n')}`)
  }
  written.push(bookPath, indexPath)

  // 3. 还原说明.docx
  const notesSpec = buildNotesSpec(project, spec, [
    bookPath,
    indexPath,
    ...(merged ? [path.join(dirs.root, names.lines)] : []),
    dirs.scripts,
    dirs.transcripts,
    path.join(dirs.root, names.notes),
  ], audit)
  const notesSpecPath = path.join(workDir, 'notes-spec.json')
  writeFileSync(notesSpecPath, `${JSON.stringify(notesSpec, null, 2)}\n`, 'utf8')
  const notesPath = path.join(dirs.root, names.notes)
  await run(python, [script, '--notes', notesSpecPath, '--out-notes', notesPath], { timeoutMs: 10 * 60 * 1000, signal })
  if (exists(notesPath)) written.push(notesPath)

  project.exportedAt = new Date().toISOString()
  return { written, spec, names, audit, stats: { episodes: spec.episodes.length, lines: spec.lines.length } }
}
