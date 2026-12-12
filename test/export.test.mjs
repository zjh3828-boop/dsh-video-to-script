import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { readSettings, resolvePython, run } from '../lib/env.mjs'
import { buildBookMarkdown, buildBookSpec, exportProject } from '../lib/export.mjs'
import { loadProject } from '../lib/project.mjs'
import { makeFakeProject } from './helpers.mjs'

function tempProject(options) {
  const root = mkdtempSync(path.join(tmpdir(), 'vts-export-'))
  makeFakeProject(root, options)
  return loadProject(root)
}

test('合集 spec 汇总集数、场景、人物、台词', () => {
  const project = tempProject({ episodes: 2 })
  const spec = buildBookSpec(project)
  assert.equal(spec.episodes.length, 2)
  assert.equal(spec.episodes[0].title, '半夜的账单')
  assert.equal(spec.episodes[0].scenes, 2)
  assert.deepEqual(spec.episodes[0].places, ['卧室', '楼道'])
  assert.ok(spec.episodes[0].people.includes('百里夜'))
  assert.equal(spec.lines.length, 8)
  assert.ok(spec.cast.some((person) => person.name === '百里夜' && person.note.includes('灰色T恤')))
  assert.ok(spec.lines.every((row) => typeof row.text === 'string' && row.text.length > 0))
})

test('合集 markdown 有简介、人物表、目录、正文', () => {
  const project = tempProject({ episodes: 2 })
  const markdown = buildBookMarkdown(buildBookSpec(project))
  assert.ok(markdown.includes('## 剧情简介'))
  assert.ok(markdown.includes('## 人物表'))
  assert.ok(markdown.includes('## 分集目录'))
  assert.ok(markdown.includes('## 正文'))
  assert.ok(markdown.includes('第1集\u3000半夜的账单'))
  assert.ok(markdown.includes('【第1集完】'))
})

test('导出真的生成 docx 和 xlsx，并且 python 能打开', async () => {
  const project = tempProject({ episodes: 2 })
  const python = resolvePython(readSettings())
  if (!python.path) {
    test.skip('本机没有可用的 python')
    return
  }
  const result = await exportProject({ project, python: python.path })
  for (const name of ['剧本合集.docx', '剧集索引.xlsx', '剧本合集.md']) {
    const file = path.join(project.root, name)
    assert.ok(existsSync(file), `${name} 没生成`)
    assert.ok(readFileSync(file).length > 200, `${name} 太小`)
  }
  const linesFile = path.join(project.root, '台词文字稿.txt')
  assert.ok(existsSync(linesFile), '台词文字稿.txt 没生成')
  assert.ok(readFileSync(linesFile, 'utf8').includes('谁让你进来的。'), '台词文字稿.txt 内容不对')
  assert.ok(result.written.length >= 4)

  const check = [
    'import json, sys',
    'from docx import Document',
    'from openpyxl import load_workbook',
    'doc = Document(sys.argv[1])',
    'texts = [p.text for p in doc.paragraphs]',
    'joined = "\\n".join(texts)',
    'wb = load_workbook(sys.argv[2])',
    'sheet = wb["剧集索引"]',
    'rows = sheet.max_row',
    'print(json.dumps({"docxParas": len(texts), "hasTitle": "半夜的账单" in joined, "hasEnd": "【第1集完】" in joined, "sheets": wb.sheetnames, "rows": rows, "header": [c.value for c in sheet[1]]}, ensure_ascii=False))',
  ].join('\n')
  const { stdout } = await run(python.path, ['-c', check, path.join(project.root, '剧本合集.docx'), path.join(project.root, '剧集索引.xlsx')])
  const data = JSON.parse(stdout.trim().split(/\r?\n/).pop())
  assert.equal(data.hasTitle, true)
  assert.equal(data.hasEnd, true)
  assert.deepEqual(data.sheets, ['剧集索引', '全部台词'])
  assert.equal(data.rows, 3)
  assert.deepEqual(data.header, ['集数', '集名', '场次数', '场景', '出场人物', '本集梗概', '结尾钩子', '台词字数'])
})

test('没有剧本时导出要报错', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'vts-empty-'))
  makeFakeProject(root, { episodes: 0 })
  const project = loadProject(root)
  const python = resolvePython(readSettings())
  await assert.rejects(() => exportProject({ project, python: python.path || 'python' }), /还没有任何一集/)
})
