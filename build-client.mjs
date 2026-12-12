// 把 ui.js 内联成浏览器可加载的 client.js（window.__ModuleLoader__.load 契约）
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pkg = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'))
const ui = readFileSync(join(here, 'ui.js'), 'utf8')

const bundle = `window.__ModuleLoader__.load({
  id: ${JSON.stringify(pkg.name)},
  factory(require) {
    const React = require('react')
    let ReactDOM = null
    try {
      ReactDOM = require('react-dom')
    } catch (error) {
      ReactDOM = null
    }
    const portalTarget = ReactDOM && typeof ReactDOM.createPortal === 'function'
      ? ReactDOM
      : ReactDOM && ReactDOM.default && typeof ReactDOM.default.createPortal === 'function'
        ? ReactDOM.default
        : null
    const h = React.createElement

${ui}

    return {
      inject: ['slots'],
      apply(ctx) {
        vtsOpenSettings = () => {
          try {
            if (ctx.layout && typeof ctx.layout.selectPanel === 'function') ctx.layout.selectPanel('settings')
          } catch (error) {
            /* 面板打不开就算了 */
          }
        }

        vtsPickDirectory = async () => {
          try {
            const service = (ctx.get && ctx.get('uiWorkspace')) || ctx.uiWorkspace
            if (service && typeof service.pickDirectory === 'function') return await service.pickDirectory()
          } catch (error) {
            /* 选不了就手动填 */
          }
          return null
        }

        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'video-to-script',
          order: 41,
          label: '视频转剧本',
        }, VtsSettingsSection))

        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: 'video-to-script',
          order: 41,
        }, VtsSettingsIcon))

        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'video-to-script-entry',
          order: 41,
          label: '视频转剧本',
        }, VtsSidebarAction))

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'video-to-script-overlay',
          order: 41,
        }, VtsOverlay))
      },
    }
  },
})
`

writeFileSync(join(here, 'client.js'), bundle, 'utf8')
console.log(`client.js written: ${bundle.length} bytes`)
