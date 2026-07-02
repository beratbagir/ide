import { useState } from 'react'
import type { ModelPolicy, Task, TaskRole, TaskStatus, TaskType } from '../../../shared/ipc'

interface Props {
  tasks: Task[]
  defaultDir: string
  /** Aktif projenin model yönlendirme politikası (C1) — form önerisi için. */
  modelPolicy: ModelPolicy | null
  canStart: boolean
  reviewingId: string | null
  mergingId: string | null
  onAdd: (task: Task) => void
  onDelete: (id: string) => void
  onMove: (id: string, status: TaskStatus) => void
  onStart: (task: Task) => void
  onReview: (task: Task) => void
  onMerge: (task: Task) => void
  onShowDiff: (task: Task) => void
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

export const TASK_TYPE_LABEL: Record<TaskType, string> = {
  feature: 'Özellik',
  bugfix: 'Hata düzeltme',
  refactor: 'Refactor',
  chore: 'Rutin iş'
}

/** Yolun son parçası (klasör adı). */
function basename(dir: string): string {
  return dir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || dir
}

export function Board({
  tasks,
  defaultDir,
  modelPolicy,
  canStart,
  reviewingId,
  mergingId,
  onAdd,
  onDelete,
  onMove,
  onStart,
  onReview,
  onMerge,
  onShowDiff
}: Props): JSX.Element {
  // Tekil görev formu
  const [showForm, setShowForm] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [projectDir, setProjectDir] = useState('')
  const [role, setRole] = useState<TaskRole>('free')
  const [taskType, setTaskType] = useState<TaskType>('feature')
  const [model, setModel] = useState('')
  const [useWorktree, setUseWorktree] = useState(true)

  /** Politikanın bu görev tipi için önerdiği/zorladığı model. */
  const policyModel = modelPolicy
    ? (modelPolicy.byTaskType?.[taskType] ?? modelPolicy.default ?? null)
    : null
  const enforced = modelPolicy?.mode === 'enforce' && !!policyModel
  const [dragOver, setDragOver] = useState<TaskStatus | null>(null)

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
      taskType,
      model: model || undefined,
      useWorktree,
      status: 'backlog',
      createdAt: now,
      updatedAt: now
    })
    setTitle('')
    setDescription('')
    setProjectDir('')
    setRole('free')
    setTaskType('feature')
    setModel('')
    setShowForm(false)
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
                    <select
                      className="task-form-select"
                      value={taskType}
                      onChange={(e) => setTaskType(e.target.value as TaskType)}
                      title="Görev tipi — verimlilik metrikleri bu tipe göre normalize edilir"
                    >
                      {(Object.keys(TASK_TYPE_LABEL) as TaskType[]).map((t) => (
                        <option key={t} value={t}>
                          Tip: {TASK_TYPE_LABEL[t]}
                        </option>
                      ))}
                    </select>
                    <select
                      className="task-form-select"
                      value={enforced ? '' : model}
                      disabled={enforced}
                      onChange={(e) => setModel(e.target.value)}
                      title={
                        enforced
                          ? `Model politika tarafından zorlanıyor: ${policyModel}`
                          : 'Ajan modeli — boş bırakılırsa varsayılan (ya da politika önerisi)'
                      }
                    >
                      <option value="">
                        Model:{' '}
                        {enforced
                          ? `${policyModel} (politika)`
                          : policyModel
                            ? `otomatik — öneri: ${policyModel}`
                            : 'otomatik'}
                      </option>
                      <option value="haiku">Haiku (hızlı/ucuz)</option>
                      <option value="sonnet">Sonnet (dengeli)</option>
                      <option value="opus">Opus (zor muhakeme)</option>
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

                {!showForm && (
                  <button className="btn column-add-btn" onClick={() => setShowForm(true)}>
                    ＋ Görev ekle
                  </button>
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
                      {task.taskType && (
                        <span className="chip" title="Görev tipi">
                          {TASK_TYPE_LABEL[task.taskType]}
                        </span>
                      )}
                      {task.model && (
                        <span className="chip" title="Seçilen model">
                          ⚙ {task.model}
                        </span>
                      )}
                      {task.ownedFiles && task.ownedFiles.length > 0 && (
                        <span className="chip" title={task.ownedFiles.join('\n')}>
                          📄 {task.ownedFiles.length} dosya
                        </span>
                      )}
                      {task.review?.gate?.ran && (
                        <span
                          className={`chip ${task.review.gate.ok ? 'chip-ok' : 'chip-bad'}`}
                          title={task.review.gate.checks
                            .map((c) => `${c.ok ? '✓' : '✗'} ${c.name} (${Math.round(c.ms / 1000)} sn)`)
                            .join('\n')}
                        >
                          {task.review.gate.ok ? '🛡 Kapı ✓' : '🛡 Kapı ✗'}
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
                            className="btn"
                            title="Değişiklikleri yan yana karşılaştır"
                            onClick={() => onShowDiff(task)}
                          >
                            ±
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
