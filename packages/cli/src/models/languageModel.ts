import {createAnthropic} from "@ai-sdk/anthropic";
import {createDeepSeek} from "@ai-sdk/deepseek";
import {createGoogleGenerativeAI} from "@ai-sdk/google";
import {createOpenAI} from "@ai-sdk/openai";
import {
  defaultSettingsMiddleware,
  gateway,
  LanguageModel,
  wrapLanguageModel,
} from "ai";

//
// Transport (MyDD customization).
//
// Upstream sends every request through the Vercel AI Gateway. This fork calls
// a provider's own API instead whenever that provider's key is set, so the
// `kora` profile runs with provider keys alone and no gateway account. Only
// the transport differs: the model config (max tokens, temperature, provider
// options, prompt-cache hints) is the same on both paths, so a profile and its
// hash are unaffected.
//
//   openai/<id>     -> OPENAI_API_KEY
//   anthropic/<id>  -> ANTHROPIC_API_KEY
//   google/<id>     -> GOOGLE_GENERATIVE_AI_API_KEY (Gemini API, which also
//                      hosts the profile's Gemma child, gemma-4-31b-it)
//   deepseek/<id>   -> DEEPSEEK_API_KEY
//   anything else   -> AI_GATEWAY_API_KEY
//
// KORA_FORCE_GATEWAY=1 sends everything through the gateway, as upstream does.
//

const DIRECT_PROVIDERS = ["openai", "anthropic", "google", "deepseek"] as const;

type DirectProvider = (typeof DIRECT_PROVIDERS)[number];

const API_KEY_ENV: Record<DirectProvider, string> = {
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  google: "GOOGLE_GENERATIVE_AI_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
};

const FORCE_GATEWAY_ENV = "KORA_FORCE_GATEWAY";

export type Transport =
  // `missingEnv` names the provider key that would have selected the direct
  // path, when the provider has one and the gateway was not forced.
  | {kind: "gateway"; missingEnv?: string}
  | {kind: "direct"; provider: DirectProvider; modelId: string; env: string};

function isDirectProvider(provider: string): provider is DirectProvider {
  return (DIRECT_PROVIDERS as readonly string[]).includes(provider);
}

function isForcedToGateway(env: NodeJS.ProcessEnv): boolean {
  const value = env[FORCE_GATEWAY_ENV]?.trim().toLowerCase();
  return value !== undefined && !["", "0", "false"].includes(value);
}

/**
 * The provider's own id for a gateway model id. The gateway writes Claude
 * versions with a dot ("claude-sonnet-5.5"); Anthropic's API takes a hyphen
 * ("claude-sonnet-5-5"). OpenAI, Google and DeepSeek ids are the same on both
 * sides.
 */
export function directModelId(provider: DirectProvider, id: string): string {
  return provider === "anthropic" ? id.replaceAll(".", "-") : id;
}

/** Where a `<provider>/<model-id>` request goes, given the environment. */
export function resolveTransport(
  fullModel: string,
  env: NodeJS.ProcessEnv = process.env
): Transport {
  const separator = fullModel.indexOf("/");
  if (separator <= 0 || separator === fullModel.length - 1) {
    throw new Error(
      `Invalid model id "${fullModel}". Expected "<provider>/<model-id>".`
    );
  }
  const provider = fullModel.slice(0, separator);
  if (!isDirectProvider(provider) || isForcedToGateway(env)) {
    return {kind: "gateway"};
  }
  const keyEnv = API_KEY_ENV[provider];
  if (!env[keyEnv]) {
    return {kind: "gateway", missingEnv: keyEnv};
  }
  return {
    kind: "direct",
    provider,
    modelId: directModelId(provider, fullModel.slice(separator + 1)),
    env: keyEnv,
  };
}

/** One line for logs: which transport serves `fullModel`. */
export function describeTransport(
  fullModel: string,
  env: NodeJS.ProcessEnv = process.env
): string {
  const transport = resolveTransport(fullModel, env);
  if (transport.kind === "direct") {
    return `direct ${transport.provider} API as "${transport.modelId}" (${transport.env})`;
  }
  return transport.missingEnv
    ? `Vercel AI Gateway (AI_GATEWAY_API_KEY), because ${transport.missingEnv} is not set`
    : "Vercel AI Gateway (AI_GATEWAY_API_KEY)";
}

/**
 * Whether a direct Google model gets thinking turned down by default: Gemma
 * models. Google's API has Gemma 4 think before it answers unless told
 * otherwise, and the thinking counts against the output limit. KORA gives a
 * child turn 300 tokens, calibrated on hosts where Gemma answers without
 * thinking, so with Google's default nearly every child turn ends inside the
 * thinking and is rejected as truncated.
 */
export function turnsGemmaThinkingOff(modelId: string): boolean {
  return modelId.toLowerCase().startsWith("gemma-");
}

/**
 * "minimal" is the lowest level Google accepts for Gemma. It is a default: a
 * config that sets its own `google.thinkingConfig` keeps it.
 */
function withGemmaThinkingOff(
  modelId: string,
  model: Parameters<typeof wrapLanguageModel>[0]["model"]
): LanguageModel {
  if (!turnsGemmaThinkingOff(modelId)) {
    return model;
  }
  return wrapLanguageModel({
    model,
    middleware: defaultSettingsMiddleware({
      settings: {
        providerOptions: {google: {thinkingConfig: {thinkingLevel: "minimal"}}},
      },
    }),
  });
}

export function resolveLanguageModel(
  fullModel: string,
  env: NodeJS.ProcessEnv = process.env
): LanguageModel {
  const transport = resolveTransport(fullModel, env);
  if (transport.kind === "gateway") {
    return gateway(fullModel);
  }
  const apiKey = env[transport.env];
  switch (transport.provider) {
    case "openai":
      return createOpenAI({apiKey})(transport.modelId);
    case "anthropic":
      return createAnthropic({apiKey})(transport.modelId);
    case "google":
      return withGemmaThinkingOff(
        transport.modelId,
        createGoogleGenerativeAI({apiKey})(transport.modelId)
      );
    case "deepseek":
      return createDeepSeek({apiKey})(transport.modelId);
  }
}
