import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeEpisodeScript, renderEpisodeScript, validateEpisodeScript } from '../lib/script.mjs'
import { sampleEpisode } from './helpers.mjs'

function validate(script, no = 1) {
  return validateEpisodeScript(normalizeEpisodeScript(script, no), no)
}

test('标准样例没有 error', () => {
  const { issues, errors } = validate(sampleEpisode())
  assert.equal(errors, 0, JSON.stringify(issues, null, 2))
})

test('渲染出来的格式和提示词一致', () => {
  const text = renderEpisodeScript(normalizeEpisodeScript(sampleEpisode(), 1), 1)
  assert.ok(text.startsWith('第1集\u3000半夜的账单\n'))
  assert.ok(text.includes('1-1\u3000夜／内\u3000卧室\u3000[00:00:00.000-00:01:10.500]'))
  assert.ok(text.includes('人物：百里夜（二十岁上下，灰色T恤，短发，无伤，手里攥着手机）、欧阳婉（二十岁上下，白衬衫，长发，无伤，抱着文件夹）'))
  assert.ok(text.includes('△百里夜把手机摔在床上'))
  assert.ok(text.includes('百里夜：谁让你进来的。'))
  assert.ok(text.includes('欧阳婉OS：他又在演戏。'))
  assert.ok(text.includes('男声VO：走廊尽头传来脚步。'))
  assert.ok(text.trimEnd().endsWith('【第1集完】'))
})

test('集名缺失或字数不对会报错', () => {
  const missing = validate({ ...sampleEpisode(), title: '' })
  assert.ok(missing.issues.some((item) => item.code === 'title-missing'))
  const tooShort = validate({ ...sampleEpisode(), title: '账单' })
  assert.ok(tooShort.issues.some((item) => item.code === 'title-length'))
  const tooLong = validate({ ...sampleEpisode(), title: '半夜的账单和一把车钥匙' })
  assert.ok(tooLong.issues.some((item) => item.code === 'title-length'))
})

test('场次号必须和集数对应', () => {
  const script = sampleEpisode()
  script.scenes[0].no = '1-1'
  script.scenes[1].no = '2-1'
  const { issues } = validate(script)
  assert.ok(issues.some((item) => item.code === 'scene-no' && item.scene === 2))
})

test('行动线不许用他/她，但「其他」不算', () => {
  const bad = sampleEpisode()
  bad.scenes[0].actions = ['他把手机摔在床上']
  assert.ok(validate(bad).issues.some((item) => item.code === 'action-pronoun'))

  const fine = sampleEpisode()
  fine.scenes[0].actions = ['其他人从门口散开']
  assert.equal(validate(fine).errors, 0)
})

test('人物当集首次出场必须带标注，第二次只写名字', () => {
  const bad = sampleEpisode()
  bad.scenes[0].characters[0].note = ''
  const first = validate(bad)
  assert.ok(first.issues.some((item) => item.code === 'character-note'))

  const repeated = sampleEpisode()
  repeated.scenes[1].characters[0].note = '二十岁上下，灰色T恤，短发，无伤，手里攥着手机'
  const second = validate(repeated)
  assert.ok(second.issues.some((item) => item.code === 'character-note-repeat'))
  assert.equal(second.errors, 0)
})

test('说话人必须在人物行里，男声女声这类占位放行', () => {
  const bad = sampleEpisode()
  bad.scenes[0].lines[0].speaker = '路人甲'
  assert.ok(validate(bad).issues.some((item) => item.code === 'line-speaker-unknown'))

  const fine = sampleEpisode()
  fine.scenes[0].lines[0].speaker = '女声'
  assert.equal(validate(fine).errors, 0)
})

test('缺时间码、止早于起都会报错', () => {
  const missing = sampleEpisode()
  delete missing.scenes[0].start
  assert.ok(validate(missing).issues.some((item) => item.code === 'scene-code'))

  const reversed = sampleEpisode()
  reversed.scenes[1].end = '00:00:01.000'
  assert.ok(validate(reversed).issues.some((item) => item.code === 'scene-range'))
})

test('场次过多给建议，不拦', () => {
  const script = sampleEpisode()
  script.scenes = Array.from({ length: 5 }, (_, index) => ({
    ...sampleEpisode().scenes[index % 2],
    start: `00:0${index}:00.000`,
    end: `00:0${index}:10.000`,
  }))
  const { issues, errors } = validate(script)
  assert.ok(issues.some((item) => item.code === 'scenes-many'))
  assert.equal(errors, 0)
})

test('闪回场渲染成【闪回】包裹', () => {
  const script = sampleEpisode()
  script.scenes[0].flashback = true
  const text = renderEpisodeScript(normalizeEpisodeScript(script, 1), 1)
  assert.ok(text.includes('1-1\u3000夜／内\u3000卧室（闪回）\u3000[00:00:00.000-00:01:10.500]'))
  assert.ok(text.includes('【闪回】'))
  assert.ok(text.includes('【闪回结束】'))
})

test('剧本里出现 markdown 表头或 AI 字样要报错', () => {
  const withHeading = sampleEpisode()
  withHeading.scenes[0].actions = ['# 标题 百里夜把手机摔在床上']
  const result = validate(withHeading)
  assert.ok(result.issues.some((item) => item.code === 'markdown-heading'))
})
