import {
  JudgeRefusalError,
  JudgeTimeoutError,
  JudgeTransportError,
  type JudgePort,
  type JudgeRequest,
  type JudgeResponse,
} from "../instruments/judge.js"
import { instrumentBindingIssues } from "../instruments/registry.js"
import {
  renderAppraisalMessages,
  renderGateTokenMessages,
  type ChatMessage,
} from "../instruments/templates.js"

export interface OpenAICompatibleOptions {
  /** Base URL including version prefix, e.g. https://api.openai.com/v1 */
  baseUrl?: string
  /** Optional bearer token. Secrets stay in the host adapter, never in profiles or pure kernels. */
  apiKey?: string
  /** Injectable fetch for tests, proxies or custom transports. */
  fetch?: typeof fetch
  /** Request timeout in milliseconds. Default 60000. */
  timeoutMs?: number
  /** Extra provider-specific headers. */
  headers?: Record<string, string>
}

interface ChatCompletionResponse {
  model?: unknown
  choices?: unknown
}

/**
 * Reference adapter for OpenAI-compatible chat-completions endpoints.
 * It only transports raw structured output; parsing, grounding, drift checks and decisions stay in CanonProof.
 * Profiles must pin an immutable modelVersion. If the provider reports a different runtime version,
 * the runner records `version_drift` rather than accepting the reading.
 */
export function createOpenAICompatibleAdapter(options: OpenAICompatibleOptions = {}): JudgePort {
  const baseUrl = (options.baseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, "")
  const fetchImpl = options.fetch ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? 60_000
  if (typeof fetchImpl !== "function") {
    throw new JudgeTransportError("No fetch implementation is available for the OpenAI-compatible adapter")
  }

  return {
    async read(request: JudgeRequest): Promise<JudgeResponse> {
      const { profile } = request
      if (profile.kind !== "model" || profile.model === undefined) {
        throw new JudgeTransportError("OpenAI-compatible adapter only serves pinned model profiles")
      }
      const bindingIssues = instrumentBindingIssues(
        profile,
        request.kind,
        request.kind === "gate_token" ? request.token : undefined,
      )
      if (bindingIssues.length > 0) {
        throw new JudgeTransportError(
          `Model profile does not pin the implemented instrument: ${bindingIssues.map((issue) => `${issue.field}: ${issue.message}`).join("; ")}`,
        )
      }
      const messages: ChatMessage[] =
        request.kind === "gate_token"
          ? renderGateTokenMessages(request.token, request.evidence)
          : renderAppraisalMessages(request.standard, request.dossier)
      const body: Record<string, unknown> = {
        model: profile.model,
        messages,
        response_format: { type: "json_object" },
      }
      if (profile.params?.temperature !== undefined) body.temperature = profile.params.temperature
      if (profile.params?.topP !== undefined) body.top_p = profile.params.topP
      if (profile.params?.seed !== undefined) body.seed = profile.params.seed
      if (profile.params?.maxOutputTokens !== undefined) body.max_tokens = profile.params.maxOutputTokens

      const headers: Record<string, string> = {
        "content-type": "application/json",
        ...(options.headers ?? {}),
      }
      if (options.apiKey !== undefined) headers.authorization = `Bearer ${options.apiKey}`
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        let response: Response
        try {
          response = await fetchImpl(`${baseUrl}/chat/completions`, {
            method: "POST",
            headers,
            body: JSON.stringify(body),
            signal: controller.signal,
          })
        } catch (error) {
          if (controller.signal.aborted || isAbortLike(error)) {
            throw new JudgeTimeoutError(`Model request exceeded ${timeoutMs} ms`)
          }
          throw new JudgeTransportError(error instanceof Error ? error.message : String(error))
        }
        if (!response.ok) {
          let detail = ""
          try {
            detail = (await response.text()).slice(0, 500)
          } catch (error) {
            if (controller.signal.aborted || isAbortLike(error)) {
              throw new JudgeTimeoutError(`Model request exceeded ${timeoutMs} ms`)
            }
          }
          if (response.status === 408 || response.status === 504) {
            throw new JudgeTimeoutError(`Model endpoint timed out (HTTP ${response.status})${detail ? `: ${detail}` : ""}`)
          }
          throw new JudgeTransportError(`Model endpoint returned HTTP ${response.status}${detail ? `: ${detail}` : ""}`)
        }
        let payload: ChatCompletionResponse
        try {
          payload = (await response.json()) as ChatCompletionResponse
        } catch (error) {
          if (controller.signal.aborted || isAbortLike(error)) {
            throw new JudgeTimeoutError(`Model request exceeded ${timeoutMs} ms`)
          }
          throw new JudgeTransportError("Model endpoint returned a non-JSON response envelope")
        }
        if (payload === null || typeof payload !== "object") {
          throw new JudgeTransportError("Model endpoint returned a malformed response envelope")
        }
        const choice = Array.isArray(payload.choices) ? (payload.choices[0] as Record<string, unknown> | undefined) : undefined
        if (choice === undefined || choice === null || typeof choice !== "object") {
          throw new JudgeTransportError("Model endpoint response has no choices[0]")
        }
        if (choice.finish_reason === "content_filter") {
          throw new JudgeRefusalError("Model provider refused the request (content_filter)")
        }
        if (choice.finish_reason === "length") {
          throw new JudgeTransportError("Model provider truncated the response at its token limit")
        }
        const message = choice.message as Record<string, unknown> | undefined
        if (message === undefined || message === null || typeof message !== "object") {
          throw new JudgeTransportError("Model endpoint response has no assistant message")
        }
        if (typeof message.refusal === "string" && message.refusal !== "") {
          throw new JudgeRefusalError(message.refusal)
        }
        let content: unknown = message.content
        if (Array.isArray(content)) {
          content = content
            .map((part) => (part !== null && typeof part === "object" && typeof (part as Record<string, unknown>).text === "string" ? (part as Record<string, unknown>).text : ""))
            .join("")
        }
        if (typeof payload.model !== "string" || payload.model.trim() === "") {
          throw new JudgeTransportError("Model endpoint did not report its runtime model version")
        }
        const responseEnvelope: JudgeResponse = { output: content, actualModelVersion: payload.model }
        return responseEnvelope
      } finally {
        clearTimeout(timer)
      }
    },
  }
}

function isAbortLike(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")
}
