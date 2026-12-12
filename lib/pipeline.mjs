import { readFileSync } from 'node:fs'
import { ensureDir, exists, formatClock, readSettings } from './env.mjs'
import { extractAudio, extractFrames, probe } from './media.mjs'
import { episodePaths, transcribe, writeTranscriptTxt } from './asr.mjs'
import { findEpisode, saveProject } from './project.mjs'

/**
 * 流水线的机械部分（抽音轨/抽帧、转写、导出），工具和设置面板共用同一份实现。
 * 面板里点按钮跑的就是这里，跑完的结果跟工具返回的一致。
 */

export async function runMedia(project, episodes, { settings = readSettings(), ffmpeg, threshold, force = false, onProgress } = {}) {
  const results = []
  const total = episodes.length
  for (const [index, no] of episodes.entries()) {
    const episode = findEpisode(project, no)
    const paths = episodePaths(project, episode)
    ensureDir(paths.dir)
    ensureDir(paths.frames)
    if (onProgress) onProgress({ step: 'media', index: index + 1, total, episode: no })

    let duration = Number(episode.duration) || 0
    if (!(duration > 0)) {
      const info = await probe(ffmpeg.ffprobe, episode.video)
      duration = info.duration
      episode.duration = Math.round(duration * 1000) / 1000
    }
    const audio = !force && exists(paths.audio)
      ? { file: paths.audio, reused: true }
      : await extractAudio({ ffmpeg: ffmpeg.path, video: episode.video, out: paths.audio, start: episode.start, duration })
    const frames = await extractFrames({
      ffmpeg: ffmpeg.path,
      video: episode.video,
      dir: paths.frames,
      threshold,
      minFrames: Number(settings.minFrames) || 12,
      maxFrames: Number(settings.maxFrames) || 36,
      maxEdge: Number(settings.frameMaxEdge) || 800,
      start: Number(episode.start) || 0,
      duration,
    })
    episode.frames = frames.frames.length
    saveProject(project)
    results.push({
      no,
      dir: paths.dir,
      frames: frames.frames,
      detected: frames.detected,
      filled: frames.filled,
      merged: frames.merged,
      audio: paths.audio,
      reused: Boolean(audio.reused),
    })
  }
  return results
}

export async function runTranscribe(project, episodes, { settings = readSettings(), python, force = false, onProgress } = {}) {
  const results = []
  const total = episodes.length
  for (const [index, no] of episodes.entries()) {
    const episode = findEpisode(project, no)
    const paths = episodePaths(project, episode)
    if (onProgress) onProgress({ step: 'transcribe', index: index + 1, total, episode: no })
    if (!exists(paths.audio)) {
      results.push({ no, skipped: true, reason: '还没有音轨，先抽音轨和关键帧' })
      continue
    }
    if (exists(paths.transcript) && !force) {
      const data = JSON.parse(readFileSync(paths.transcript, 'utf8'))
      const file = writeTranscriptTxt(project, episode, data.sentences || [])
      episode.lines = (data.sentences || []).length
      results.push({ no, sentences: episode.lines, transcript: paths.transcript, text: file, reused: true })
      continue
    }
    const data = await transcribe({ python, audioFile: paths.audio, outFile: paths.transcript, settings })
    const file = writeTranscriptTxt(project, episode, data.sentences)
    episode.lines = data.sentences.length
    saveProject(project)
    results.push({ no, sentences: data.sentences.length, transcript: paths.transcript, text: file })
  }
  return results
}

export async function runExport(project, { python, meta } = {}) {
  const { exportProject } = await import('./export.mjs')
  return exportProject({ project, python, meta })
}

/** 面板上「这个项目现在到哪一步」的判断。 */
export function projectReadiness(project) {
  const episodes = project.episodes
  const withAudio = episodes.filter((episode) => exists(episodePaths(project, episode).audio)).length
  const withFrames = episodes.filter((episode) => {
    const index = episodePaths(project, episode).frameIndex
    if (!exists(index)) return false
    try {
      const data = JSON.parse(readFileSync(index, 'utf8'))
      return Array.isArray(data.frames) && data.frames.length > 0
    } catch {
      return false
    }
  }).length
  const withTranscript = episodes.filter((episode) => exists(episodePaths(project, episode).transcript)).length
  const withScript = episodes.filter((episode) => exists(episodePaths(project, episode).script)).length
  return { episodes: episodes.length, withAudio, withFrames, withTranscript, withScript }
}

export function describeEpisodeRange(episode) {
  return `${formatClock(episode.start)}-${formatClock(episode.start + episode.duration)}`
}
