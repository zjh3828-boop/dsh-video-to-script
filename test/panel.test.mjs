import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { readSettings } from '../lib/env.mjs'
import { depsStatus, latestProject, listProjects, publicSettings, revealPath, sanitizeSettingsPatch } from '../lib/panel.mjs'
import { makeFakeProject } from './helpers.mjs'

test('设置白名单：不认识的字段丢掉', () => {
  const patch = sanitizeSettingsPatch({
    outputRoot: 'D:\\剧\\输出',
    hotwords: '百里夜，欧阳婉  叶梦星',
    sceneThreshold: '0.3',
    minFrames: '10',
    maxFrames: '20',
    autoInstall: 0,
    evil: 'rm -rf',
    pipIndex: ' https://mirror.example/simple ',
  })
  assert.deepEqual(patch.hotwords, ['百里夜', '欧阳婉', '叶梦星'])
  assert.equal(patch.sceneThreshold, 0.3)
  assert.equal(patch.minFrames, 10)
  assert.equal(patch.maxFrames, 20)
  assert.equal(patch.autoInstall, false)
  assert.equal(patch.evil, undefined)
  assert.equal(patch.pipIndex, 'https://mirror.example/simple')
})

test('数值收敛：阈值夹在 0.01-1，帧数上下限交换', () => {
  const patch = sanitizeSettingsPatch({ sceneThreshold: 9, minFrames: 30, maxFrames: 5 })
  assert.equal(patch.sceneThreshold, 1)
  assert.equal(patch.minFrames, 5)
  assert.equal(patch.maxFrames, 30)
})

test('publicSettings 只吐面板需要的字段', () => {
  const settings = readSettings()
  const view = publicSettings(settings)
  assert.ok(Array.isArray(view.hotwords))
  assert.equal(typeof view.sceneThreshold, 'number')
  assert.equal(view.autoInstall, settings.autoInstall !== false)
  assert.equal(view.pythonPath, undefined)
})

test('项目列表读得出集数和交付进度', () => {
  const parent = mkdtempSync(path.join(tmpdir(), 'vts-projects-'))
  makeFakeProject(path.join(parent, '演示剧'), { episodes: 2, name: '演示剧' })
  const { outputRoot, projects } = listProjects(parent)
  assert.equal(outputRoot, parent)
  assert.equal(projects.length, 1)
  assert.equal(projects[0].name, '演示剧')
  assert.equal(projects[0].episodes, 2)
  assert.equal(projects[0].scripts, 2)
  assert.equal(projects[0].transcripts, 2)
  assert.equal(projects[0].exported, false)
})

test('空目录不炸', () => {
  const parent = mkdtempSync(path.join(tmpdir(), 'vts-empty-'))
  assert.deepEqual(listProjects(parent).projects, [])
  assert.deepEqual(listProjects(path.join(parent, 'nope')).projects, [])
})

test('依赖现状能读出来（ffmpeg 装过就该是 ok）', async () => {
  const deps = await depsStatus(readSettings(), { force: true })
  assert.equal(typeof deps.ffmpeg.ok, 'boolean')
  assert.ok(deps.ffmpeg.ok, '测试机上应该已经有 ffmpeg')
  assert.ok(deps.ffmpeg.path)
  assert.match(String(deps.ffmpeg.version), /\d+\.\d+/)
  assert.equal(typeof deps.asr.ok, 'boolean')
})

test('项目列表按更新时间倒序，能取到最近的项目', () => {
  const previous = process.env.DSH_HOME
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'vts-home-'))
  process.env.DSH_HOME = fakeHome
  try {
    const parent = mkdtempSync(path.join(tmpdir(), 'vts-latest-'))
    const first = makeFakeProject(path.join(parent, '旧项目'), { episodes: 2, name: '旧项目' })
    const second = makeFakeProject(path.join(parent, '新项目'), { episodes: 3, name: '新项目' })
    const oldFile = path.join(first.root, 'project.json')
    const newFile = path.join(second.root, 'project.json')
    const oldJson = JSON.parse(readFileSync(oldFile, 'utf8'))
    oldJson.updatedAt = '2026-12-01T00:00:00.000Z'
    writeFileSync(oldFile, JSON.stringify(oldJson))
    const newJson = JSON.parse(readFileSync(newFile, 'utf8'))
    newJson.updatedAt = '2026-12-12T00:00:00.000Z'
    writeFileSync(newFile, JSON.stringify(newJson))

    const latest = latestProject(parent)
    assert.ok(latest)
    assert.equal(latest.project.name, '新项目')
    assert.equal(latest.projects[0].name, '新项目')
    assert.equal(latest.projects.length, 2)
  } finally {
    process.env.DSH_HOME = previous
  }
})

test('reveal 不存在的路径返回失败，不抛异常', async () => {
  const result = await revealPath(path.join(tmpdir(), 'vts-nope-12345'))
  assert.equal(result.ok, false)
})

test('reveal 只允许交付目录和插件数据目录', async () => {
  const outside = await revealPath(path.join(tmpdir(), 'vts-outside-12345'), { create: true })
  assert.equal(outside.ok, false)
  assert.match(outside.message, /只允许打开/)

  const previous = process.env.DSH_HOME
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'vts-home-'))
  process.env.DSH_HOME = fakeHome
  try {
    const target = path.join(fakeHome, 'video-to-script', '交付目录')
    const result = await revealPath(target, { create: true })
    assert.equal(result.ok, true)
    assert.equal(existsSync(target), true)
  } finally {
    process.env.DSH_HOME = previous
  }
})
