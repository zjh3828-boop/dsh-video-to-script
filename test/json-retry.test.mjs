import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const studio = await import('../lib/studio.mjs')

function fakeProject() {
  const root = mkdtempSync(path.join(tmpdir(), 'vts-json-retry-'))
  const dir = path.join(root, 'episodes', 'EP01')
  mkdirSync(path.join(dir, 'frames'), { recursive: true })
  writeFileSync(path.join(dir, 'frames', '00-00-03.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
  writeFileSync(path.join(dir, 'frames', 'index.json'), JSON.stringify({ frames: [{ file: '00-00-03.jpg', time: '00:00:03', seconds: 3 }] }))
  writeFileSync(path.join(dir, 'transcript.json'), JSON.stringify({ sentences: [{ start: 1, end: 2, text: '开门。' }] }))
  writeFileSync(path.join(root, 'project.json'), JSON.stringify({
    name: '测试剧', source: '/tmp/s', outputRoot: path.dirname(root),
    episodes: [{ no: 1, video: '/tmp/s/第1集.mp4', start: 0, duration: 90 }],
  }))
  return { root, dir }
}

const good = {
  title: '半夜的门铃',
  summary: '高考前夜，被继母折磨了十年的周念刚把台灯拧亮，门外就传来父亲压低嗓门的敲门声，一声比一声急，像要把整栋楼都叫醒。',
  hook: '门外的父亲敲了三下门。',
  scenes: [{
    time: '夜', space: '内', location: '周念卧室', start: '00:00', end: '00:40',
    characters: [{ name: '周念', note: '18岁，白底校服，长发，无伤，手里攥着笔' }],
    beats: [{ type: 'action', text: '周念坐在书桌前，手里的笔停在卷子边缘。' }, { type: 'line', speaker: '周念', kind: 'os', text: '开门。' }],
  }],
}

test('模型第一遍吐出坏 JSON，直调引擎自动带着原文重来一次', async () => {
  const { root, dir } = fakeProject()
  const project = JSON.parse(readFileSync(path.join(root, 'project.json'), 'utf8'))
  project.root = root
  let calls = 0
  const llm = {
    resolveModelInfo: async () => ({ inputModalities: ['image'] }),
    stream: () => (async function* () {
      calls += 1
      if (calls === 1) {
        yield { type: 'text-delta', index: 0, text: '{"title": "半夜的门铃", "summary": "缺逗号" "hook": "x"}' }
      } else {
        yield { type: 'text-delta', index: 0, text: JSON.stringify(good) }
      }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })(),
  }
  const attachments = { saveImage: async () => ({}), imageLimits: {} }
  const outcome = await studio.runWriteScripts(project, [1], {
    settings: {}, llm, attachments, provider: 'fake', model: 'fake',
  })
  assert.equal(outcome.failed.length, 0, JSON.stringify(outcome.failed))
  assert.equal(outcome.written.length, 1)
  assert.ok(calls >= 2, '应当重试了一次')
  const saved = JSON.parse(readFileSync(path.join(dir, 'script.json'), 'utf8'))
  assert.equal(saved.title, '半夜的门铃')
})
