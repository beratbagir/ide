import { useState } from 'react'
import type { Task, TaskRole, TaskStatus } from '../../../shared/ipc'

interface Props {
  tasks: Task[]
  defaultDir: string
  canStart: boolean
  reviewingId: string | null
  mergingId: string | null
  onAdd: (task: Task) => void
  onDelete: (id: string) => void
  onMove: (id: string, status: TaskStatus) => void
  onStart: (task: Task) => void
  /** Coordinator'a planlatır; hata metni döner (başarıda null). */
  onSwarm: (prompt: string, dir: string) => Promise<string | null>
  onReview: (task: Task) => void
  onMerge: (task: Task) => void
}

const COLUMNS: { key: TaskStatus; label: string }[] = [
  { key: 'backlog', label: 'Sırada' },
  { key: 'in_progress', label: 'Devam' },
  { key: 'review', label: 'İnceleme' },
  { key: 'done', label: 'Bitti' }
]

const ROLE_LABEL: Record<TaskRole, string> = {
  free: 'Serbest',
  builder: 'Builder',
  scout: 'Scout'
}

/** Yolun son parçası (klasör adı). */
function basename(dir: string): string {
  return dir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || dir
}

export function Board({
  tasks,
  defaultDir,
  canStart,
  reviewingId,
  mergingId,
  onAdd,
  onDelete,
  onMove,
  onStart,
  onSwarm,
  onReview,
  onMerge
}: Props): JSX.Element {
  // Tekil görev formu
  const [showForm, setShowForm] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [projectDir, setProjectDir] = useState('')
  const [role, setRole] = useState<TaskRole>('free')
  const [useWorktree, setUseWorktree] = useState(true)
  const [dragOver, setDragOver] = useState<TaskStatus | null>(null)

  // Swarm formu
  const [showSwarm, setShowSwarm] = useState(false)
  const [swarmPrompt, setSwarmPrompt] = useState('')
  const [swarmDir, setSwarmDir] = useState('')
  const [swarmBusy, setSwarmBusy] = useState(false)

  const submit = (): void => {
    const trimmed = title.trim()
    if (!trimmed) return
    const now = Date.now()
    onAdd({
      id: crypto.randomUUID(),
      title: trimmed,
      description: description.trim(),
      projectDir: projectDir || defaultDir,
      role,
      useWorktree,
      status: 'backlog',
      createdAt: now,
      updatedAt: now
    })
    setTitle('')
    setDescription('')
    setProjectDir('')
    setRole('free')
    setShowForm(false)
  }

  const submitSwarm = async (): Promise<void> => {
    const prompt = swarmPrompt.trim()
    if (!prompt || swarmBusy) return
    setSwarmBusy(true)
    try {
      const error = await onSwarm(prompt, swarmDir || defaultDir)
      if (error) {
        window.alert(`Swarm planlaması başarısız:\n\n${error}`)
      } else {
        setSwarmPrompt('')
        setShowSwarm(false)
      }
    } finally {
      setSwarmBusy(false)
    }
  }

  const pickDir = async (set: (d: string) => void): Promise<void> => {
    const dir = await window.api.pickFolder()
    if (dir) set(dir)
  }

  return (
    <div className="board">
      {COLUMNS.map((col) => {
        const items = tasks.filter((t) => t.status === col.key)
        return (
          <div
            key={col.key}
            className={`column${dragOver === col.key ? ' column-dragover' : ''}`}
            onDragOver={(e) => {
              e.preventDefault()
              setDragOver(col.key)
            }}
            onDragLeave={() => setDragOver(null)}
            onDrop={(e) => {
              e.preventDefault()
              setDragOver(null)
              const id = e.dataTransfer.getData('text/task-id')
              if (id) onMove(id, col.key)
            }}
          >
            <header className="column-header">
              <span>{col.label}</span>
              <span className="column-count">{items.length}</span>
            </header>

            {col.key === 'backlog' && (
              <div className="column-add">
                {showForm && (
                  <div className="task-form">
                    <input
                      autoFocus
                      placeholder="Görev başlığı"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && submit()}
                    />
                    <textarea
                      placeholder="Açıklama (ajana verilecek talimat)"
                      rows={3}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                    />
                    <div className="task-form-dir">
                      <button className="btn" onClick={() => void pickDir(setProjectDir)}>
                        📁
                      </button>
                      <span className="project-path" title={projectDir || defaultDir}>
                        {projectDir || defaultDir}
                      </span>
                    </div>
                    <select
                      className="task-form-select"
                      value={role}
                      onChange={(e) => setRole(e.target.value as TaskRole)}
                      title="Ajan rolü — verilecek talimatın çerçevesi"
                    >
                      <option value="free">Rol: Serbest</option>
                      <option value="builder">Rol: Builder (kod yazar)</option>
                      <option value="scout">Rol: Scout (salt-okunur keşif)</option>
                    </select>
                    <label
                      className="task-form-check"
                      title="Görev, izole bir git worktree'de (task/<dal>) çalışır — ajanlar birbirinin dosyasına dokunamaz"
                    >
                      <input
                        type="checkbox"
                        checked={useWorktree}
                        onChange={(e) => setUseWorktree(e.target.checked)}
                      />
                      Worktree'de izole çalıştır
                    </label>
                    <div className="task-form-actions">
                      <button className="btn btn-primary" onClick={submit} disabled={!title.trim()}>
                        Ekle
                      </button>
                      <button className="btn" onClick={() => setShowForm(false)}>
                        Vazgeç
                      </button>
                    </div>
                  </div>
                )}

                {showSwarm && (
                  <div className="task-form task-form-swarm">
                    <textarea
                      autoFocus
                      placeholder="Büyük isteği yaz — Coordinator alt görevlere bölecek, her birine dosya sahipliği atayacak"
                      rows={4}
                      value={swarmPrompt}
                      onChange={(e) => setSwarmPrompt(e.target.value)}
                      disabled={swarmBusy}
                    />
                    <div className="task-form-dir">
                      <button className="btn" onClick={() => void pickDir(setSwarmDir)} disabled={swarmBusy}>
                        📁
                      </button>
                      <span className="project-path" title={swarmDir || defaultDir}>
                        {swarmDir || defaultDir}
                      </span>
                    </div>
                    <div className="task-form-actions">
                      <button
                        className="btn btn-primary"
                        onClick={() => void submitSwarm()}
                        disabled={!swarmPrompt.trim() || swarmBusy}
                      >
                        {swarmBusy ? '🐝 Planlanıyor…' : '🐝 Planla'}
                      </button>
                      <button className="btn" onClick={() => setShowSwarm(false)} disabled={swarmBusy}>
                        Vazgeç
                      </button>
                    </div>
                    {swarmBusy && (
                      <div className="swarm-hint">
                        Coordinator depoyu inceliyor — bu birkaç dakika sürebilir.
                      </div>
                    )}
                  </div>
                )}

                {!showForm && !showSwarm && (
                  <div className="column-add-row">
                    <button className="btn column-add-btn" onClick={() => setShowForm(true)}>
                      ＋ Görev
                    </button>
                    <button
                      className="btn column-add-btn"
                      title="Coordinator ajanı büyük bir isteği alt görevlere böler"
                      onClick={() => setShowSwarm(true)}
                    >
                      🐝 Swarm
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="column-cards">
              {items.map((task) => {
                const reviewing = reviewingId === task.id
                const merging = mergingId === task.id
                return (
                  <article
                    key={task.id}
                    className="card"
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData('text/task-id', task.id)}
                  >
                    <div className="card-top">
                      <span className="card-title">{task.title}</span>
                      <button
                        className="icon-btn icon-btn-danger"
                        title="Görevi sil"
                        onClick={() => onDelete(task.id)}
                      >
                        ✕
                      </button>
                    </div>
                    {task.description && <p className="card-desc">{task.description}</p>}

                    <div className="card-chips">
                      {task.role && task.role !== 'free' && (
                        <span className={`chip chip-role-${task.role}`}>{ROLE_LABEL[task.role]}</span>
                      )}
                      {task.ownedFiles && task.ownedFiles.length > 0 && (
                        <span className="chip" title={task.ownedFiles.join('\n')}>
                          📄 {task.ownedFiles.length} dosya
                        </span>
                      )}
                      {task.review && (
                        <span
                          className={`chip ${task.review.approve ? 'chip-ok' : 'chip-bad'}`}
                          title={`${task.review.notes}${
                            task.review.violations.length > 0
                              ? `\n\nSahiplik ihlali:\n${task.review.violations.join('\n')}`
                              : ''
                          }`}
                        >
                          {task.review.approve ? '✓ Onaylandı' : '✗ Reddedildi'}
                        </span>
                      )}
                    </div>

                    <div className="card-bottom">
                      <span
                        className="card-dir"
                        title={
                          task.branch
                            ? `${task.projectDir}\n${task.worktreePath ?? ''}`
                            : task.projectDir
                        }
                      >
                        {task.branch ? `🌿 ${task.branch}` : `📁 ${basename(task.projectDir)}`}
                        {!task.branch && task.useWorktree ? ' · ⧉' : ''}
                      </span>
                      <span className="card-actions">
                        {task.status === 'backlog' && (
                          <button
                            className="btn btn-start"
                            disabled={!canStart}
                            title={
                              canStart
                                ? 'Bir panelde Claude Code ile başlat'
                                : 'Panel ızgarası dolu — önce bir panel kapat'
                            }
                            onClick={() => onStart(task)}
                          >
                            ▶ Başlat
                          </button>
                        )}
                        {task.status === 'review' && task.worktreePath && (
                          <button
                            className="btn btn-review"
                            disabled={reviewingId !== null}
                            title="Reviewer ajanı worktree'deki değişiklikleri inceler"
                            onClick={() => onReview(task)}
                          >
                            {reviewing ? '🔍 İnceleniyor…' : '🔍 İncele'}
                          </button>
                        )}
                        {task.status === 'review' && task.review?.approve && task.branch && (
                          <button
                            className="btn btn-start"
                            disabled={merging}
                            title="Onaylı dalı ana kopyaya birleştir"
                            onClick={() => onMerge(task)}
                          >
                            {merging ? '⇤ Birleştiriliyor…' : '⇤ Birleştir'}
                          </button>
                        )}
                      </span>
                    </div>
                  </article>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}
