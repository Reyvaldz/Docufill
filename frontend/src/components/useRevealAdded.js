import { useLayoutEffect, useRef } from 'react'

const inputs = 'input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled)'

export function useRevealAdded() {
  const pending = useRef(null)

  useLayoutEffect(() => {
    if (!pending.current) return
    const { dialog, key } = pending.current
    pending.current = null
    const row = dialog?.querySelector(`[data-added-key="${CSS.escape(key)}"]`)
    if (!row) return
    for (let details = row.closest('details'); details; details = details.parentElement.closest('details')) {
      details.open = true
    }

    const input = [...row.querySelectorAll(inputs)].find((element) => element.getClientRects().length)
    const target = input || row
    target.focus({ preventScroll: true })
    const bounds = target.getBoundingClientRect()
    const scroller = row.closest('.workspace-dialog-scroll') || dialog
    const viewport = scroller.getBoundingClientRect()
    const top = Math.max(viewport.top, dialog.querySelector('.workspace-modal-title').getBoundingClientRect().bottom) + 12
    const footer = dialog.querySelector('.workspace-modal-actions')
    const bottom = Math.min(viewport.bottom, footer?.getBoundingClientRect().top ?? Infinity) - 12
    if (bounds.top < top || bounds.bottom > bottom) {
      const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
      scroller.scrollBy({ top: bounds.top - top, behavior })
    }

    row.classList.remove('workspace-added')
    row.getBoundingClientRect()
    row.classList.add('workspace-added')
  })

  return (event, key) => {
    pending.current = { dialog: event.currentTarget.closest('[role=dialog]'), key }
  }
}
