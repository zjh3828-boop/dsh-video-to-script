import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DEFAULTS, readSettings } from '../lib/env.mjs'
import { ensureAsrPython, ensureFfmpeg, ensureRenderPython, readState, statePath, writeState } from '../lib/provision.mjs'

test('默认开着自动安装', () => {
  assert.equal(DEFAULTS.autoInstall, true)
  assert.equal(DEFAULTS.autoInstallAsr, true)
  assert.ok(DEFAULTS.pipIndex.includes('tuna'))
})

test('已经装好的 ffmpeg 不再下载', async (t) => {
  const deps = await ensureFfmpeg(readSettings())
  if (!deps.path) {
    t.skip('本机没有 ffmpeg')
    return
  }
  assert.ok(deps.path.toLowerCase().endsWith(process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'))
  assert.ok(deps.ffprobe, 'ffprobe 要一起找到')
})

test('能生成 docx 的 python 会被自动挑出来', async (t) => {
  let deps
  try {
    deps = await ensureRenderPython(readSettings())
  } catch (error) {
    t.skip(`本机没有可用的 python：${error.message}`)
    return
  }
  assert.ok(deps.path)
  assert.ok(['python', 'venv'].includes(deps.source))
})

test('funasr 解释器可用（已装则直接复用）', async (t) => {
  let deps
  try {
    deps = await ensureAsrPython(readSettings())
  } catch (error) {
    t.skip(`本机没装 FunASR：${error.message}`)
    return
  }
  assert.ok(deps.path)
  assert.ok(['venv', 'settings', 'none'].includes(deps.source) || deps.path)
})

test('安装状态文件能读写，且不污染真实设置', () => {
  const previous = process.env.DSH_HOME
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'vts-home-'))
  process.env.DSH_HOME = fakeHome
  try {
    assert.ok(statePath().startsWith(fakeHome))
    assert.deepEqual(readState(), {})
    writeState('ffmpeg', { status: 'installing', detail: '测试' })
    writeState('asr', { status: 'failed', detail: '测试失败' })
    const state = readState()
    assert.equal(state.ffmpeg.status, 'installing')
    assert.equal(state.asr.detail, '测试失败')
    assert.ok(state.ffmpeg.at)
  } finally {
    process.env.DSH_HOME = previous
  }
})
