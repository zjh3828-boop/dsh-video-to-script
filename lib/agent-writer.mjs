import { existsSync } from 'node:fs'
import path from 'node:path'

import { episodePaths } from './asr.mjs'
import { buildCast } from './studio.mjs'

/**
 * 用 DSH 自己的 Agent 框架写剧本：从面板发起一个子 agent（跟对话里的 subagent 同一套
 * agent loop / 工具 / skill），让它自己看帧、自己调 video_script_write，
 * 校验不过会自己改——比一次性直调模型的质量高，代价是慢。
 */

export function agentPrompt(project, episode, cast) {
  const paths = episodePaths(project, episode)
  const framesIndex = path.join(paths.frames, 'index.json')
  return [
    `用 video-to-script 技能，给项目「${project.name}」写第 ${episode.no} 集的分集剧本。`,
    `项目目录：${project.root}`,
    `素材：${framesIndex}（关键帧，文件名就是时间码）；${paths.transcript}（逐句转写）；${paths.lines}（纯台词稿）`,
    '',
    '要求：',
    `1. 先 read_image 把这一集的关键帧逐张看完，再动笔。`,
    `2. 说话人只能从已确认人物里选：${cast.length ? cast.join('、') : '（暂无，按画面判断，不确定写男声/女声）'}；地名、城市名、机构名绝对不能当说话人。`,
    '3. 台词只能取转写原文，不许新增、不许改词；同一句话整集只出现一次。',
    '4. 行动线不许出现「他/她」，一律写人名；每条 15-40 字，写看得见的动作。',
    `5. 用 video_script_write 提交（project 传 ${project.root}，episode 传 ${episode.no}），必须改到返回 0 error 才停。`,
    '',
    '完成后只回一行：「第 N 集完成」或「第 N 集失败：原因」。',
  ].join('\n')
}

function textOf(result) {
  const blocks = (result && result.output) || []
  return blocks.filter((block) => block && block.type === 'text').map((block) => block.text).join('\n').trim()
}

/** 写一集；抛错就由调用方决定是否退回直调模型。 */
export async function writeEpisodeViaAgent(options) {
  const { project, episode, subagents, agents, signal, cast, provider } = options
  const live = (agents && typeof agents.list === 'function' ? agents.list() : []).filter((agent) => agent && agent.id)
  if (!live.length) throw new Error('没有活动会话，没法用 Agent 模式写剧本')
  const parent = live[live.length - 1]
  const childProvider = provider || 'dsh'
  if (!subagents.getProvider(childProvider)) throw new Error(`没有可用的 subagent provider：${childProvider}`)

  const activation = await subagents.startActivation({
    provider: childProvider,
    label: `第${episode.no}集剧本`,
    prompt: [{ type: 'text', text: agentPrompt(project, episode, cast) }],
    parent,
    signal,
    delivery: 'caller',
  })

  let result
  try {
    result = await activation.result
  } finally {
    if (activation && typeof activation.dispose === 'function') {
      await activation.dispose().catch(() => {})
    }
  }
  const text = textOf(result)
  if (!result || result.stopReason !== 'completed') {
    throw new Error(`第 ${episode.no} 集 Agent 没写完（${(result && result.stopReason) || '未知'}）：${text.slice(0, 200)}`)
  }
  if (!existsSync(episodePaths(project, episode).script)) {
    throw new Error(`第 ${episode.no} 集 Agent 说完了，但没有 script.json：${text.slice(0, 200)}`)
  }
  return { no: episode.no, message: text }
}

/** 逐集用 Agent 写；单集失败记录后继续。 */
export async function runWriteViaAgent(project, episodes, options) {
  const { settings, subagents, agents, signal, onProgress, provider } = options
  const cast = buildCast(project, settings)
  const written = []
  const failed = []
  for (let index = 0; index < episodes.length; index += 1) {
    const no = episodes[index]
    const episode = project.episodes.find((item) => item.no === no)
    if (!episode) continue
    if (onProgress) onProgress({ index: index + 1, total: episodes.length, episode: no, phase: 'start' })
    const again = buildCast(project, settings)
    try {
      const done = await writeEpisodeViaAgent({ project, episode, subagents, agents, signal, cast: again, provider })
      written.push(done)
    } catch (error) {
      failed.push({ no, message: String(error && error.message ? error.message : error) })
    }
    if (onProgress) onProgress({ index: index + 1, total: episodes.length, episode: no, phase: 'done' })
  }
  return { written, failed }
}
