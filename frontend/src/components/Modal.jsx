import { X } from 'lucide-react'
import { useEffect, useId, useRef } from 'react'

export function Modal({ title, onClose, children, wide = false, fixedActions = false }) {
  const titleId = useId()
  const dialog = useRef(null)
  const heading = useRef(null)
  useEffect(() => {
    const before = document.activeElement
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previousOverflow
      const returnTarget = before?.isConnected && before !== document.body && !before.matches(':disabled')
        ? before
        : document.querySelector('.workspace-title')
      returnTarget?.focus({ preventScroll: true })
    }
  }, [])
  useEffect(() => {
    heading.current?.focus()
  }, [title])

  function handleKeys(event) {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault()
      onClose()
    }
    if (event.key !== 'Tab') return
    const controls = [...dialog.current.querySelectorAll('button, input, select, textarea, a[href], [tabindex]')]
      .filter((element) => element.tabIndex >= 0 && !element.matches(':disabled') && element.getClientRects().length)
    const edge = event.shiftKey ? controls[0] : controls.at(-1)
    if (document.activeElement === edge || !controls.includes(document.activeElement)) {
      event.preventDefault()
      const next = event.shiftKey ? controls.at(-1) : controls[0]
      next?.focus()
    }
  }
  return (
    <div
      className="workspace-dialog-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={handleKeys}
        className={`max-h-[90vh] w-full ${
          wide ? 'max-w-5xl' : 'max-w-xl'
        } ${fixedActions ? 'workspace-fixed-dialog' : 'overflow-y-auto'} rounded-2xl bg-white p-6 shadow-2xl`}
      >
        <div className="workspace-modal-title mb-5 flex items-center justify-between">
          <h2 ref={heading} id={titleId} tabIndex={-1} className="text-xl font-semibold text-slate-900">
            {title}
          </h2>
          <button type="button" onClick={onClose} aria-label="Tutup dialog">
            <X size={20} />
          </button>
        </div>
        <div className="workspace-modal-content">{children}</div>
      </section>
    </div>
  )
}

export function FormField({ name, label, type = 'text', required = false }) {
  return (
    <label className="block text-sm font-medium text-slate-700">
      {label}{required && <span className="workspace-required"> · Wajib</span>}
      <input
        name={name}
        type={type}
        required={required}
        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
      />
    </label>
  )
}

export function ModalActions({ onCancel, saving, submitLabel, disabled = false, formNoValidate = false, error }) {
  return (
    <div className="workspace-modal-actions flex flex-wrap justify-end gap-3" aria-busy={saving}>
      {error && <p role="alert" className="w-full rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <button
        type="button"
        onClick={onCancel}
        className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium"
      >
        Batal
      </button>
      <button
        type="submit"
        formNoValidate={formNoValidate}
        disabled={saving || disabled}
        className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
      >
        {saving ? 'Mohon tunggu…' : submitLabel}
      </button>
    </div>
  )
}
