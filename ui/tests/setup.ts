import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach } from 'vitest'
import { resetStubSdk, stubApi } from './stubs/app-sdk'
import { bindAppApi } from '../src/devFleetApi'
import { runModuleStateResets } from '../src/host/moduleStateReset'

// The page binds the host's scoped client on render; a test that calls the API
// module directly gets the same stand-in.
bindAppApi(stubApi)

// The tab strip observes its scroller for the scroll-edge fades.
if (!('ResizeObserver' in globalThis)) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
}

// jsdom has no PointerEvent: without one a `pointerdown` arrives as a plain
// Event with no `clientX`, and the pane resizer never moves.
if (typeof window !== 'undefined' && !window.PointerEvent) {
  class PointerEventPolyfill extends MouseEvent {
    readonly pointerId: number
    readonly pointerType: string
    constructor(type: string, params: PointerEventInit = {}) {
      super(type, params)
      this.pointerId = params.pointerId ?? 0
      this.pointerType = params.pointerType ?? ''
    }
  }
  ;(window as unknown as { PointerEvent: unknown }).PointerEvent = PointerEventPolyfill
  ;(globalThis as unknown as { PointerEvent: unknown }).PointerEvent = PointerEventPolyfill
}
if (typeof window !== 'undefined' && !HTMLElement.prototype.hasPointerCapture) {
  HTMLElement.prototype.hasPointerCapture = function () { return false }
  HTMLElement.prototype.setPointerCapture = function () {}
  HTMLElement.prototype.releasePointerCapture = function () {}
}

// Module state the page keeps (its latest action failure, the toast counter) is reset
// before each test by the modules that hold it (`host/moduleStateReset`).
beforeEach(() => { runModuleStateResets() })

afterEach(() => {
  cleanup()
  resetStubSdk()
  localStorage.clear()
  window.history.replaceState(null, '', '/')
})
