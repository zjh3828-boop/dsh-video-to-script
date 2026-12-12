import test from 'node:test'
import assert from 'node:assert/strict'
import { dedupeCloseFrames, MIN_FRAME_GAP, naturalCompare, parseShowinfoTimes, pickEvenly } from '../lib/media.mjs'
import { planEpisodes } from '../lib/project.mjs'

test('文件名按第1集、第2集、第10集的自然顺序排', () => {
  const files = ['第10集.mp4', '第2集.mp4', '第1集.mp4', '第9集.mp4']
  assert.deepEqual(files.slice().sort(naturalCompare), ['第1集.mp4', '第2集.mp4', '第9集.mp4', '第10集.mp4'])
})

test('showinfo 的 pts_time 按顺序取', () => {
  const stderr = [
    '[Parsed_showinfo_2 @ 0000] n:   0 pts:      0 pts_time:0       pos: 48',
    '[Parsed_showinfo_2 @ 0000] n:   1 pts:   5120 pts_time:2.133   pos: 2048',
    '[Parsed_showinfo_2 @ 0000] n:   2 pts:  10240 pts_time:4.267   pos: 4096',
  ].join('\n')
  assert.deepEqual(parseShowinfoTimes(stderr), [0, 2.133, 4.267])
  assert.deepEqual(parseShowinfoTimes(''), [])
})

test('帧数超上限时均分裁剪，首尾保留', () => {
  const items = Array.from({ length: 40 }, (_, index) => ({ index }))
  const picked = pickEvenly(items, 18)
  assert.equal(picked.length, 18)
  assert.equal(picked[0].index, 0)
  assert.equal(picked[picked.length - 1].index, 39)
  assert.deepEqual(pickEvenly(items.slice(0, 3), 8).length, 3)
})

test('单个视频按时长均分', () => {
  const plan = planEpisodes({ sourcePath: 'a.mp4', episodeCount: 4, duration: 400 })
  assert.equal(plan.length, 4)
  assert.deepEqual(plan.map((item) => item.start), [0, 100, 200, 300])
  assert.equal(plan[3].duration, 100)
})

test('给文件夹时一个视频一集', () => {
  const plan = planEpisodes({ sourcePath: null, files: ['b.mp4', 'a.mp4'], duration: 0 })
  assert.equal(plan.length, 2)
  assert.equal(plan[0].video, 'a.mp4')
})

test('单个视频不拆集时整条算一集', () => {
  const plan = planEpisodes({ sourcePath: 'a.mp4', episodeCount: 0, duration: 130 })
  assert.equal(plan.length, 1)
  assert.equal(plan[0].duration, 130)
})

test('segments 起止不合法直接报错', () => {
  assert.throws(() => planEpisodes({ sourcePath: 'a.mp4', segments: [{ start: '00:02', end: '00:01' }] }), /起止时间不合法/)
})

test('相邻切点太近只留第一张（闪白/甩镜不白占名额）', () => {
  const frames = [
    { seconds: 1, file: 'a' },
    { seconds: 1.12, file: 'b' },
    { seconds: 1.5, file: 'c' },
    { seconds: 2, file: 'd' },
    { seconds: 2.2, file: 'e' },
  ]
  assert.deepEqual(dedupeCloseFrames(frames).map((frame) => frame.seconds), [1, 1.5, 2])
  assert.equal(MIN_FRAME_GAP, 0.35)
  assert.equal(dedupeCloseFrames(frames, 0).length, 5)
})
