import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { validate } from "../src/middleware/validate.js";
import { asyncHandler } from "../src/utils/asyncHandler.js";
describe("foundation middleware", () => {
  it("forwards asynchronous failures", async () => {
    const next = vi.fn();
    asyncHandler(async () => { throw new Error("failure"); })({} as never, {} as never, next);
    await vi.waitFor(() => expect(next).toHaveBeenCalledOnce());
  });
  it("forwards Zod validation errors", async () => {
    const next = vi.fn();
    await validate(z.object({ body: z.object({ name: z.string() }) }))({ body: {}, query: {}, params: {} } as never, {} as never, next);
    expect(next.mock.calls[0][0]).toBeInstanceOf(z.ZodError);
  });
});
