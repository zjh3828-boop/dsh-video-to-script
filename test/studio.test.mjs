import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

process.env.DSH_HOME = mkdtempSync(path.join(tmpdir(), 'vts-studio-home-'))
const { apply } = await import('../index.js')

const routes = new Map()
const ctx = {
  get: (name) => {
    if (name === 'webServer') {
      return { register: (route) => { routes.set(route.path, route); return () => routes.delete(route.path) } }
    }
    if (name === 'llm') {
      return {
        resolveModelInfo: async () => ({ inputModalities: ['image'] }),
        stream: (options) => (async function* stream() {
          const script = {
            title: '十点钟的藤条',
            summary: '高考前一夜，周念在书桌前熬到十点，等着继母十年不变的那根藤条；门开了，陈瑾额角流血，把一张银行卡按进她掌心，说她爸根本不是亲爸，走廊上传来一句念念睡了吗。',
            hook: '门外父亲一句念念睡了吗。',
            scenes: [
              {
                time: '夜', space: '内', location: '周念房间', start: '00:00', end: '00:40',
                characters: [{ name: '周念', note: '18岁，白色校服，长发扎马尾，无伤，手里攥着签字笔' }],
                beats: [
                  { type: 'action', text: '台灯的黄光落在摊开的数学卷子上，卷面写满黑色笔迹。' },
                  { type: 'action', text: '周念伏在书桌前，右手握着的签字笔在草稿纸上划出一道横线。' },
                  { type: 'line', speaker: '周念', kind: 'os', text: '被继母折磨了整整十年，' },
                ],
              },
              {
                time: '夜', space: '内', location: '周念房间', start: '00:40', end: '01:30',
                characters: [{ name: '周念' }, { name: '陈瑾', note: '35岁上下，黑色高领毛衣，短发，额角带血' }],
                beats: [
                  { type: 'action', text: '陈瑾推开房门站在门框里，额角的血痕干在太阳穴上。' },
                  { type: 'line', speaker: '陈瑾', text: '快跑，' },
                  { type: 'action', text: '陈瑾带血的手把一张银行卡按进周念手心。' },
                  { type: 'line', speaker: '陈瑾', text: '永远别回来。' },
                ],
              },
            ],
          }
          yield { type: 'text-delta', index: 0, text: '```json\n' }
          yield { type: 'text-delta', index: 0, text: JSON.stringify(script) }
          yield { type: 'text-delta', index: 0, text: '\n```' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })(),
      }
    }
    if (name === 'attachments') {
      return {
        saveImage: async (input) => ({
          attachmentId: 'img', mediaType: 'image/jpeg', bytes: input.data.length, width: 1, height: 1,
        }),
      }
    }
    if (name === 'agentDefaultModel') {
      return { currentSelection: () => ({ provider: 'fake', model: 'fake-vision' }) }
    }
    return undefined
  },
  effect: (fn) => { const disposer = fn(); return typeof disposer === 'function' ? disposer : () => {} },
  tools: { register: () => () => {} },
}

apply(ctx, {})

function fakeProject() {
  const root = mkdtempSync(path.join(tmpdir(), 'vts-write-'))
  const dir = path.join(root, 'episodes', 'EP01')
  mkdirSync(path.join(dir, 'frames'), { recursive: true })
  mkdirSync(path.join(root, '测试剧_分集剧本'), { recursive: true })
  mkdirSync(path.join(root, '测试剧_分集文字稿'), { recursive: true })
  writeFileSync(path.join(dir, 'frames', '00-00-03.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
  writeFileSync(path.join(dir, 'frames', 'index.json'), JSON.stringify({
    frames: [{ file: '00-00-03.jpg', time: '00:00:03', seconds: 3 }],
    detected: 1,
  }))
  writeFileSync(path.join(dir, 'transcript.json'), JSON.stringify({
    sentences: [
      { start: 7, end: 9, text: '被继母折磨了整整十年，' },
      { start: 27, end: 28, text: '快跑，' },
      { start: 29, end: 30, text: '永远别回来。' },
    ],
    text: '被继母折磨了整整十年，快跑，永远别回来。',
  }))
  writeFileSync(path.join(root, 'project.json'), JSON.stringify({
    name: '测试剧',
    source: '/tmp/source',
    outputRoot: path.dirname(root),
    episodes: [{ no: 1, video: '/tmp/source/第1集.mp4', start: 0, duration: 90 }],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }))
  return root
}

async function post(route, payload) {
  const body = Buffer.from(JSON.stringify(payload))
  const req = {
    method: 'POST',
    headers: { host: '127.0.0.1:1234' },
    async *[Symbol.asyncIterator]() {
      yield body
    },
  }
  return new Promise((resolve) => {
    const res = {
      statusCode: 0,
      writeHead(status) {
        this.statusCode = status
      },
      end(text) {
        resolve({ status: this.statusCode, body: JSON.parse(text) })
      },
    }
    routes.get(route).handler(req, res)
  })
}

test('面板里点「写剧本」：不离开面板，模型返回的 JSON 落成剧本文件', async () => {
  const root = fakeProject()
  const response = await post('/api/video-to-script/run', { root, step: 'write' })
  assert.equal(response.status, 200)
  assert.equal(response.body.ok, true)

  let done = false
  for (let attempt = 0; attempt < 60; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50))
    const status = await routes.get('/api/video-to-script/status').resource(new Request('http://127.0.0.1:1234/api/video-to-script/status'))
    const data = await status.json()
    if (data.job && data.job.finishedAt) {
      assert.equal(data.job.error, '', `写剧本失败：${data.job.error}`)
      done = true
      break
    }
  }
  assert.equal(done, true, '写剧本任务没有结束')

  const { readFile } = await import('node:fs/promises')
  const scriptFile = path.join(root, '测试剧_分集剧本', '第1集.txt')
  const text = await readFile(scriptFile, 'utf8')
  assert.match(text, /第1集/)
  assert.match(text, /【看点】/)
  assert.match(text, /【第1集完】/)
})

test('面板里点「删除」：项目目录和列表项一起消失', async () => {
  const root = fakeProject()
  await post('/api/video-to-script/settings', { outputRoot: path.dirname(root) })
  const before = await routes.get('/api/video-to-script/status').resource(new Request('http://127.0.0.1:1234/api/video-to-script/status'))
  const beforeData = await before.json()
  assert.ok(beforeData.projects.some((item) => item.root.toLowerCase() === root.toLowerCase()), '删除前列表里应有这个项目')

  const response = await post('/api/video-to-script/delete', { root })
  assert.equal(response.status, 200)
  assert.equal(response.body.ok, true, response.body.message)

  const { existsSync } = await import('node:fs')
  assert.equal(existsSync(root), false, '项目目录应该被删掉')

  const after = await routes.get('/api/video-to-script/status').resource(new Request('http://127.0.0.1:1234/api/video-to-script/status'))
  const afterData = await after.json()
  assert.equal(afterData.projects.some((item) => item.root.toLowerCase() === root.toLowerCase()), false, '删除后列表里不该再有它')
})

test('行动线里的「他/她」会被换成具体人名（不靠模型自己改）', async () => {
  const { repairActionPronouns } = await import('../lib/studio.mjs')
  const raw = {
    scenes: [{
      characters: [{ name: '周念', note: '18岁' }],
      beats: [{ type: 'action', text: '她抬头看向门口。' }],
    }],
  }
  const fixed = repairActionPronouns(raw)
  assert.equal(fixed.scenes[0].beats[0].text, '周念抬头看向门口。')
})

test('地名不会被当成说话人', async () => {
  const { looksLikePlace, castProblems } = await import('../lib/studio.mjs')
  assert.equal(looksLikePlace('江城'), true)
  assert.equal(looksLikePlace('周念'), false)
  const episode = {
    scenes: [{
      characters: [{ name: '周念', note: '18岁' }, { name: '江城', note: '45岁' }],
      beats: [{ type: 'line', speaker: '江城', text: '念念开门。' }],
    }],
  }
  const problems = castProblems(episode, ['周念', '陈瑾', '周念父亲'])
  assert.equal(problems.length, 1)
  assert.equal(problems[0].code, 'speaker-place-name')
})

test('同一句话在整集里只出现一次（含被长句包含的短句）', async () => {
  const { dedupeLines } = await import('../lib/studio.mjs')
  const raw = {
    scenes: [
      { beats: [{ type: 'line', speaker: '周念父亲', text: '你妈今天在外面受刺激了，你赶紧把门打开' }] },
      { beats: [{ type: 'line', speaker: '周念父亲', text: '你妈今天在外面受刺激了，你赶紧把门打开' }, { type: 'action', text: '周念低头。' }] },
      { beats: [{ type: 'line', speaker: '周念父亲', text: '你妈今天在外面受刺激了' }] },
    ],
  }
  const fixed = dedupeLines(raw)
  assert.equal(fixed.scenes[0].beats.length, 1)
  assert.equal(fixed.scenes[1].beats.length, 1)
  assert.equal(fixed.scenes[1].beats[0].type, 'action')
  assert.equal(fixed.scenes[2].beats.length, 0)
})

test('一集写坏了不影响其他集：failed 里记下，written 继续', async () => {
  const { runWriteScripts } = await import('../lib/studio.mjs')
  const root = fakeProject()
  const project = JSON.parse((await import('node:fs')).readFileSync(path.join(root, 'project.json'), 'utf8'))
  project.root = root
  project.episodes.push({ no: 2, video: '/tmp/source/第2集.mp4', start: 0, duration: 60 })
  // 第 2 集没有转写，应当进 failed，第 1 集照常写
  const outcome = await runWriteScripts(project, [1, 2], {
    settings: {},
    llm: ctx.get('llm'),
    attachments: ctx.get('attachments'),
    provider: 'fake',
    model: 'fake-vision',
  })
  assert.equal(outcome.written.length, 1)
  assert.equal(outcome.failed.length, 1)
  assert.equal(outcome.failed[0].no, 2)
})

test('写剧本默认走 Agent 框架：子 agent 写完后插件认账', async () => {
  const { writeEpisodeViaAgent, agentPrompt } = await import('../lib/agent-writer.mjs')
  const root = fakeProject()
  const project = JSON.parse((await import('node:fs')).readFileSync(path.join(root, 'project.json'), 'utf8'))
  project.root = root
  const episode = project.episodes[0]

  const promptText = agentPrompt(project, episode, ['周念', '陈瑾'])
  assert.match(promptText, /第 1 集/)
  assert.match(promptText, /周念、陈瑾/)
  assert.match(promptText, /video_script_write/)

  const { writeFileSync } = await import('node:fs')
  const childScript = {
    title: '十点钟的藤条',
    summary: '高考前一夜，周念在书桌前熬到十点，等着继母十年不变的那根藤条；门开了，陈瑾额角流血，把一张银行卡按进她掌心，说她爸根本不是亲爸，走廊上传来一句念念睡了吗。',
    hook: '门外父亲一句念念睡了吗。',
    scenes: [{
      time: '夜', space: '内', location: '周念房间', start: '00:00', end: '01:30',
      characters: [{ name: '周念', note: '18岁，白色校服，长发，无伤，手里攥着笔' }],
      beats: [{ type: 'action', text: '台灯的黄光落在摊开的卷子上，周念握着笔低头写字。' }],
    }],
  }
  const subagents = {
    getProvider: () => ({ capabilities: {} }),
    startActivation: async (spec) => {
      const match = /项目目录：(.+)/.exec(spec.prompt[0].text)
      const projectRoot = match[1].trim()
      writeFileSync(path.join(projectRoot, 'episodes', 'EP01', 'script.json'), JSON.stringify(childScript, null, 2))
      return {
        result: Promise.resolve({ stopReason: 'completed', output: [{ type: 'text', text: '第 1 集完成' }] }),
        dispose: async () => {},
      }
    },
  }
  const agents = { list: () => [{ id: 'session-1' }] }
  const done = await writeEpisodeViaAgent({ project, episode, subagents, agents, cast: ['周念', '陈瑾'] })
  assert.equal(done.no, 1)
  assert.match(done.message, /第 1 集完成/)
})

test('图片按字节预算抽稀：超预算时均匀丢中间、保首尾', async () => {
  const { fitFramesByBytes } = await import('../lib/studio.mjs')
  const frames = [0, 1, 2, 3, 4].map((i) => ({ time: `t${i}`, bytes: 600 }))
  const fitted = fitFramesByBytes(frames, { maxMessageImageBytes: 1500 })
  assert.equal(fitted.length, 2)
  assert.equal(fitted[0].time, 't0')
  assert.equal(fitted[1].time, 't4')
  assert.deepEqual(fitFramesByBytes(frames, {}).length, 5)
})