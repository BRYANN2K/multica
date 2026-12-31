import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Dialog, DialogContent, DialogTitle } from "@multica/ui/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { useDialogReturnFocus } from "./use-dialog-return-focus";

function Harness() {
  const [open, setOpen] = useState(false);
  const finalFocus = useDialogReturnFocus(open);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger>Row actions</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onClick={() => setOpen(true)}>Settings</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent finalFocus={finalFocus}>
          <DialogTitle>Modal title</DialogTitle>
          <button type="button" onClick={() => setOpen(false)}>
            Close modal
          </button>
        </DialogContent>
      </Dialog>
    </>
  );
}

describe("useDialogReturnFocus from a menu", () => {
  it("returns to the menu's button, the item being gone", async () => {
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "Row actions" });
    fireEvent.click(trigger);
    const item = await screen.findByRole("menuitem", { name: "Settings" });
    item.focus();
    fireEvent.click(item);
    fireEvent.click(await screen.findByRole("button", { name: "Close modal" }));
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});
