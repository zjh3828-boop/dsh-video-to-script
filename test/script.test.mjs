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

test('渲染格式跟成品一致：集名行、【看点】、场次头、动作、闪回', () => {
  const text = renderEpisodeScript(normalizeEpisodeScript(sampleEpisode(), 1), 1)
  assert.ok(text.startsWith('第1集\u3000半夜的账单\n\n【看点】'), text.slice(0, 60))
  assert.ok(text.includes('1-1\u3000夜／内\u3000周念卧室\u3000[00:00-00:40]'))
  assert.ok(text.includes('人物：周念（18岁，白底藏蓝边校服，马尾，额头带汗）、陈瑾（35岁上下，黑色高领毛衣，额角带血）'))
  assert.ok(text.includes('△ 台灯下，周念伏在试题卷上写题'))
  assert.ok(text.includes('周念OS：我被继母折磨了整整十年。'))
  // 闪回插叙：标记跟第一句动作同一行，结束在下一句正常台词前
  assert.ok(text.includes('【闪回】陈瑾跨到周念面前，带血的手扣住周念的肩膀'))
  assert.ok(text.includes('【闪回结束】\n陈瑾：快跑，永远别回来。'))
  // 兼容写法（只给 actions/lines）也要按顺序排
  assert.ok(text.includes('△ 周念扶着墙往下跑\n周念VO：走廊里只剩脚步声。'))
  assert.ok(text.trimEnd().endsWith('【第1集完】'))
})

test('时间码用 分:秒，不用毫秒和小时', () => {
  const text = renderEpisodeScript(normalizeEpisodeScript(sampleEpisode(), 1), 1)
  assert.ok(!/\d{2}:\d{2}:\d{2}\.\d{3}/.test(text), '剧本里不该出现毫秒时间码')
  assert.ok(text.includes('[00:40-01:12]'))
})

test('集名缺失或字数不对会报错', () => {
  assert.ok(validate({ ...sampleEpisode(), title: '' }).issues.some((i) => i.code === 'title-missing'))
  assert.ok(validate({ ...sampleEpisode(), title: '账单' }).issues.some((i) => i.code === 'title-length'))
  assert.ok(validate({ ...sampleEpisode(), title: '半夜的账单和一把车钥匙' }).issues.some((i) => i.code === 'title-length'))
})

test('缺【看点】给建议', () => {
  const { issues, errors } = validate({ ...sampleEpisode(), summary: '' })
  assert.ok(issues.some((i) => i.code === 'points-missing'))
  assert.equal(errors, 0)
})

test('场次号必须和集数对应', () => {
  const script = sampleEpisode()
  script.scenes[1].no = '2-1'
  assert.ok(validate(script).issues.some((i) => i.code === 'scene-no' && i.scene === 2))
})

test('行动线不许用他/她，但「其他」不算', () => {
  const bad = sampleEpisode()
  bad.scenes[0].beats[0] = { type: 'action', text: '他把手机摔在床上' }
  assert.ok(validate(bad).issues.some((i) => i.code === 'action-pronoun'))

  const fine = sampleEpisode()
  fine.scenes[0].beats[0] = { type: 'action', text: '其他人从门口散开' }
  assert.equal(validate(fine).errors, 0)
})

test('人物当集首次出场必须带标注，第二次只写名字', () => {
  const bad = sampleEpisode()
  bad.scenes[0].characters[0].note = ''
  assert.ok(validate(bad).issues.some((i) => i.code === 'character-note'))

  const repeated = sampleEpisode()
  repeated.scenes[1].characters[0].note = '18岁，白底藏蓝边校服'
  const result = validate(repeated)
  assert.ok(result.issues.some((i) => i.code === 'character-note-repeat'))
  assert.equal(result.errors, 0)
})

test('说话人必须在人物行里，男声女声这类占位放行', () => {
  const bad = sampleEpisode()
  bad.scenes[0].beats[1] = { type: 'line', speaker: '路人甲', text: '谁让你进来的。' }
  assert.ok(validate(bad).issues.some((i) => i.code === 'line-speaker-unknown'))

  const fine = sampleEpisode()
  fine.scenes[0].beats[1] = { type: 'line', speaker: '女声', text: '谁让你进来的。' }
  assert.equal(validate(fine).errors, 0)
})

test('缺时间码、止早于起都会报错', () => {
  const missing = sampleEpisode()
  delete missing.scenes[0].start
  assert.ok(validate(missing).issues.some((i) => i.code === 'scene-code'))

  const reversed = sampleEpisode()
  reversed.scenes[1].end = '00:01'
  assert.ok(validate(reversed).issues.some((i) => i.code === 'scene-range'))
})

test('场次过多给建议，不拦', () => {
  const script = sampleEpisode()
  script.scenes = Array.from({ length: 5 }, (_, index) => ({
    ...sampleEpisode().scenes[0],
    start: `00:0${index}`,
    end: `00:0${index}`.replace(/:0(\d)$/, ':5$1'),
  }))
  const { issues, errors } = validate(script)
  assert.ok(issues.some((i) => i.code === 'scenes-many'))
  assert.equal(errors, 0)
})

test('整场闪回在场次头标注，不额外包【闪回】', () => {
  const script = sampleEpisode()
  // 去掉场 1 里的闪回插叙，只看整场闪回的场 2
  script.scenes[0].beats = script.scenes[0].beats.map((beat) => ({ ...beat, flashback: false }))
  script.scenes[1].flashback = true
  delete script.scenes[1].beats
  const text = renderEpisodeScript(normalizeEpisodeScript(script, 1), 1)
  assert.ok(text.includes('1-2\u3000夜／外\u3000楼道（闪回）\u3000[00:40-01:12]'))
  assert.ok(!text.includes('【闪回】'))
})

test('剧本里出现 markdown 标题要报错', () => {
  const withHeading = sampleEpisode()
  withHeading.scenes[0].beats[0] = { type: 'action', text: '# 标题 周念把手机摔在床上' }
  assert.ok(validate(withHeading).issues.some((i) => i.code === 'markdown-heading'))
})

test('集数、场次、人物统计对不对', () => {
  const { stats } = validate(sampleEpisode())
  assert.equal(stats.scenes, 2)
  assert.equal(stats.actions, 3)
  assert.equal(stats.lines, 3)
  assert.equal(stats.characters, 2)
})
