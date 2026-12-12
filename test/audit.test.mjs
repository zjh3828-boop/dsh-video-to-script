import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { auditProject, bestMatchScore, normalizeForMatch } from '../lib/audit.mjs'
import { loadProject } from '../lib/project.mjs'
import { makeFakeProject } from './helpers.mjs'

function scriptPath(root, no) {
  return path.join(root, 'episodes', `EP0${no}`, 'script.json')
}

function rewriteScript(root, no, mutate) {
  const file = scriptPath(root, no)
  const script = JSON.parse(readFileSync(file, 'utf8'))
  mutate(script)
  writeFileSync(file, `${JSON.stringify(script, null, 2)}\n`, 'utf8')
}

function cleanProject() {
  const root = mkdtempSync(path.join(tmpdir(), 'vts-audit-'))
  const project = makeFakeProject(root, { episodes: 2 })
  for (const episode of project.episodes) {
    rewriteScript(root, episode.no, (script) => {
      script.scenes = [
        {
          time: '夜',
          space: '内',
          location: '周念卧室',
          start: 0,
          end: 13,
          flashback: false,
          screen: false,
          characters: [{ name: '周念', note: '18岁，校服' }],
          beats: [
            { type: 'action', text: '周念抬头看向闹钟', speaker: '', kind: 'line', flashback: false },
            { type: 'line', text: '我被继母折磨了整整十年。', speaker: '周念', kind: 'line', flashback: false },
            { type: 'line', text: '我以为熬过高考就能解脱。', speaker: '周念', kind: 'os', flashback: false },
          ],
        },
      ]
    })
  }
  return { root, project: loadProject(root) }
}

test('台词能在转写里找到出处就通过', () => {
  const { project } = cleanProject()
  const audit = auditProject(project)
  assert.equal(audit.lineCount, 4)
  assert.equal(audit.matched, 4)
  assert.equal(audit.suspiciousTotal, 0)
  assert.equal(audit.ok, true)
})

test('编造的台词会被揪出来', () => {
  const { root, project } = cleanProject()
  rewriteScript(root, 1, (script) => {
    script.scenes[0].beats.push({ type: 'line', text: '你根本不是我亲妈，我知道那个秘密。', speaker: '周念', kind: 'line', flashback: false })
  })
  const audit = auditProject(project)
  assert.equal(audit.suspiciousTotal, 1)
  assert.equal(audit.suspicious[0].ep, 1)
  assert.ok(audit.suspicious[0].score < 0.62)
  assert.ok(audit.issues.some((item) => item.code === 'unmatched-lines'))
})

test('集名重复会被报出来', () => {
  const { root, project } = cleanProject()
  rewriteScript(root, 2, (script) => {
    script.title = '半夜的账单'
  })
  const audit = auditProject(project)
  assert.equal(audit.duplicates.length, 1)
  assert.deepEqual(audit.duplicates[0].episodes, [1, 2])
  assert.ok(audit.issues.some((item) => item.code === 'duplicate-titles'))
})

test('没写剧本的集会列出来', () => {
  const { root, project } = cleanProject()
  rmSync(scriptPath(root, 2), { force: true })
  const audit = auditProject(project)
  assert.deepEqual(audit.missing, [2])
  assert.equal(audit.scripts, 1)
  assert.ok(audit.issues.some((item) => item.code === 'missing-scripts'))
})

test('相似度：同一句判 1，胡编判低分', () => {
  const haystack = normalizeForMatch('我被继母折磨了整整十年我以为熬过高考就能解脱')
  assert.equal(bestMatchScore(normalizeForMatch('我被继母折磨了整整十年。'), haystack), 1)
  assert.equal(bestMatchScore(normalizeForMatch('那个男人把钥匙扔在桌上'), haystack) < 0.4, true)
})

test('人物名一字之差会被提示成两种写法', () => {
  const { root, project } = cleanProject()
  rewriteScript(root, 1, (script) => {
    script.scenes[0].characters.push({ name: '陈瑾', note: '35岁上下' })
  })
  rewriteScript(root, 2, (script) => {
    script.scenes[0].characters.push({ name: '沉瑾', note: '35岁上下' })
  })
  const audit = auditProject(project)
  assert.equal(audit.nameVariants.length, 1)
  assert.deepEqual([audit.nameVariants[0].a, audit.nameVariants[0].b].sort(), ['沉瑾', '陈瑾'].sort())
  assert.ok(audit.issues.some((item) => item.code === 'name-variants'))
})
