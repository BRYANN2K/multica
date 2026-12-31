// @vitest-environment node
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { agentListOptions } from "./queries";

it("does not ask again for a failed agent list each time something new reads it", async () => {
  const queryFn = vi.fn().mockRejectedValue(new Error("down"));
  const client = new QueryClient();
  const options = { ...agentListOptions("ws"), queryFn, retry: false as const };
  const first = new QueryObserver(client, options).subscribe(() => {});
  await vi.waitFor(() => expect(client.getQueryState(options.queryKey)?.status).toBe("error"));

  const second = new QueryObserver(client, options).subscribe(() => {});
  expect(queryFn).toHaveBeenCalledTimes(1);
  expect(client.getQueryState(options.queryKey)?.status).toBe("error");

  first();
  second();
  client.clear();
});
