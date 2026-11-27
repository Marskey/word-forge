import { onBeforeUnmount, type Ref } from 'vue'

let locks = 0
let restorePage: (() => void) | undefined

function lockPage(): () => void {
  if (locks++ === 0) {
    const root = document.documentElement
    const body = document.body
    const { scrollX, scrollY } = window
    const previous = {
      position: body.style.position, top: body.style.top, left: body.style.left,
      width: body.style.width, overflow: body.style.overflow, paddingRight: body.style.paddingRight,
    }
    const rootOverflow = root.style.overflow
    const scrollbarWidth = window.innerWidth - root.clientWidth
    if (scrollbarWidth > 0) body.style.paddingRight = `${parseFloat(getComputedStyle(body).paddingRight) + scrollbarWidth}px`
    // Fix the page at its current position: overflow alone does not reliably
    // stop background touch scrolling in mobile Safari.
    Object.assign(body.style, { position: 'fixed', top: `${-scrollY}px`, left: `${-scrollX}px`, width: '100%', overflow: 'hidden' })
    root.style.overflow = 'hidden'
    restorePage = () => {
      Object.assign(body.style, previous)
      root.style.overflow = rootOverflow
      window.scrollTo({ left: scrollX, top: scrollY, behavior: 'instant' })
    }
  }
  let released = false
  return () => {
    if (released) return
    released = true
    if (--locks === 0) { restorePage?.(); restorePage = undefined }
  }
}

export function useModalDialog(dialog: Ref<HTMLDialogElement | undefined>) {
  let active: HTMLDialogElement | undefined
  let unlock: (() => void) | undefined
  function release() {
    active?.removeEventListener('close', onClose)
    active = undefined
    unlock?.()
    unlock = undefined
  }
  function onClose() { if (!active?.open) release() }
  function showModal() {
    const element = dialog.value
    if (!element?.isConnected || element.open) return
    active = element
    unlock = lockPage()
    element.addEventListener('close', onClose)
    try { element.showModal() }
    catch (error) { release(); throw error }
  }
  function close() {
    // Native focus restoration happens while the background is still fixed.
    active?.close()
    release()
  }
  onBeforeUnmount(close)
  return { showModal, close }
}
