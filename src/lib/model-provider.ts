import { z } from "zod";
import type { AiImage } from "./ai";

export type ModelInput = {
  system: string; user: string; images?: AiImage[]; maxTokens?: number;
  temperature?: number; timeoutMs?: number; think?: boolean;
};

export interface ModelProvider {
  readonly kind: "local" | "cloud";
  readonly model: string;
  generate(input: ModelInput): Promise<unknown>;
}

const modelName = z.string().trim().min(1).max(128).regex(/^[A-Za-z0-9._:/-]+$/);
export const localModel = z.strictObject({ model: modelName, vision: z.boolean() });
export type LocalModel = z.infer<typeof localModel>;

// Transport is bewust een injectiepunt. Er is geen standaard HTTP-client en geen
// terugval naar een cloudmodel. Vrijgave en logging per BV gaan vóór activering.
export type LocalTransport = (request: {
  companyId: number; url: string; body: Record<string, unknown>; signal: AbortSignal;
}) => Promise<unknown>;

export function localProvider(companyId: number, base: string, model: LocalModel, transport: LocalTransport): ModelProvider {
  const config = localModel.parse(model);
  const url = new URL(base);
  if (!Number.isSafeInteger(companyId) || companyId < 1 ||
    !["127.0.0.1","[::1]","localhost"].includes(url.hostname) || !["http:","https:"].includes(url.protocol) ||
    url.username || url.password || url.search || url.hash || !["/", "/v1", "/v1/"].includes(url.pathname))
    throw new Error("Alleen een lokale modelserver is toegestaan.");
  return {
    kind: "local", model: config.model,
    async generate(input) {
      if (input.images?.length && !config.vision) throw new Error("Dit model accepteert alleen tekst.");
      const content = input.images?.length ? [
        { type: "text", text: input.user },
        ...input.images.map(img => ({ type: "image_url", image_url: { url: "data:" + img.mime + ";base64," + img.data.toString("base64") } })),
      ] : input.user;
      const response = await transport({ companyId, url: new URL("/v1/chat/completions", url).href,
        signal: AbortSignal.timeout(input.timeoutMs ?? 60000),
        body: { model: config.model, stream: false, response_format: { type: "json_object" },
          max_tokens: input.maxTokens ?? 2000, temperature: input.temperature ?? 0,
          messages: [{ role: "system", content: input.system }, { role: "user", content }] },
      });
      const result = z.object({ choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1) }).parse(response);
      return z.record(z.string(), z.unknown()).parse(JSON.parse(result.choices[0].message.content));
    },
  };
}
