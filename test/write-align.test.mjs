import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

process.env.DSH_HOME = mkdtempSync(path.join(tmpdir(), 'vts-align-home-'))
mkdirSync(path.join(process.env.DSH_HOME, 'video-to-script'), { recursive: true })
writeFileSync(path.join(process.env.DSH_HOME, 'video-to-script', 'settings.json'), JSON.stringify({
  // 全局设置里的旧热词/别名不该影响任何项目
  nameAliases: { 周淮安: '旧项目人物' },
  hotwords: ['旧项目热词', '陈瑾'],
}))
const { apply } = await import('../index.js')

const tools = new Map()
const ctx = {
  get: () => undefined,
  effect: (fn) => { const disposer = fn(); return typeof disposer === 'function' ? disposer : () => {} },
  tools: { register: (definition) => { tools.set(definition.name, definition); return () => {} } },
}
apply(ctx, {})

function fakeProject() {
  const root = mkdtempSync(path.join(tmpdir(), 'vts-align-'))
  const dir = path.join(root, 'episodes', 'EP01')
  mkdirSync(path.join(dir, 'frames'), { recursive: true })
  writeFileSync(path.join(dir, 'transcript.json'), JSON.stringify({ sentences: [{ start: 1, end: 2, text: '念念开门。' }] }))
  writeFileSync(path.join(root, 'project.json'), JSON.stringify({
    name: '测试剧', source: '/tmp/source', outputRoot: path.dirname(root),
    nameAliases: { 周淮安: '周念父亲' },
    hotwords: ['周念', '陈瑾', '周念父亲'],
    episodes: [{ no: 1, video: '/tmp/source/第1集.mp4', start: 0, duration: 90 }],
  }))
  return root
}

const baseScript = {
  title: '半夜的门铃',
  summary: '高考前夜，被继母折磨了十年的周念刚把台灯拧亮，门外就传来父亲压低嗓门的敲门声，一声比一声急，像要把整栋楼都叫醒。',
  hook: '门外的父亲敲了三下门。',
  scenes: [
    {
      time: '夜', space: '内', location: '周念卧室', start: '00:00', end: '00:40',
      characters: [
        { name: '周念', note: '18岁，白底校服，长发，无伤，手里攥着笔' },
        { name: '周淮安', note: '45岁，父亲，黑色外套，短发，无伤，手里拿着手机' },
      ],
      beats: [
        { type: 'action', text: '她推开门站在门框里，周念站在床边看着。' },
        { type: 'line', speaker: '周淮安', text: '念念开门。' },
        { type: 'action', text: '周念把笔放在卷子边缘，抬头看向门口。' },
      ],
    },
    {
      time: '夜', space: '外', location: '楼道', start: '00:40', end: '01:10',
      characters: [{ name: '周淮安' }],
      beats: [
        { type: 'line', speaker: '周淮安', text: '念念开门。' },
        { type: 'action', text: '周念父亲的影子压在楼梯扶手上，抬手敲了三下门。' },
      ],
    },
  ],
}

test('video_script_write 与直调引擎对齐：去重、代词换人名、人物别名统一', async () => {
  const root = fakeProject()
  const result = await tools.get('video_script_write').execute({
    project: root, episode: 1, script: JSON.parse(JSON.stringify(baseScript)),
  }, {})
  assert.equal(result.written, true, result.markdown)
  const saved = JSON.parse(readFileSync(path.join(root, 'episodes', 'EP01', 'script.json'), 'utf8'))
  const names = saved.scenes.flatMap((scene) => scene.characters.map((item) => item.name))
  assert.ok(names.every((name) => name !== '周淮安'), '别名应统一成周念父亲')
  const lines = saved.scenes.flatMap((scene) => scene.beats.filter((b) => b.type === 'line'))
  assert.equal(lines.length, 1, '同一句台词只应留一次')
  assert.equal(lines[0].speaker, '周念父亲')
  const actions = saved.scenes.flatMap((scene) => scene.beats.filter((b) => b.type === 'action')).map((b) => b.text).join('')
  assert.ok(!/[她她]/.test(actions), '行动线里不该再有代词')
  assert.ok(actions.includes('周念父亲推开门'), '代词应换成人名并统一别名')
})

test('video_script_write 拦住把地名当说话人', async () => {
  const root = fakeProject()
  const bad = JSON.parse(JSON.stringify(baseScript))
  bad.scenes[0].characters.push({ name: '江城', note: '40岁，路人，灰色外套，短发，无伤' })
  bad.scenes[0].beats.push({ type: 'line', speaker: '江城', text: '开门。' })
  const result = await tools.get('video_script_write').execute({ project: root, episode: 1, script: bad }, {})
  assert.equal(result.written, false)
  assert.ok(result.issues.some((item) => item.code === 'speaker-place-name'), result.markdown)
})
