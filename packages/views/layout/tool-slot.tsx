"use client";

// Where the window shows its open tools: in the header of the page on screen.
// A header leaves a slot, the window draws into the widest one. Without a
// window, as in a browser, there is no slot at all.

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

type Register = (node: HTMLElement) => () => void;

const RegisterContext = createContext<Register | null>(null);
const NodesContext = createContext<readonly HTMLElement[]>([]);

export function ToolSlotProvider({ children }: { children: ReactNode }) {
  const [nodes, setNodes] = useState<readonly HTMLElement[]>([]);
  const register = useCallback<Register>((node) => {
    setNodes((current) => [...current, node]);
    return () => setNodes((current) => current.filter((other) => other !== node));
  }, []);
  return (
    <RegisterContext.Provider value={register}>
      <NodesContext.Provider value={nodes}>{children}</NodesContext.Provider>
    </RegisterContext.Provider>
  );
}

export function ToolSlot() {
  const register = useContext(RegisterContext);
  const [node, setNode] = useState<HTMLElement | null>(null);
  useEffect(() => (node && register ? register(node) : undefined), [node, register]);
  return register ? <div ref={setNode} data-slot="tool-slot" className="flex min-w-0 items-center empty:hidden" /> : null;
}

/** The slots on screen now. */
export const useToolSlots = (): readonly HTMLElement[] => useContext(NodesContext);
