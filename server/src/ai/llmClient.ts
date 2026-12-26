export interface LlmGenerateRequest {
  systemPrompt: string;
  userPrompt: string;
  tier: 'fast' | 'smart';
  timeoutMs: number;
  maxOutputTokens?: number;
  jsonMode?: boolean;
  /** Higher-priority calls (moderation, ask) bypass soft reserve when RPM is tight. */
  priority?: 'high' | 'low';
}

export interface LlmGenerateResult {
  text: string;
  provider: string;
  model: string;
}

export interface LlmClient {
  readonly isConfigured: boolean;
  generateText(req: LlmGenerateRequest): Promise<LlmGenerateResult>;
}

export interface GeminiLlmClientOptions {
  apiKey: string;
  fastModel: string;
  smartModel: string;
  maxRpm: number;
  circuitFailureThreshold?: number;
  circuitCooldownMs?: number;
  fetchFn?: typeof fetch;
  now?: () => number;
}

interface GeminiResponseJson {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
  error?: { message?: string };
}

/**
 * Provider-agnostic LLM client backed by Google Gemini REST API.
 * Includes:
 * - AbortController timeout per call
 * - Sliding-window RPM quota guard (protects free-tier limits; reserves slots for high-priority Ask/Moderation)
 * - Circuit breaker (opens for 30s after consecutive failures to avoid cascading latency)
 * - Never logs API keys or raw prompt secrets
 */
export class GeminiLlmClient implements LlmClient {
  private readonly apiKey: string;
  private readonly fastModel: string;
  private readonly smartModel: string;
  private readonly maxRpm: number;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;

  private callTimestamps: number[] = [];
  private consecutiveFailures = 0;
  private circuitOpenUntil = 0;

  constructor(options: GeminiLlmClientOptions) {
    this.apiKey = options.apiKey.trim();
    this.fastModel = options.fastModel.trim() || 'gemini-3.5-flash-lite';
    this.smartModel = options.smartModel.trim() || 'gemini-2.5-flash';
    this.maxRpm = Math.max(1, Math.floor(options.maxRpm));
    this.failureThreshold = options.circuitFailureThreshold ?? 5;
    this.cooldownMs = options.circuitCooldownMs ?? 30_000;
    this.fetchFn = options.fetchFn ?? fetch;
    this.now = options.now ?? (() => Date.now());
  }

  public get isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  private pruneWindow(nowMs: number): void {
    const cutoff = nowMs - 60_000;
    while (this.callTimestamps.length > 0 && this.callTimestamps[0] <= cutoff) {
      this.callTimestamps.shift();
    }
  }

  public async generateText(req: LlmGenerateRequest): Promise<LlmGenerateResult> {
    if (!this.isConfigured) {
      throw new Error('LLM API key is not configured');
    }

    const nowMs = this.now();
    if (nowMs < this.circuitOpenUntil) {
      throw new Error('LLM circuit breaker is open');
    }

    this.pruneWindow(nowMs);
    const priority = req.priority ?? 'high';
    const effectiveCap =
      priority === 'low' && this.maxRpm >= 4 ? Math.max(1, this.maxRpm - 3) : this.maxRpm;

    if (this.callTimestamps.length >= effectiveCap) {
      throw new Error(`LLM RPM budget reached (${this.callTimestamps.length}/${effectiveCap})`);
    }

    this.callTimestamps.push(nowMs);

    const model = req.tier === 'smart' ? this.smartModel : this.fastModel;
    // Pass API key via header rather than URL query string so it never leaks in proxy/error URLs.
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), req.timeoutMs);

    try {
      const generationConfig: Record<string, unknown> = {
        temperature: req.tier === 'fast' ? 0.3 : 0.1,
        maxOutputTokens: req.maxOutputTokens ?? 256,
      };
      if (req.jsonMode) {
        generationConfig.responseMimeType = 'application/json';
      }

      const res = await this.fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': this.apiKey,
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: req.systemPrompt }],
          },
          contents: [
            {
              role: 'user',
              parts: [{ text: req.userPrompt }],
            },
          ],
          generationConfig,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        this.recordFailure(nowMs);
        throw new Error(`Gemini HTTP ${res.status}`);
      }

      const data = (await res.json()) as GeminiResponseJson;
      const text = data.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? '')
        .join('')
        .trim();

      if (!text) {
        this.recordFailure(nowMs);
        throw new Error('Gemini returned empty response');
      }

      this.consecutiveFailures = 0;
      this.circuitOpenUntil = 0;

      return {
        text,
        provider: 'gemini',
        model,
      };
    } catch (err) {
      if (!(err instanceof Error && err.message.startsWith('Gemini '))) {
        this.recordFailure(nowMs);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  private recordFailure(nowMs: number): void {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.failureThreshold) {
      this.circuitOpenUntil = nowMs + this.cooldownMs;
    }
  }
}

export class DisabledLlmClient implements LlmClient {
  public readonly isConfigured = false;

  public async generateText(): Promise<LlmGenerateResult> {
    throw new Error('LLM client is disabled');
  }
}
