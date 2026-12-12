import test from 'node:test'
import assert from 'node:assert/strict'
import { formatTime, formatTimeFile, parseTime, episodeId } from '../lib/env.mjs'

test('formatTime 用毫秒精度补零', () => {
  assert.equal(formatTime(0), '00:00:00.000')
  assert.equal(formatTime(3723.456), '01:02:03.456')
  assert.equal(formatTime(70.5), '00:01:10.500')
  assert.equal(formatTime(-5), '00:00:00.000')
})

test('formatTimeFile 去掉冒号，可以直接当文件名', () => {
  assert.equal(formatTimeFile(70.5), '00-01-10.500')
})

test('parseTime 认 HH:MM:SS.mmm、MM:SS、纯秒', () => {
  assert.equal(parseTime('00:01:10.500'), 70.5)
  assert.equal(parseTime('1:10'), 70)
  assert.equal(parseTime('70.5'), 70.5)
  assert.equal(parseTime('01:02:03'), 3723)
  assert.ok(Number.isNaN(parseTime('abc')))
  assert.ok(Number.isNaN(parseTime('')))
})

test('episodeId 按总集数决定宽度', () => {
  assert.equal(episodeId(1, 70), 'EP01')
  assert.equal(episodeId(12, 70), 'EP12')
  assert.equal(episodeId(7, 120), 'EP007')
})
