import { app, BrowserWindow, clipboard, dialog, ipcMain, session, shell } from 'electron'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Action, Bridge, Dashboard, Destination } from './api'
import { AppUpdates } from './updates'
import { Account } from './account'
import { Session } from './session'
import { checkId } from './nexus'
import { stat } from './paths'
const gameUrl = 'https://www.nexusmods.com/ghostreconbreakpoint'
const ui = pathToFileURL(join(__dirname, '../ui/index.html')).href
const local = process.env.LOCALAPPDATA || app.getPath('appData')
const data = join(local, 'GRB Mod Manager')
const testing = !app.isPackaged && process.env.GRB_SMOKE === '1'
if (testing) app.setPath('userData', resolve('.test-data/profile'))

async function start() {
  await app.whenReady()
  const window = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 985,
    minHeight: 650,
    title: 'GRB Mod Manager',
    backgroundColor: '#101214',
    show: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#101214', symbolColor: '#c0c5c9', height: 48 },
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: !testing,
      preload: join(__dirname, 'preload.js'),
    },
  })
  window.setMenu(null)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (e) => e.preventDefault())
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))

  const home = testing ? resolve(process.env.GRB_TEST_DIR!) : data
  const account = new Account(home)
  await account.init()
  const workspace = new Session(
    home,
    app.isPackaged ? join(process.resourcesPath, 'bridge') : join(app.getAppPath(), 'runtime', 'win-x64'),
    {
      account,
      progress(value) {
        if (!window.isDestroyed()) window.webContents.send('install-progress', value)
      },
      async launch(file) {
        const error = await shell.openPath(file)
        if (error) throw Error(error)
      },
      trash: (file) => shell.trashItem(file),
      async choose(input) {
        const folder = input === 'game' || input === 'mods' || input === 'backups'
        const titles = {
          game: 'Choose the folder containing GRB.exe',
          mods: 'Choose your mod library',
          backups: 'Choose where to keep backups',
          toolkit: 'Choose the original AnvilToolkit ZIP',
          import: 'Choose archives to import',
          key: 'Import NEXUS_API_KEY from a local environment file',
        }
        const { filePaths } = await dialog.showOpenDialog(window, {
          title: titles[input],
          defaultPath: folder || input === 'key' ? undefined : app.getPath('downloads'),
          properties: folder
            ? ['openDirectory', 'createDirectory']
            : input === 'import'
              ? ['openFile', 'multiSelections']
              : ['openFile'],
          filters:
            input === 'import'
              ? [{ name: 'Mod archives', extensions: ['zip', 'rar', '7z'] }]
              : input === 'toolkit'
                ? [{ name: 'AnvilToolkit ZIP', extensions: ['zip'] }]
                : [],
        })
        return filePaths
      },
    },
  )
  await workspace.init()
  const updates = new AppUpdates(
    app.getVersion(),
    join(home, 'Updates'),
    app.isPackaged,
    (state) => {
      if (!window.isDestroyed()) window.webContents.send('updates-changed', state)
    },
    (url) => shell.openExternal(url),
  )
  await updates.init()
  let active = false
  let restarting = false
  async function exclusive<T>(job: () => Promise<T>) {
    if (active || restarting) throw Error('Wait for the current file operation to finish.')
    active = true
    try {
      return await job()
    } finally {
      active = false
    }
  }

  async function open(dest: Destination, id?: number) {
    if (dest === 'wiki') return shell.openExternal('https://github.com/Kamzik123/AnvilToolkit-Resources/wiki')
    if (dest === 'nexus') return shell.openExternal(gameUrl + '/mods/')
    if (dest === 'apiKey')
      return shell.openExternal('https://www.nexusmods.com/users/myaccount?tab=api+access')
    if (dest === 'getToolkit') return shell.openExternal(gameUrl + '/mods/16')
    if (dest === 'mod' || dest === 'files')
      return shell.openExternal(gameUrl + '/mods/' + checkId(id!) + (dest === 'files' ? '?tab=files' : ''))
    if (!['game', 'mods', 'backups'].includes(dest)) throw Error('Invalid folder.')
    const path = (await workspace.state()).paths[dest]
    if (!path || !(await stat(path))?.isDirectory()) throw Error('Folder unavailable. Check Settings.')
    const error = await shell.openPath(path)
    if (error) throw Error(error)
  }
  const handlers: Omit<Bridge, 'onProgress' | 'onUpdates' | 'update'> & {
    update: (action: Action<string>) => Promise<Dashboard>
  } = {
    updates: async (action, value) => {
      if (action !== 'install') return updates.command(action, value)
      const result = await exclusive(async () => {
        const state = await workspace.state()
        if (state.repair || state.phase === 'recovery')
          throw Error('Finish backup recovery before installing updates.')
        const changed = await updates.command(action, value)
        restarting = changed.status === 'installing'
        return changed
      })
      if (restarting) app.quit()
      return result
    },
    update: (action) => exclusive(() => workspace.update(action)),
    open,
    archive: (action, id) =>
      exclusive(async () => {
        const path = await workspace.archivePath(id)
        if (action === 'copy') return clipboard.writeText(path)
        if (action === 'show') return shell.showItemInFolder(path)
        if (action !== 'open') throw Error('Invalid archive action.')
        const error = await shell.openPath(path)
        if (error) throw Error(error)
      }),
    search: (q) => account.client.search(q),
    categories: () => account.client.categories(),
    description: (id) => account.client.description(id),
  }
  for (const [name, handler] of Object.entries(handlers)) {
    ipcMain.handle(name, (event, ...args) => {
      if (event.sender !== window.webContents || event.senderFrame?.url !== ui) throw Error('Invalid sender.')
      return Reflect.apply(handler, undefined, args)
    })
  }
  window.on('close', (event) => {
    if (active) event.preventDefault()
  })
  if (!testing) window.once('ready-to-show', () => window.show())
  app.on('second-instance', () => {
    window.restore()
    window.focus()
  })
  await window.loadURL(ui)
  if (updates.snapshot.enabled && updates.snapshot.automatic) void updates.command('check').catch(() => {})
}

if (!app.requestSingleInstanceLock()) app.quit()
else
  start().catch((error) => {
    dialog.showErrorBox('GRB Mod Manager could not start', error.message)
    app.quit()
  })
app.on('window-all-closed', () => app.quit())
