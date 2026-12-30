import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Bridge } from './api'

const bridge: Bridge = {
  updates: (command, value) => ipcRenderer.invoke('updates', command, value),
  onUpdates: (listener) => {
    const onChange = (_: unknown, state: Parameters<typeof listener>[0]) => listener(state)
    ipcRenderer.on('updates-changed', onChange)
    return () => {
      ipcRenderer.removeListener('updates-changed', onChange)
    }
  },
  onProgress: (listener) => {
    const onStage = (_: unknown, value: Parameters<typeof listener>[0]) => listener(value)
    ipcRenderer.on('install-progress', onStage)
    return () => {
      ipcRenderer.removeListener('install-progress', onStage)
    }
  },
  update: async (action) => {
    if (action.kind !== 'import') return ipcRenderer.invoke('update', action)
    // Only native, disk-backed File objects can supply paths across the bridge.
    const files = action.files?.map((file) => webUtils.getPathForFile(file))
    if (files && (!files.length || files.some((path) => !path)))
      throw Error('Drop archive files from File Explorer.')
    return ipcRenderer.invoke('update', { kind: 'import', keepCopy: action.keepCopy, files })
  },
  archive: (action, id) => ipcRenderer.invoke('archive', action, id),
  open: (dest, id) => ipcRenderer.invoke('open', dest, id),
  search: (query) => ipcRenderer.invoke('search', query),
  categories: () => ipcRenderer.invoke('categories'),
  description: (id) => ipcRenderer.invoke('description', id),
}
contextBridge.exposeInMainWorld('grb', bridge)
