import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { readSettings, resolvePython, run } from '../lib/env.mjs'
import { buildBookSpec, buildCastStats, exportProject } from '../lib/export.mjs'
import { deliverableNames, loadProject } from '../lib/project.mjs'
import { makeFakeProject } from './helpers.mjs'

function tempProject(options) {
  const root = mkdtempSync(path.join(tmpdir(), 'vts-export-'))
  makeFakeProject(root, options)
  return loadProject(root)
}

test('合集 spec 带集数、时长、类型、人物统计', () => {
  const project = tempProject({ episodes: 2 })
  const spec = buildBookSpec(project)
  assert.equal(spec.name, '演示剧')
  assert.equal(spec.episodeCount, 2)
  assert.equal(spec.genre, '悬疑')
  assert.match(spec.duration, /约 4 分|约 5 分/)
  assert.equal(spec.episodes.length, 2)
  assert.equal(spec.episodes[0].title, '半夜的账单')
  assert.equal(spec.episodes[0].scenes, 2)
  assert.deepEqual(spec.episodes[0].places, ['周念卧室', '楼道'])
  assert.equal(spec.lines.length, 6)
  assert.ok(spec.lines.every((row) => /^\d{2}:\d{2}$/.test(row.start) && /^\d{2}:\d{2}$/.test(row.end)))
})

test('主要人物按出场集数统计首次/末次', () => {
  const project = tempProject({ episodes: 2 })
  const cast = buildCastStats(project)
  const zhou = cast.find((item) => item.name === '周念')
  assert.ok(zhou)
  assert.equal(zhou.episodes, 2)
  assert.equal(zhou.first, 1)
  assert.equal(zhou.last, 2)
  assert.ok(cast.every((item) => item.episodes >= 2), '只列 2 集以上的人物')
  assert.equal(cast[0].episodes, 2, '出场最多的排最前')
})

test('交付物只有一个剧本合集 docx，不再有 txt / xlsx / 还原说明 / md', async () => {
  const project = tempProject({ episodes: 2 })
  const names = deliverableNames(project)
  assert.equal(names.book, '演示剧_2集剧本合集.docx')
  assert.equal(names.lines, undefined)
  assert.equal(names.index, undefined)
  assert.equal(names.notes, undefined)
  assert.equal(names.transcriptsDir, undefined)
  assert.equal(names.scriptsDir, undefined)

  const python = resolvePython(readSettings())
  if (!python.path) {
    test.skip('本机没有可用的 python')
    return
  }
  const result = await exportProject({ project, python: python.path })
  assert.deepEqual(result.written, [path.join(project.root, names.book)])
  assert.ok(existsSync(path.join(project.root, names.book)), '合集 docx 没生成')
  for (const extra of [
    '演示剧_2集台词文字稿.txt',
    '演示剧_剧集索引.xlsx',
    '演示剧_还原说明.docx',
    '演示剧_分集文字稿',
    '演示剧_分集剧本',
    '剧本合集.md',
  ]) {
    assert.equal(existsSync(path.join(project.root, extra)), false, `${extra} 不该再产出`)
  }
})

test('docx 结构与成品一致：封面、简介、人物表、目录、正文', async () => {
  const project = tempProject({ episodes: 2 })
  const names = deliverableNames(project)
  const python = resolvePython(readSettings())
  if (!python.path) {
    test.skip('本机没有可用的 python')
    return
  }
  await exportProject({ project, python: python.path })
  const check = [
    'import json, sys',
    'from docx import Document',
    'doc = Document(sys.argv[1])',
    'paras = [p.text for p in doc.paragraphs if p.text.strip()]',
    'tables = doc.tables',
    'print(json.dumps({',
    '  "title": paras[0],',
    '  "episodesLine": paras[1],',
    '  "sections": [p for p in paras if p in ("剧情简介", "主要人物", "分集目录")],',
    '  "tableHeader": [c.text for c in tables[0].rows[0].cells] if tables else [],',
    '  "castRows": [[c.text for c in row.cells] for row in tables[0].rows[1:]] if tables else [],',
    '  "hasPoint": any(p.startswith("【看点】") for p in paras),',
    '  "hasAction": any(p.strip().startswith("△ 台灯下") for p in paras),',
    '  "hasEnd": any(p.strip() == "【第1集完】" for p in paras),',
    '  "hasSceneHead": any("夜／内" in p and "[00:00-00:40]" in p for p in paras),',
    '}, ensure_ascii=False))',
  ].join('\n')
  const { stdout } = await run(python.path, ['-c', check, path.join(project.root, names.book)])
  const data = JSON.parse(stdout.trim().split(/\r?\n/).pop())
  assert.equal(data.title, '《演示剧》')
  assert.equal(data.episodesLine, '全 2 集 分集剧本')
  assert.deepEqual(data.sections, ['剧情简介', '主要人物', '分集目录'])
  assert.deepEqual(data.tableHeader, ['人物', '出场集数', '首次出场', '末次出场'])
  const zhouRow = data.castRows.find((row) => row[0] === '周念')
  assert.deepEqual(zhouRow, ['周念', '2', '第1集', '第2集'])
  assert.equal(data.hasPoint, true)
  assert.equal(data.hasAction, true)
  assert.equal(data.hasEnd, true)
  assert.equal(data.hasSceneHead, true)
})

test('合集最后一页带风险提示（原还原说明里的免责声明）', async () => {
  const project = tempProject({ episodes: 1 })
  const names = deliverableNames(project)
  const python = resolvePython(readSettings())
  if (!python.path) {
    test.skip('本机没有可用的 python')
    return
  }
  await exportProject({ project, python: python.path })
  const check = [
    'import json, sys',
    'from docx import Document',
    'doc = Document(sys.argv[1])',
    'paras = [p.text for p in doc.paragraphs if p.text.strip()]',
    'joined = "\\n".join(paras)',
    'print(json.dumps({',
    '  "hasSection": any(p == "风险提示" for p in paras),',
    '  "hasRightsRisk": "版权、合规性、真实性由使用者自行负责" in joined,',
    '  "hasPermission": "合法使用、转录权限" in joined,',
    '  "selfRisk": "由使用者自行承担" in joined,',
    '  "mitSupplement": "MIT License 的补充" in joined,',
    '}, ensure_ascii=False))',
  ].join('\n')
  const { stdout } = await run(python.path, ['-c', check, path.join(project.root, names.book)])
  const data = JSON.parse(stdout.trim().split(/\r?\n/).pop())
  assert.equal(data.hasSection, true)
  assert.equal(data.hasRightsRisk, true)
  assert.equal(data.hasPermission, true)
  assert.equal(data.selfRisk, true)
  assert.equal(data.mitSupplement, true)
})

test('没有剧本时导出要报错', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'vts-empty-'))
  makeFakeProject(root, { episodes: 0 })
  const project = loadProject(root)
  const python = resolvePython(readSettings())
  await assert.rejects(() => exportProject({ project, python: python.path || 'python' }), /还没有任何一集/)
})
