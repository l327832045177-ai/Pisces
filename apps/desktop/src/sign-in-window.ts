import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, nativeTheme } from 'electron'

/** Creates the owned authorization dialog. Pisces /dsh/authorize pages receive the workbench styling. */
export function createSignInWindow(parent: BrowserWindow | undefined, authorize: URL, callback: URL): BrowserWindow {
  const local = authorize.pathname === '/dsh/authorize'
  const overlay = () => ({
    color: nativeTheme.shouldUseDarkColors ? '#123140' : '#f1f7f9',
    symbolColor: nativeTheme.shouldUseDarkColors ? '#d6edf2' : '#173849', height: 32,
  })
  const window = new BrowserWindow({
    ...(parent ? { parent, modal: true } : {}), title: 'PISCES',
    width: local ? 440 : 500, height: local ? 412 : 466, useContentSize: true,
    show: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
    backgroundColor: overlay().color, autoHideMenuBar: true,
    ...(local && process.platform === 'win32' ? {
      titleBarStyle: 'hidden', titleBarOverlay: { ...overlay(), color: '#00000000' },
      backgroundColor: '#00000000', backgroundMaterial: 'acrylic',
    } : {}),
    webPreferences: {
      sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'pisces-sign-in',
      ...(local ? { preload: fileURLToPath(new URL('./preload-sign-in.cjs', import.meta.url)) } : {}),
    },
  })
  window.setMenu(null)
  const guard = (event: Electron.Event<Electron.WebContentsWillNavigateEventParams>): void => {
    const url = URL.parse(event.url)
    if (!url || url.username || url.password || (url.origin !== authorize.origin
      && !(url.origin === callback.origin && url.pathname === callback.pathname))) event.preventDefault()
  }
  window.webContents.on('will-navigate', guard)
  window.webContents.on('will-redirect', guard)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const show = (): void => { if (!window.isDestroyed() && !window.isVisible()) window.show() }
  if (!local) {
    window.once('ready-to-show', show)
    return window
  }
  const updateChrome = (): void => {
    if (window.isDestroyed()) return
    window.webContents.send('pisces-sign-in:appearance', nativeTheme.shouldUseDarkColors)
    if (process.platform === 'win32') window.setTitleBarOverlay({ ...overlay(), color: '#00000000' })
    else window.setBackgroundColor(overlay().color)
  }
  nativeTheme.on('updated', updateChrome)
  window.once('closed', () => { nativeTheme.removeListener('updated', updateChrome) })
  const styles = Promise.all([
    readFile(join(app.getAppPath(), 'lib', 'welcome', 'design-platform.css'), 'utf8'),
    readFile(join(app.getAppPath(), 'renderer', 'pisces-sign-in.css'), 'utf8'),
  ]).then(parts => parts.join('\n')).catch(() => '')
  window.webContents.on('dom-ready', () => {
    const page = new URL(window.webContents.getURL())
    if (page.origin !== authorize.origin || page.pathname !== authorize.pathname) { show(); return }
    updateChrome()
    void styles.then(async (css) => {
      if (!window.isDestroyed()) await window.webContents.insertCSS(css)
    }).catch(() => undefined).finally(show)
  })
  return window
}
