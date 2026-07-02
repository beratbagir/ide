import { useEffect, useRef, useState } from 'react'

interface Props {
  value: string
  className?: string
  title?: string
  onChange: (value: string) => void
}

/**
 * Çift tıklayınca satır içi <input>'a dönüşen etiket.
 * Enter/odak kaybı kaydeder, Esc vazgeçer. (window.prompt Electron'da
 * desteklenmediği için adlandırmalar bu bileşenle yapılır.)
 */
export function EditableLabel({ value, className, title, onChange }: Props): JSX.Element {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [editing])

  const commit = (): void => {
    const v = draft.trim()
    if (v && v !== value) onChange(v)
    setEditing(false)
  }

  if (editing) {
    return (
      <input
        ref={inputRef}
        className={`editable-input${className ? ' ' + className : ''}`}
        value={draft}
        size={Math.max(draft.length, 4)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') commit()
          else if (e.key === 'Escape') setEditing(false)
        }}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      />
    )
  }

  return (
    <span
      className={className}
      title={title ?? `${value} — çift tıkla: yeniden adlandır`}
      onDoubleClick={(e) => {
        e.stopPropagation()
        setDraft(value)
        setEditing(true)
      }}
    >
      {value}
    </span>
  )
}
