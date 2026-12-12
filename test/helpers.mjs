import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { saveProject } from '../lib/project.mjs'
import { normalizeEpisodeScript, renderEpisodeScript } from '../lib/script.mjs'

/** 一集标准样例：两场，人物首次出场带标注，男女主 + 一个男声占位。 */
export function sampleEpisode(no = 1, title = '半夜的账单') {
  return {
    episode: no,
    title,
    summary: '百里夜被系统逼着演反派，欧阳婉撞破现场。',
    hook: '叶梦星把车钥匙塞给他，让他去地下车库。',
    scenes: [
      {
        time: '夜',
        space: '内',
        location: '卧室',
        start: '00:00:00.000',
        end: '00:01:10.500',
        characters: [
          { name: '百里夜', note: '二十岁上下，灰色T恤，短发，无伤，手里攥着手机' },
          { name: '欧阳婉', note: '二十岁上下，白衬衫，长发，无伤，抱着文件夹' },
        ],
        actions: ['百里夜把手机摔在床上'],
        lines: [
          { speaker: '百里夜', text: '谁让你进来的。' },
          { speaker: '欧阳婉', kind: 'os', text: '他又在演戏。' },
        ],
      },
      {
        time: '夜',
        space: '外',
        location: '楼道',
        start: '00:01:10.500',
        end: '00:02:10.000',
        characters: [
          { name: '百里夜' },
          { name: '叶梦星', note: '三十岁上下，黑西装，马尾，无伤，握着车钥匙' },
        ],
        actions: ['叶梦星把车钥匙塞进百里夜手里'],
        lines: [
          { speaker: '叶梦星', text: '车在楼下。' },
          { speaker: '男声', kind: 'vo', text: '走廊尽头传来脚步。' },
        ],
      },
    ],
  }
}

/** 在临时目录里造一个有 N 集的假项目，含 project.json、script.json、分集文字稿。 */
export function makeFakeProject(root, { episodes = 2, name = '测试剧' } = {}) {
  mkdirSync(path.join(root, 'episodes'), { recursive: true })
  mkdirSync(path.join(root, '分集文字稿'), { recursive: true })
  mkdirSync(path.join(root, '分集剧本'), { recursive: true })
  const project = {
    version: 1,
    name,
    root,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    source: { path: root, kind: 'folder', duration: 0 },
    meta: { logline: '一个不想当反派的穿越者。', synopsis: '百里夜每天都在躲系统任务。', cast: [] },
    episodes: [],
  }
  for (let index = 0; index < episodes; index += 1) {
    const no = index + 1
    const script = normalizeEpisodeScript(sampleEpisode(no, index === 0 ? '半夜的账单' : '楼道的钥匙'), no)
    const dir = path.join(root, 'episodes', `EP${String(no).padStart(2, '0')}`)
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, 'script.json'), `${JSON.stringify(script, null, 2)}\n`, 'utf8')
    writeFileSync(path.join(dir, 'transcript.json'), `${JSON.stringify({ sentences: [{ i: 0, start: 0, end: 1.5, text: '谁让你进来的。' }] })}\n`, 'utf8')
    mkdirSync(path.join(dir, 'frames'), { recursive: true })
    writeFileSync(path.join(dir, 'frames', 'index.json'), `${JSON.stringify({ frames: [] })}\n`, 'utf8')
    writeFileSync(
      path.join(root, '分集文字稿', `第${no}集.txt`),
      `第${no}集\n\n[00:00:00.000 - 00:00:01.500] 谁让你进来的。\n`,
      'utf8',
    )
    writeFileSync(path.join(root, '分集剧本', `第${no}集.txt`), renderEpisodeScript(script, no), 'utf8')
    project.episodes.push({
      no,
      title: script.title,
      video: path.join(root, 'videos', `第${no}集.mp4`),
      start: 0,
      duration: 130,
      summary: script.summary,
      hook: script.hook,
      frames: 0,
      lines: 2,
    })
  }
  saveProject(project)
  return project
}
