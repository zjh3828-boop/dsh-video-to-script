import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

/**
 * Host 接口冒烟：用假 webServer 收下路由，再按真实请求调用，
 * 确认面板拿得到数据、保存设置能落盘、错误路径不 500。
 */

const fakeHome = mkdtempSync(path.join(tmpdir(), 'vts-routes-'))
process.env.DSH_HOME = fakeHome

const { apply } = await import('../index.js')

const routes = new Map()
const ctx = {
  get: (name) => {
    if (name === 'webServer') {
      return {
        register: (route) => {
          routes.set(route.path, route)
          return () => routes.delete(route.path)
        },
      }
    }
    return undefined
  },
  effect: (fn) => {
    const disposer = fn()
    return typeof disposer === 'function' ? disposer : () => {}
  },
  tools: { register: () => () => {} },
}

apply(ctx, {})

async function callGet(route, url = `http://127.0.0.1:1234${route}`) {
  const response = await routes.get(route).resource(new Request(url))
  return { status: response.status, body: await response.json() }
}

async function callPost(route, payload, headers = {}) {
  const body = Buffer.from(JSON.stringify(payload))
  const req = {
    method: 'POST',
    headers: { host: '127.0.0.1:1234', ...headers },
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

test('九个接口都注册上了', () => {
  assert.deepEqual([...routes.keys()].sort(), [
    '/api/video-to-script/delete',
    '/api/video-to-script/install',
    '/api/video-to-script/project',
    '/api/video-to-script/reveal',
    '/api/video-to-script/run',
    '/api/video-to-script/settings',
    '/api/video-to-script/status',
    '/api/video-to-script/update-apply',
    '/api/video-to-script/update-check',
  ])
})

test('GET status 返回依赖、设置、项目', async () => {
  const { status, body } = await callGet('/api/video-to-script/status')
  assert.equal(status, 200)
  assert.equal(body.ok, true)
  assert.equal(typeof body.deps.ffmpeg.ok, 'boolean')
  assert.equal(typeof body.settings.sceneThreshold, 'number')
  assert.ok(Array.isArray(body.projects))
  assert.ok(body.outputRoot)
  assert.ok(body.version)
})

test('POST settings 只收白名单字段并落盘', async () => {
  const { status, body } = await callPost('/api/video-to-script/settings', {
    sceneThreshold: 0.31,
    minFrames: 9,
    hotwords: '百里夜 欧阳婉',
    evil: 'x',
  })
  assert.equal(status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.settings.sceneThreshold, 0.31)
  assert.equal(body.settings.minFrames, 9)
  assert.deepEqual(body.settings.hotwords, ['百里夜', '欧阳婉'])
  assert.equal(body.settings.evil, undefined)
})

test('POST install 拒绝不认识的安装项，不炸', async () => {
  const { status, body } = await callPost('/api/video-to-script/install', { target: 'nope' })
  assert.equal(status, 200)
  assert.equal(body.ok, false)
  assert.match(body.message, /不认识的安装项/)
})

test('POST reveal 对不存在路径返回失败', async () => {
  const { body } = await callPost('/api/video-to-script/reveal', { path: path.join(tmpdir(), 'vts-nowhere-9876') })
  assert.equal(body.ok, false)
})

test('跨站 origin 被挡', async () => {
  const { status } = await callPost('/api/video-to-script/settings', { minFrames: 8 }, { origin: 'https://evil.example' })
  assert.equal(status, 403)
  const get = await callGet('/api/video-to-script/status')
  assert.equal(get.status, 200)
})

test('webServer 晚到也能补注册（真实环境里插件常常先加载）', async () => {
  const late = new Map()
  let available = null
  const lateCtx = {
    get: (name) => (name === 'webServer' ? available : undefined),
    effect: (fn) => {
      const disposer = fn()
      return typeof disposer === 'function' ? disposer : () => {}
    },
    tools: { register: () => () => {} },
  }
  apply(lateCtx, {})
  assert.equal(late.size, 0, '一开始没有 webServer，不该注册')

  available = {
    register: (route) => {
      late.set(route.path, route)
      return () => late.delete(route.path)
    },
  }
  await new Promise((resolve) => setTimeout(resolve, 700))
  assert.equal(late.size, 9, `补注册后应有 9 个接口，实际 ${late.size}`)
})

test('面板能直接建项目：给文件夹和剧名就返回集数', async () => {
  const { mkdtempSync: mk, mkdirSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mk(nodePath.join(tmpdir(), 'vts-panel-project-'))
  const source = nodePath.join(root, 'videos')
  mkdirSync(source, { recursive: true })
  for (let index = 1; index <= 3; index += 1) writeFileSync(nodePath.join(source, `第${index}集.mp4`), 'x')

  const { body } = await callPost('/api/video-to-script/project', {
    name: '面板建的项目',
    source,
    only: '2-3',
    outputRoot: nodePath.join(root, 'out'),
  })
  assert.equal(body.ok, true)
  assert.equal(body.episodes, 2)
  assert.deepEqual([...body.numbers], [2, 3])
  assert.ok(body.root.endsWith('面板建的项目'))
})

test('run 接口对不存在的项目直接报错，不炸', async () => {
  const { body } = await callPost('/api/video-to-script/run', { root: 'Z:\\nope\\nope', step: 'media' })
  assert.equal(body.ok, false)
  assert.match(body.message, /项目/)
})

test('status 带 job 字段，没跑任务时为 null', async () => {
  const { body } = await callGet('/api/video-to-script/status')
  assert.equal(body.job, null)
})

test('写剧本方式点一下就存：direct / agent / 取消', async () => {
  const direct = await callPost('/api/video-to-script/settings', { writeEngine: 'direct' })
  assert.equal(direct.body.ok, true)
  assert.equal(direct.body.settings.writeEngine, 'direct')
  const agent = await callPost('/api/video-to-script/settings', { writeEngine: 'agent' })
  assert.equal(agent.body.settings.writeEngine, 'agent')
  const cleared = await callPost('/api/video-to-script/settings', { writeEngine: '' })
  assert.equal(cleared.body.settings.writeEngine, '')
})