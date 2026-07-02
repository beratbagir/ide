import { app } from 'electron'
import { promises as fs } from 'fs'
import { join } from 'path'
import type { AppState } from '../shared/ipc'

// Uygulama durumunun kalıcı deposu. Şimdilik basit bir JSON dosyası;
// pano büyüyünce SQLite'a geçilebilir (bkz. DOKUMAN.md §5).

function stateFile(): string {
  return join(app.getPath('userData'), 'tasks.json')
}

const EMPTY: AppState = { tasks: [], swarms: [] }

export async function loadState(): Promise<AppState> {
  try {
    const raw = await fs.readFile(stateFile(), 'utf8')
    const parsed = JSON.parse(raw)
    // Eski biçim: yalnızca görev dizisi.
    if (Array.isArray(parsed)) return { tasks: parsed, swarms: [] }
    return {
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      swarms: Array.isArray(parsed.swarms) ? parsed.swarms : [],
      ui: typeof parsed.ui === 'object' && parsed.ui !== null ? parsed.ui : undefined
    }
  } catch {
    return EMPTY // dosya yoksa ya da bozuksa boş durum
  }
}

export async function saveState(state: AppState): Promise<void> {
  await fs.writeFile(stateFile(), JSON.stringify(state, null, 2), 'utf8')
}
