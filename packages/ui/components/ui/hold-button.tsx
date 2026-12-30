"use client"

import { useEffect, useRef, useState, type ComponentProps } from "react"

import { Button } from "@multica/ui/components/ui/button"
import { cn } from "@multica/ui/lib/utils"

/** Long enough to be meant, short enough not to be a wait. */
export const HOLD_MS = 800

interface HoldButtonProps extends Omit<ComponentProps<typeof Button>, "onClick"> {
  /** Runs once the button was held to the end. */
  onConfirm: () => void
  /** Off, one press is enough. */
  hold?: boolean
}

/**
 * A button for what cannot be taken back: it acts once held to the end. The
 * fill shows the time left, so it is linear; let go early, it runs back fast.
 * A screen reader's press has no length, so it acts at once.
 */
function HoldButton({ onConfirm, hold = true, disabled, className, children, ...props }: HoldButtonProps) {
  const [holding, setHolding] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const confirm = useRef(onConfirm)
  useEffect(() => {
    confirm.current = onConfirm
  })

  const stop = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    setHolding(false)
  }
  useEffect(() => {
    if (disabled) stop()
  }, [disabled])
  useEffect(() => stop, [])

  if (!hold) {
    return (
      <Button {...props} disabled={disabled} className={className} onClick={onConfirm}>
        {children}
      </Button>
    )
  }

  const start = () => {
    if (disabled || timer.current) return
    setHolding(true)
    timer.current = setTimeout(() => {
      stop()
      confirm.current()
    }, HOLD_MS)
  }

  return (
    <Button
      {...props}
      data-slot="hold-button"
      data-holding={holding || undefined}
      disabled={disabled}
      className={cn("relative touch-none overflow-hidden", className)}
      onPointerDown={(event) => {
        if (event.button === 0) start()
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={stop}
      onBlur={stop}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return
        event.preventDefault()
        if (!event.repeat) start()
      }}
      onKeyUp={stop}
      onClick={(event) => {
        // A mouse, a finger and the keyboard went through the hold above.
        if (event.detail === 0 && !timer.current) confirm.current()
      }}
    >
      <span
        aria-hidden="true"
        style={{ transitionDuration: holding ? `${HOLD_MS}ms` : undefined }}
        className={cn(
          "pointer-events-none absolute inset-0 bg-current opacity-20 transition-[clip-path] duration-200 ease-ui-out",
          holding ? "ease-linear [clip-path:inset(0)]" : "[clip-path:inset(0_100%_0_0)]",
        )}
      />
      <span className="relative inline-flex items-center gap-1.5">{children}</span>
    </Button>
  )
}

export { HoldButton }
