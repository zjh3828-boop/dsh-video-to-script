import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { projectDirs, saveProject } from '../lib/project.mjs'
import { normalizeEpisodeScript, renderEpisodeScript } from '../lib/script.mjs'
import { renderTranscriptTxt } from '../lib/asr.mjs'

/** 一集标准样例：两场，动作和台词交替，带一段闪回插叙。 */
export function sampleEpisode(no = 1, title = '半夜的账单') {
  return {
    episode: no,
    title,
    summary: '被继母打了十年的周念，高考前夜等来的不是皮带，而是满身带伤的继母抓住她喊快跑。',
    hook: '门外响起父亲的声音，周念被堵在卧室里。',
    scenes: [
      {
        time: '夜',
        space: '内',
        location: '周念卧室',
        start: '00:00',
        end: '00:40',
        characters: [
          { name: '周念', note: '18岁，白底藏蓝边校服，马尾，额头带汗' },
          { name: '陈瑾', note: '35岁上下，黑色高领毛衣，额角带血' },
        ],
        beats: [
          { type: 'action', text: '台灯下，周念伏在试题卷上写题' },
          { type: 'line', speaker: '周念', kind: 'os', text: '我被继母折磨了整整十年。' },
          { type: 'action', text: '陈瑾跨到周念面前，带血的手扣住周念的肩膀', flashback: true },
          { type: 'line', speaker: '陈瑾', text: '快跑，永远别回来。' },
        ],
      },
      {
        time: '夜',
        space: '外',
        location: '楼道',
        start: '00:40',
        end: '01:12',
        characters: [{ name: '周念' }, { name: '陈瑾' }],
        actions: ['周念扶着墙往下跑'],
        lines: [{ speaker: '周念', kind: 'vo', text: '走廊里只剩脚步声。' }],
      },
    ],
  }
}

/** 在临时目录里造一个有 N 集的假项目，含 project.json、script.json、分集文字稿。 */
export function makeFakeProject(root, { episodes = 2, name = '演示剧' } = {}) {
  const project = {
    version: 1,
    name,
    root,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    source: { path: path.join(root, 'videos'), kind: 'folder', duration: 0 },
    meta: { logline: '一个不想当反派的穿越者。', synopsis: '周念每天都在躲父亲的追捕。', genre: '悬疑', cast: [] },
    episodes: [],
  }
  const dirs = projectDirs(project)
  mkdirSync(dirs.episodes, { recursive: true })
  mkdirSync(dirs.transcripts, { recursive: true })
  mkdirSync(dirs.scripts, { recursive: true })

  for (let index = 0; index < episodes; index += 1) {
    const no = index + 1
    const script = normalizeEpisodeScript(sampleEpisode(no, index === 0 ? '半夜的账单' : '楼道的钥匙'), no)
    const dir = path.join(root, 'episodes', `EP${String(no).padStart(2, '0')}`)
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, 'script.json'), `${JSON.stringify(script, null, 2)}\n`, 'utf8')
    const sentences = [
      { i: 0, start: 2, end: 9, text: '我被继母折磨了整整十年。' },
      { i: 1, start: 9, end: 11, text: '我以为熬过高考就能解脱。' },
    ]
    writeFileSync(path.join(dir, 'transcript.json'), `${JSON.stringify({ sentences })}\n`, 'utf8')
    mkdirSync(path.join(dir, 'frames'), { recursive: true })
    writeFileSync(path.join(dir, 'frames', 'index.json'), `${JSON.stringify({ frames: [] })}\n`, 'utf8')
    writeFileSync(path.join(dirs.transcripts, `第${no}集.txt`), renderTranscriptTxt(no, sentences), 'utf8')
    writeFileSync(path.join(dirs.scripts, `第${no}集.txt`), renderEpisodeScript(script, no), 'utf8')
    project.episodes.push({
      no,
      title: script.title,
      video: path.join(root, 'videos', `第${no}集.mp4`),
      start: 0,
      duration: 130,
      summary: script.summary,
      hook: script.hook,
      frames: 0,
      lines: sentences.length,
    })
  }
  saveProject(project)
  return project
}
