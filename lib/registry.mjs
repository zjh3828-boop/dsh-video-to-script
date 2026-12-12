import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { exists } from './env.mjs'

/**
 * 项目登记表：%DSH_HOME%/video-to-script/projects.json
 * 记所有建过/跑过的项目根目录。交付根目录被改过、或者项目建在别的盘时，
 * 新会话靠它找到项目，不会「关联不上」。
 */

function registryFile() {
  const home = process.env.DSH_HOME || path.join(process.env.USERPROFILE || '', '.dsh')
  return path.join(home, 'video-to-script', 'projects.json')
}

export function readRegistry() {
  try {
    const data = JSON.parse(readFileSync(registryFile(), 'utf8'))
    const list = Array.isArray(data) ? data : (Array.isArray(data.projects) ? data.projects : [])
    return list.filter((item) => typeof item === 'string' && item.trim())
  } catch {
    return []
  }
}

export function rememberProject(root) {
  const value = path.resolve(String(root || ''))
  if (!value) return readRegistry()
  const list = readRegistry()
  const next = [value, ...list.filter((item) => path.resolve(item) !== value)]
  try {
    mkdirSync(path.dirname(registryFile()), { recursive: true })
    writeFileSync(registryFile(), `${JSON.stringify({ projects: next.slice(0, 200) }, null, 2)}\n`, 'utf8')
  } catch {
    /* 记不上不影响主流程 */
  }
  return next
}

export function forgetProject(root) {
  const value = path.resolve(String(root || ''))
  const next = readRegistry().filter((item) => path.resolve(item) !== value)
  try {
    writeFileSync(registryFile(), `${JSON.stringify({ projects: next }, null, 2)}\n`, 'utf8')
  } catch {
    /* 忽略 */
  }
  return next
}

/** 登记表里还存在的项目目录（去掉被删掉的）。 */
export function knownProjectRoots() {
  return readRegistry().filter((root) => exists(path.join(root, 'project.json')))
}

export { registryFile }
