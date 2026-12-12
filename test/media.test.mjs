import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { readSettings, resolveFfmpeg, run, which } from '../lib/env.mjs'
import { extractAudio, extractFrames, probe } from '../lib/media.mjs'

const ffmpeg = resolveFfmpeg(readSettings())
const available = Boolean(ffmpeg.path && ffmpeg.ffprobe)

async function makeTalkingFixture(dir) {
  const video = path.join(dir, 'fixture.mp4')
  await run(ffmpeg.path, [
    '-hide_banner', '-nostdin', '-y',
    '-f', 'lavfi', '-i', 'testsrc=duration=6:size=320x240:rate=10',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6',
    '-pix_fmt', 'yuv420p', '-shortest', video,
  ])
  return video
}

/** 三个纯色段硬切，保证 scene 分数超阈值，用来验证场景切换抽帧不是按秒乱抽。 */
async function makeCutFixture(dir) {
  const video = path.join(dir, 'cuts.mp4')
  await run(ffmpeg.path, [
    '-hide_banner', '-nostdin', '-y',
    '-f', 'lavfi', '-i', 'color=c=red:s=320x240:d=2:r=10',
    '-f', 'lavfi', '-i', 'color=c=blue:s=320x240:d=2:r=10',
    '-f', 'lavfi', '-i', 'color=c=green:s=320x240:d=2:r=10',
    '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]',
    '-map', '[v]', '-pix_fmt', 'yuv420p', video,
  ])
  return video
}

test('真 ffmpeg：探时长、抽音轨', { skip: available ? false : '本机没有 ffmpeg' }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'vts-media-'))
  const video = await makeTalkingFixture(dir)
  const info = await probe(ffmpeg.ffprobe, video)
  assert.ok(info.duration > 5 && info.duration < 7, `时长异常：${info.duration}`)
  assert.equal(info.width, 320)
  assert.equal(info.hasAudio, true)

  const audio = path.join(dir, 'audio.wav')
  await extractAudio({ ffmpeg: ffmpeg.path, video, out: audio, start: 0, duration: 6 })
  assert.ok(existsSync(audio))
  assert.ok(readFileSync(audio).length > 1000)
})

test('真 ffmpeg：镜头不够时按均匀间隔补到下限', { skip: available ? false : '本机没有 ffmpeg' }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'vts-fill-'))
  const video = await makeTalkingFixture(dir)
  const frames = await extractFrames({
    ffmpeg: ffmpeg.path,
    video,
    dir: path.join(dir, 'frames'),
    threshold: 0.22,
    minFrames: 8,
    maxFrames: 18,
    maxEdge: 320,
    start: 0,
    duration: 6,
  })
  assert.ok(frames.frames.length >= 8 && frames.frames.length <= 18, `帧数 ${frames.frames.length}`)
  assert.ok(frames.filled >= 1, '补帧数应大于 0')
  const index = JSON.parse(readFileSync(path.join(dir, 'frames', 'index.json'), 'utf8'))
  assert.equal(index.frames.length, frames.frames.length)
  for (const frame of frames.frames) {
    assert.ok(existsSync(path.join(dir, 'frames', frame.file)), `缺帧：${frame.file}`)
    assert.match(frame.time, /^\d{2}:\d{2}:\d{2}\.\d{3}$/)
  }
  const times = frames.frames.map((frame) => frame.seconds)
  assert.deepEqual(times, times.slice().sort((a, b) => a - b), '时间码要递增')
})

test('真 ffmpeg：场景切换处抽到帧，时间码来自 pts_time', { skip: available ? false : '本机没有 ffmpeg' }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'vts-cut-'))
  const video = await makeCutFixture(dir)
  const frames = await extractFrames({
    ffmpeg: ffmpeg.path,
    video,
    dir: path.join(dir, 'frames'),
    threshold: 0.22,
    minFrames: 8,
    maxFrames: 18,
    maxEdge: 320,
    start: 0,
    duration: 6,
  })
  assert.ok(frames.detected >= 2, `场景切换检出 ${frames.detected} 帧，硬切应当检到`)
  const times = frames.frames.map((frame) => frame.seconds)
  const cutNear = times.some((value) => Math.abs(value - 2) < 0.6) && times.some((value) => Math.abs(value - 4) < 0.6)
  assert.ok(cutNear, `切点附近没有帧：${times.join(',')}`)
})

test('没有 ffmpeg 时明确报错，不静默降级', async () => {
  await assert.rejects(() => probe('', 'x.mp4'), /ffprobe/)
})

test('PATH 上有 ffmpeg 时 which 找得到', { skip: available ? false : '本机没有 ffmpeg' }, () => {
  assert.ok(which(ffmpeg.path))
})
