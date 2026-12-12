import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createProject, loadProject, parseEpisodeSelection } from '../lib/project.mjs'
import { splitSentence, normalizeSentences } from '../lib/asr.mjs'

test('选集：单集、区间、混合、数组都认', () => {
  assert.deepEqual(parseEpisodeSelection('5'), [5])
  assert.deepEqual(parseEpisodeSelection('5-8'), [5, 6, 7, 8])
  assert.deepEqual(parseEpisodeSelection('8-5'), [5, 6, 7, 8], '倒着写也认')
  assert.deepEqual(parseEpisodeSelection('1,3,7'), [1, 3, 7])
  assert.deepEqual(parseEpisodeSelection('1-3,20-21'), [1, 2, 3, 20, 21])
  assert.deepEqual(parseEpisodeSelection([5, 9]), [5, 9])
  assert.deepEqual(parseEpisodeSelection(['4-6']), [4, 5, 6])
  assert.deepEqual(parseEpisodeSelection(' 2 、 4 '), [2, 4])
})

test('选集：空表示全做，越界和乱写要报错', () => {
  assert.equal(parseEpisodeSelection(''), null)
  assert.equal(parseEpisodeSelection('all'), null)
  assert.equal(parseEpisodeSelection(null), null)
  assert.throws(() => parseEpisodeSelection('0'), /选集/)
  assert.throws(() => parseEpisodeSelection('abc'), /选集写法看不懂/)
  assert.throws(() => parseEpisodeSelection('3-9', 5), /只有 5 集/)
})

test('单集片段也能只做其中几段', () => {
  const plan = parseEpisodeSelection('2-3')
  assert.deepEqual(plan, [2, 3])
})

test('建项目时只做选中的集，集号保持原样', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'vts-pick-'))
  const source = path.join(root, 'videos')
  mkdirSync(source, { recursive: true })
  for (const name of ['第1集.mp4', '第2集.mp4', '第3集.mp4', '第4集.mp4', '第5集.mp4']) {
    writeFileSync(path.join(source, name), 'x')
  }
  const project = await createProject({
    name: '选集测试',
    sourcePath: source,
    outputRoot: path.join(root, 'out'),
    ffprobe: null,
    only: '2-4',
  })
  assert.deepEqual(project.episodes.map((item) => item.no), [2, 3, 4])
  assert.equal(project.episodes.length, 3)
  assert.ok(project.episodes.every((item) => item.video.endsWith(`第${item.no}集.mp4`)))
  const reloaded = loadProject(project.root)
  assert.deepEqual(reloaded.episodes.map((item) => item.no), [2, 3, 4])
})

test('不选集就是全做，集数不设上限', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'vts-all-'))
  const source = path.join(root, 'videos')
  mkdirSync(source, { recursive: true })
  for (let index = 1; index <= 30; index += 1) writeFileSync(path.join(source, `第${index}集.mp4`), 'x')
  const project = await createProject({
    name: '全量测试',
    sourcePath: source,
    outputRoot: path.join(root, 'out'),
    ffprobe: null,
  })
  assert.equal(project.episodes.length, 30)
  assert.equal(project.episodes[29].no, 30)
})

test('长句按标点切细，时间按字数分配', () => {
  const pieces = splitSentence('马上十点了，他要来了。', 0, 9)
  assert.equal(pieces.length, 2)
  assert.equal(pieces[0].text, '马上十点了，')
  assert.equal(pieces[1].text, '他要来了。')
  assert.equal(pieces[0].start, 0)
  assert.equal(pieces[pieces.length - 1].end, 9)
  assert.ok(pieces[0].end > 0 && pieces[0].end < 9)
})

test('一句话里没有标点就原样返回', () => {
  const pieces = splitSentence('快跑', 3, 4)
  assert.equal(pieces.length, 1)
  assert.deepEqual(pieces[0], { start: 3, end: 4, text: '快跑' })
})

test('只有标点的碎片并回前一句', () => {
  const pieces = splitSentence('嗯。……', 0, 2)
  assert.equal(pieces.length, 1)
  assert.equal(pieces[0].text, '嗯。……')
})

test('normalizeSentences 会继续切分并重排序号', () => {
  const sentences = normalizeSentences([{ start: 0, end: 6, text: '你是谁，从哪来。' }])
  assert.equal(sentences.length, 2)
  assert.deepEqual(sentences.map((item) => item.i), [0, 1])
  assert.equal(sentences[1].end, 6)
})
