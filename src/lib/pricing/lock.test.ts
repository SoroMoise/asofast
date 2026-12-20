import { describe, expect, it } from "vitest";

import { withLock } from "./lock";

const tick = () => new Promise((r) => setTimeout(r, 5));

describe("withLock", () => {
  it("runs the tasks of one key one after the other, even after a failure", async () => {
    const events: string[] = [];
    const first = withLock("p1", async () => {
      events.push("a:start");
      await tick();
      events.push("a:end");
      throw new Error("a failed");
    });
    const second = withLock("p1", async () => {
      events.push("b:start");
      await tick();
      events.push("b:end");
      return "b";
    });
    await expect(first).rejects.toThrow("a failed");
    await expect(second).resolves.toBe("b");
    expect(events).toEqual(["a:start", "a:end", "b:start", "b:end"]);
  });

  it("does not hold back another key", async () => {
    const events: string[] = [];
    await Promise.all([
      withLock("p2", async () => {
        events.push("x:start");
        await tick();
        events.push("x:end");
      }),
      withLock("p3", async () => {
        events.push("y:start");
        await tick();
        events.push("y:end");
      }),
    ]);
    expect(events.slice(0, 2).sort()).toEqual(["x:start", "y:start"]);
  });
});
