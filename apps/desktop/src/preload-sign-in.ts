import { ipcRenderer } from 'electron'

/** Receives only the desktop appearance. The form has no access to a desktop bridge. */
let dark = window.matchMedia('(prefers-color-scheme: dark)').matches
const sync = (): void => { document.body?.toggleAttribute('data-ds-dark-theme', dark) }
ipcRenderer.on('pisces-sign-in:appearance', (_event, useDark: boolean) => { dark = useDark; sync() })
window.addEventListener('DOMContentLoaded', sync, { once: true })
