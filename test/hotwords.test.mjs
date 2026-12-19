import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createProject } from '../lib/project.mjs'

test('新项目单独保存自己的热词，不传时不留字段', async () => {
  const base = mkdtempSync(path.join(tmpdir(), 'vts-hotwords-'))
  const source = path.join(base, '源视频')
  mkdirSync(source, { recursive: true })
  writeFileSync(path.join(source, '第1集.mp4'), '')
  const project = await createProject({
    name: '新剧', sourcePath: source, outputRoot: path.join(base, 'out'), hotwords: ['甲', ' 乙 ', '甲', ''],
  })
  assert.deepEqual(project.hotwords, ['甲', '乙'])
  const saved = JSON.parse(readFileSync(path.join(project.root, 'project.json'), 'utf8'))
  assert.deepEqual(saved.hotwords, ['甲', '乙'])

  const plain = await createProject({
    name: '旧剧', sourcePath: source, outputRoot: path.join(base, 'out'),
  })
  assert.equal('hotwords' in plain, false)
})
