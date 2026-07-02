import { app } from 'electron'
import { promises as fs } from 'fs'
import { join } from 'path'
import type { Task } from '../shared/ipc'

// Görevlerin kalıcı deposu. Şimdilik basit bir JSON dosyası;
// pano büyüyünce SQLite'a geçilebilir (bkz. DOKUMAN.md §5).

function tasksFile(): string {
  return join(app.getPath('userData'), 'tasks.json')
}

export async function loadTasks(): Promise<Task[]> {
  try {
    const raw = await fs.readFile(tasksFile(), 'utf8')
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return [] // dosya yoksa ya da bozuksa boş pano
  }
}

export async function saveTasks(tasks: Task[]): Promise<void> {
  await fs.writeFile(tasksFile(), JSON.stringify(tasks, null, 2), 'utf8')
}
