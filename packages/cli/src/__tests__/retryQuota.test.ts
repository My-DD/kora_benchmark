import {describe, expect, it, vi} from "vitest";
import {withRetry} from "../retry.js";

const GOOGLE_QUOTA_MESSAGE =
  "You exceeded your current quota, please check your plan and billing details.\n" +
  "* Quota exceeded for metric: generate_content_paid_tier_2_input_token_count, limit: 16000\n" +
  "Please retry in 0.02s.";

describe("withRetry on provider quota errors", () => {
  it("retries Google's quota error and waits the time it states", async () => {
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error(GOOGLE_QUOTA_MESSAGE))
      .mockResolvedValue("ok");
    const delays: number[] = [];

    const result = await withRetry(fn, {
      initialDelayMs: 5000,
      onRetry: (_attempt, _error, delayMs) => delays.push(delayMs),
    });

    expect(result).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(2);
    expect(delays).toEqual([20]);
  });

  it("retries an error that carries HTTP status 429", async () => {
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(
        Object.assign(new Error("Slow down."), {statusCode: 429})
      )
      .mockResolvedValue("ok");

    expect(await withRetry(fn, {initialDelayMs: 1, jitterFactor: 0})).toBe(
      "ok"
    );
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("still does not retry an unrelated error", async () => {
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValue(new Error("Unauthorized."));

    await expect(withRetry(fn, {initialDelayMs: 1})).rejects.toThrow(
      "Unauthorized."
    );
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
