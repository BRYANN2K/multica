import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen } from "@testing-library/react"

import { HOLD_MS, HoldButton } from "../hold-button"

describe("HoldButton", () => {
  const onConfirm = vi.fn()
  beforeEach(() => {
    vi.useFakeTimers()
    onConfirm.mockReset()
  })
  afterEach(() => vi.useRealTimers())
  const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms))

  it("acts once, only when held to the end", () => {
    render(<HoldButton onConfirm={onConfirm}>Merge</HoldButton>)
    const button = screen.getByRole("button", { name: "Merge" })
    fireEvent.pointerDown(button, { button: 0 })
    wait(HOLD_MS - 50)
    fireEvent.pointerUp(button)
    fireEvent.click(button, { detail: 1 })
    wait(HOLD_MS)
    expect(onConfirm).not.toHaveBeenCalled()

    fireEvent.pointerDown(button, { button: 0 })
    wait(HOLD_MS)
    fireEvent.pointerUp(button)
    fireEvent.click(button, { detail: 1 })
    expect(onConfirm).toHaveBeenCalledOnce()
  })

  it("is held with the keyboard too", () => {
    render(<HoldButton onConfirm={onConfirm}>Merge</HoldButton>)
    const button = screen.getByRole("button")
    fireEvent.keyDown(button, { key: "Enter" })
    fireEvent.keyDown(button, { key: "Enter", repeat: true })
    wait(HOLD_MS)
    expect(onConfirm).toHaveBeenCalledOnce()
  })

  it("lets go when it is disabled halfway", () => {
    const view = render(<HoldButton onConfirm={onConfirm}>Merge</HoldButton>)
    fireEvent.pointerDown(screen.getByRole("button"), { button: 0 })
    view.rerender(<HoldButton onConfirm={onConfirm} disabled>Merge</HoldButton>)
    wait(HOLD_MS)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it("takes one press where holding is off", () => {
    render(<HoldButton onConfirm={onConfirm} hold={false}>Merge</HoldButton>)
    fireEvent.click(screen.getByRole("button"))
    expect(onConfirm).toHaveBeenCalledOnce()
  })
})
