import { execFileSync } from 'node:child_process'
import https from 'node:https'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 检查更新：读本地 package.json，再去 GitHub 拿 main 上的 package.json 比版本。
 * 只读，不改任何东西；要升级走 applyUpdate()（git pull，前提是本地是 git 检出）。
 */

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const PLUGIN_ROOT = path.resolve(HERE, '..')
export const REPO = 'zjh3828-boop/dsh-video-to-script'
const SOURCES = [
  `https://raw.githubusercontent.com/${REPO}/main/package.json`,
  `https://cdn.jsdelivr.net/gh/${REPO}@main/package.json`,
]

export function localVersion() {
  try {
    return JSON.parse(readFileSync(path.join(PLUGIN_ROOT, 'package.json'), 'utf8')).version || '0.0.0'
  } catch {
    return '0.0.0'
  }
}

/** 版本比较：a>b 返回 1，a<b 返回 -1，相等 0。只比数字段和 -rc.N。 */
export function compareVersions(a, b) {
  const parse = (value) => {
    const [core, pre] = String(value || '0.0.0').split('-')
    const nums = core.split('.').map((part) => Number(part) || 0)
    const preMatch = /^(?:rc|beta|alpha)\.?(\d+)$/i.exec(pre || '')
    return { nums, pre: preMatch ? Number(preMatch[1]) : null, hasPre: Boolean(pre) }
  }
  const left = parse(a)
  const right = parse(b)
  for (let index = 0; index < Math.max(left.nums.length, right.nums.length); index += 1) {
    const diff = (left.nums[index] || 0) - (right.nums[index] || 0)
    if (diff) return diff > 0 ? 1 : -1
  }
  if (left.hasPre !== right.hasPre) return left.hasPre ? -1 : 1
  if (left.pre !== null && right.pre !== null) return left.pre === right.pre ? 0 : (left.pre > right.pre ? 1 : -1)
  return 0
}

function fetchJson(url, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { headers: { 'user-agent': 'dsh-video-to-script' } }, (response) => {
      if (response.statusCode && response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        response.resume()
        fetchJson(response.headers.location, timeoutMs).then(resolve, reject)
        return
      }
      if (response.statusCode !== 200) {
        response.resume()
        reject(new Error(`HTTP ${response.statusCode}`))
        return
      }
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => { body += chunk })
      response.on('end', () => {
        try {
          resolve(JSON.parse(body))
        } catch (error) {
          reject(new Error(`远端 package.json 不是合法 JSON：${error.message}`))
        }
      })
    })
    request.setTimeout(timeoutMs, () => request.destroy(new Error('请求超时')))
    request.on('error', reject)
  })
}

export async function checkUpdate() {
  const local = localVersion()
  const git = existsSync(path.join(PLUGIN_ROOT, '.git'))
  let remote = null
  const errors = []
  for (const url of SOURCES) {
    try {
      const data = await fetchJson(url)
      if (data && data.version) {
        remote = String(data.version)
        break
      }
      errors.push(`${url}：没有 version 字段`)
    } catch (error) {
      errors.push(`${url}：${error && error.message ? error.message : error}`)
    }
  }
  if (!remote) {
    return { ok: false, local, remote: null, behind: false, latest: false, git, message: `连不上 GitHub（${errors[0] || '未知原因'}）`, errors }
  }
  const behind = compareVersions(remote, local) > 0
  return {
    ok: true,
    local,
    remote,
    behind,
    latest: !behind,
    git,
    message: behind
      ? `有新版本 v${remote}（本地 v${local}）${git ? '，可以一键更新' : '，当前不是 git 检出，需要重新安装'}`
      : `已是最新 v${local}`,
    errors,
  }
}

export function applyUpdate() {
  if (!existsSync(path.join(PLUGIN_ROOT, '.git'))) {
    return { ok: false, message: '当前目录不是 git 检出，没法一键更新；重新安装一次插件即可' }
  }
  try {
    const before = localVersion()
    const output = execFileSync('git', ['-C', PLUGIN_ROOT, 'pull', '--ff-only'], {
      encoding: 'utf8',
      timeout: 120000,
      windowsHide: true,
    })
    const after = localVersion()
    return {
      ok: true,
      before,
      after,
      changed: after !== before,
      message: changed ? `已更新到 v${after}，重启 DSH 生效` : `已经是最新（v${after}）`,
      output: String(output || '').split(/\r?\n/).slice(-6).join('\n'),
    }
  } catch (error) {
    const detail = String((error && (error.stderr || error.message)) || '').split(/\r?\n/).filter(Boolean).slice(-3).join(' ')
    return { ok: false, message: `更新失败：${detail || '未知原因'}` }
  }
}
