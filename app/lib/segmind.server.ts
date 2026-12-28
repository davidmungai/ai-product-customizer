/**
 * Segmind image-editing client (nano-banana / Gemini image editor).
 *
 * Sync endpoint returns the edited image bytes directly (content-type image/*).
 * Docs: https://www.segmind.com/models/nano-banana/api
 */

const DEFAULT_ENDPOINT = "https://api.segmind.com/v1/nano-banana";
const DEFAULT_TIMEOUT_MS = 120_000;

export type AiErrorCode =
  | "AI_NOT_CONFIGURED"
  | "AI_AUTH"
  | "AI_CREDITS"
  | "AI_BUSY"
  | "AI_REJECTED"
  | "AI_NO_IMAGE"
  | "AI_UNAVAILABLE"
  | "AI_BAD_RESPONSE"
  | "AI_TIMEOUT";

export class AiServiceError extends Error {
  code: AiErrorCode;
  /** HTTP status our proxy should return to the widget. */
  status: number;
  /** Safe, shopper-facing message. */
  userMessage: string;

  constructor(code: AiErrorCode, status: number, userMessage: string, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "AiServiceError";
    this.code = code;
    this.status = status;
    this.userMessage = userMessage;
  }
}

export interface EditImageInput {
  prompt: string;
  systemPrompt?: string;
  imageUrls: string[];
  aspectRatio?: string;
  timeoutMs?: number;
}

export interface EditImageResult {
  buffer: Buffer;
  contentType: string;
}

function endpoint(): string {
  return process.env.SEGMIND_API_URL || DEFAULT_ENDPOINT;
}

function apiKey(): string {
  return process.env.SEGMIND_API_KEY || "";
}

export function isAiConfigured(): boolean {
  return Boolean(apiKey());
}

const RETRYABLE_STATUS = new Set([500, 502, 503, 504, 520, 522, 524]);

function mapUpstreamError(status: number, detail: string): AiServiceError {
  if (status === 401 || status === 403) {
    return new AiServiceError(
      "AI_AUTH",
      502,
      "The AI service isn't configured correctly. Please let the store know.",
      `HTTP ${status} ${detail}`,
    );
  }
  if (status === 402) {
    return new AiServiceError(
      "AI_CREDITS",
      503,
      "The AI design service is temporarily out of capacity. Please try again later.",
      `HTTP 402 ${detail}`,
    );
  }
  if (status === 429) {
    return new AiServiceError(
      "AI_BUSY",
      503,
      "The AI designer is very busy right now. Please try again in a moment.",
      `HTTP 429 ${detail}`,
    );
  }
  if (status === 400 || status === 422) {
    return new AiServiceError(
      "AI_REJECTED",
      422,
      "We couldn't create that design. Try rephrasing your prompt or picking a different style.",
      `HTTP ${status} ${detail}`,
    );
  }
  return new AiServiceError(
    "AI_UNAVAILABLE",
    502,
    "The AI designer is unavailable right now. Please try again in a moment.",
    `HTTP ${status} ${detail}`,
  );
}

function decodeDataUri(value: string): { buffer: Buffer; contentType: string } | null {
  const match = /^data:([^;,]+);base64,(.+)$/i.exec(value);
  if (!match) return null;
  return {
    contentType: match[1] || "image/png",
    buffer: Buffer.from(match[2], "base64"),
  };
}

/**
 * Some Segmind endpoints return JSON ({ image: "data:image/png;base64,..." },
 * { image_url }, { output: "https://..." }) instead of raw bytes. Handle both.
 */
async function parseJsonResponse(payload: unknown): Promise<EditImageResult> {
  const obj = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  const nested =
    obj.data && typeof obj.data === "object" ? (obj.data as Record<string, unknown>) : null;
  const candidates: unknown[] = [
    obj.image,
    obj.imageUrl,
    obj.image_url,
    obj.output,
    obj.url,
    nested?.image,
    nested?.imageUrl,
    nested?.image_url,
    nested?.output,
    nested?.url,
  ];

  for (const candidate of candidates) {
    if (typeof candidate !== "string" || !candidate) continue;
    const dataUri = decodeDataUri(candidate);
    if (dataUri) return dataUri;
    if (/^https?:\/\//i.test(candidate)) {
      const res = await fetch(candidate);
      if (res.ok) {
        const contentType = res.headers.get("content-type") || "image/jpeg";
        return { buffer: Buffer.from(await res.arrayBuffer()), contentType };
      }
    }
  }
  throw new AiServiceError(
    "AI_BAD_RESPONSE",
    502,
    "The AI designer returned an unexpected result. Please try again.",
    `No image found in JSON response: ${JSON.stringify(payload).slice(0, 300)}`,
  );
}

async function requestOnce(input: EditImageInput): Promise<EditImageResult> {
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const key = apiKey();
  if (!key) {
    throw new AiServiceError(
      "AI_NOT_CONFIGURED",
      503,
      "AI design is not available right now.",
      "SEGMIND_API_KEY is not set",
    );
  }

  const body = {
    prompt: input.prompt,
    image_urls: input.imageUrls,
    aspect_ratio: input.aspectRatio || "1:1",
    response_modalities: "IMAGE",
    ...(input.systemPrompt ? { system_prompt: input.systemPrompt } : {}),
  };

  let response: Response;
  try {
    response = await fetch(endpoint(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": key,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const isTimeout =
      error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new AiServiceError(
      isTimeout ? "AI_TIMEOUT" : "AI_UNAVAILABLE",
      isTimeout ? 504 : 502,
      isTimeout
        ? "The AI designer took too long. Please try again."
        : "The AI designer is unavailable right now. Please try again in a moment.",
      String(error),
    );
  }

  if (!response.ok) {
    let detail = "";
    try {
      detail = (await response.text()).slice(0, 300);
    } catch {
      // ignore body read errors
    }
    const mapped = mapUpstreamError(response.status, detail);
    // Tag retryable statuses so the caller can retry once.
    (mapped as AiServiceError & { retryable?: boolean }).retryable = RETRYABLE_STATUS.has(
      response.status,
    );
    throw mapped;
  }

  const contentType = (response.headers.get("content-type") || "").toLowerCase();
  if (contentType.startsWith("image/")) {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length) {
      throw new AiServiceError(
        "AI_BAD_RESPONSE",
        502,
        "The AI designer returned an empty image. Please try again.",
      );
    }
    return { buffer, contentType: contentType.split(";")[0].trim() };
  }

  // JSON response: parse and extract the image.
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new AiServiceError(
      "AI_BAD_RESPONSE",
      502,
      "The AI designer returned an unexpected result. Please try again.",
    );
  }

  // Segmind/Gemini can finish without an image: NO_IMAGE (answered in text),
  // IMAGE_RECITATION (output too close to the source photo) or a safety block.
  // Surface all of them as a clean 422 the shopper can act on by rephrasing.
  const maybeData = (payload as { data?: { finish_reason?: string; message?: string } } | null)
    ?.data;
  if (maybeData && typeof maybeData === "object") {
    const finishReason = typeof maybeData.finish_reason === "string" ? maybeData.finish_reason : "";
    if (/NO_IMAGE|RECITATION|SAFETY|PROHIBITED|BLOCKED/i.test(finishReason)) {
      const noImage = /NO_IMAGE/i.test(finishReason);
      throw new AiServiceError(
        noImage ? "AI_NO_IMAGE" : "AI_REJECTED",
        422,
        noImage
          ? "The AI couldn't create an image for that request. Try describing the change differently or pick another style."
          : "The AI couldn't apply that change to this photo. Try a different prompt or style.",
        finishReason + (maybeData.message ? ` - ${maybeData.message}` : ""),
      );
    }
  }

  return parseJsonResponse(payload);
}

/**
 * Edit a product photo with the shopper's requested changes.
 *
 * Retries transient upstream failures (timeout / busy) and `AI_NO_IMAGE`:
 * the model intermittently finishes without an image even for ordinary
 * prompts, and a straight re-run usually succeeds.
 */
export async function editProductImage(input: EditImageInput): Promise<EditImageResult> {
  const maxAttempts = 3;
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await requestOnce(input);
    } catch (error) {
      lastError = error;
      const retryable =
        error instanceof AiServiceError &&
        ((error as AiServiceError & { retryable?: boolean }).retryable ||
          error.code === "AI_TIMEOUT" ||
          error.code === "AI_BUSY" ||
          error.code === "AI_NO_IMAGE");
      if (!retryable || attempt >= maxAttempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
    }
  }
  throw lastError;
}
