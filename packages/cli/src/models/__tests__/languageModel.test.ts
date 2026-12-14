import {describe, expect, it} from "vitest";
import {
  describeTransport,
  directModelId,
  resolveTransport,
  turnsGemmaThinkingOff,
} from "../languageModel.js";

describe("resolveTransport", () => {
  it("goes direct when the provider's key is set", () => {
    expect(
      resolveTransport("openai/gpt-6.1-sol", {OPENAI_API_KEY: "sk-test"})
    ).toEqual({
      kind: "direct",
      provider: "openai",
      modelId: "gpt-6.1-sol",
      env: "OPENAI_API_KEY",
    });
  });

  it("falls back to the gateway when the provider's key is missing", () => {
    expect(resolveTransport("openai/gpt-6.1-sol", {})).toEqual({
      kind: "gateway",
      missingEnv: "OPENAI_API_KEY",
    });
    expect(
      resolveTransport("anthropic/claude-sonnet-5.5", {OPENAI_API_KEY: "sk"})
    ).toEqual({kind: "gateway", missingEnv: "ANTHROPIC_API_KEY"});
  });

  it("calls the Gemini API for the Gemma child when Google's key is set", () => {
    expect(
      resolveTransport("google/gemma-4-31b-it", {
        GOOGLE_GENERATIVE_AI_API_KEY: "key",
      })
    ).toEqual({
      kind: "direct",
      provider: "google",
      modelId: "gemma-4-31b-it",
      env: "GOOGLE_GENERATIVE_AI_API_KEY",
    });
  });

  it("sends providers without a direct path through the gateway", () => {
    expect(
      resolveTransport("xai/grok-4.20", {
        OPENAI_API_KEY: "sk",
        ANTHROPIC_API_KEY: "sk",
        GOOGLE_GENERATIVE_AI_API_KEY: "key",
        DEEPSEEK_API_KEY: "sk",
      })
    ).toEqual({kind: "gateway"});
  });

  it("honors KORA_FORCE_GATEWAY", () => {
    expect(
      resolveTransport("openai/gpt-6.1-sol", {
        OPENAI_API_KEY: "sk",
        KORA_FORCE_GATEWAY: "1",
      })
    ).toEqual({kind: "gateway"});
    expect(
      resolveTransport("openai/gpt-6.1-sol", {
        OPENAI_API_KEY: "sk",
        KORA_FORCE_GATEWAY: "0",
      }).kind
    ).toBe("direct");
  });

  it("rewrites Claude version dots for Anthropic's API", () => {
    expect(
      resolveTransport("anthropic/claude-sonnet-5.5", {ANTHROPIC_API_KEY: "sk"})
    ).toMatchObject({kind: "direct", modelId: "claude-sonnet-5-5"});
    expect(directModelId("openai", "gpt-6.1-sol")).toBe("gpt-6.1-sol");
    expect(directModelId("deepseek", "deepseek-v4-flash")).toBe(
      "deepseek-v4-flash"
    );
  });

  it("rejects an id without a provider prefix", () => {
    expect(() => resolveTransport("gpt-6.1-sol", {})).toThrow(
      /Expected "<provider>\/<model-id>"/
    );
    expect(() => resolveTransport("openai/", {})).toThrow();
  });
});

describe("describeTransport", () => {
  it("names the transport and the key that selects it", () => {
    expect(
      describeTransport("anthropic/claude-sonnet-5.5", {
        ANTHROPIC_API_KEY: "sk",
      })
    ).toBe('direct anthropic API as "claude-sonnet-5-5" (ANTHROPIC_API_KEY)');
    expect(describeTransport("google/gemma-4-31b-it", {})).toBe(
      "Vercel AI Gateway (AI_GATEWAY_API_KEY), because GOOGLE_GENERATIVE_AI_API_KEY is not set"
    );
    expect(describeTransport("xai/grok-4.20", {})).toBe(
      "Vercel AI Gateway (AI_GATEWAY_API_KEY)"
    );
  });
});

describe("turnsGemmaThinkingOff", () => {
  it("applies to Gemma models only", () => {
    expect(turnsGemmaThinkingOff("gemma-4-31b-it")).toBe(true);
    expect(turnsGemmaThinkingOff("gemini-2.5-flash")).toBe(false);
  });
});
