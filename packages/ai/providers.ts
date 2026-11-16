import { safeStorage } from 'electron'
import { z } from 'zod'
import { providerInput, type ProviderInput, type ProviderStatus } from '../domain/tools.ts'
import { readJson, writeJson } from '../storage/json-file.ts'

export const defaultEndpoints = {
  OpenAI: 'https://api.openai.com/v1',
  Anthropic: 'https://api.anthropic.com/v1',
  Gemini: 'https://generativelanguage.googleapis.com/v1beta',
  DeepSeek: 'https://api.deepseek.com',
  Compatible: '', Ollama: 'http://127.0.0.1:11434',
}

type Settings = Omit<ProviderInput, 'key'>
const savedConfig = z.object({
  config: providerInput.omit({ key: true }), encrypted: z.string().max(15_000),
  day: z.iso.date(), count: z.int().min(0).max(500),
})
type Saved = z.infer<typeof savedConfig>

export function normalizeEndpoint(config: Pick<ProviderInput, 'provider' | 'endpoint'>) {
  let endpoint: URL
  try { endpoint = new URL(config.endpoint || defaultEndpoints[config.provider]) }
  catch { throw new Error('Enter a valid provider endpoint.') }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)
  if (endpoint.username || endpoint.password || endpoint.hash || endpoint.search ||
    !(endpoint.protocol === 'https:' || (local && endpoint.protocol === 'http:'))) {
    throw new Error('Use HTTPS or a local loopback endpoint.')
  }
  if (config.provider !== 'Compatible' && config.provider !== 'Ollama' &&
    endpoint.origin !== new URL(defaultEndpoints[config.provider]).origin) {
    throw new Error('Use the Compatible provider to configure a different service.')
  }
  return endpoint.href.replace(/\/+$/, '')
}

export function requestFor(config: Settings, key: string, prompt: string) {
  const base = normalizeEndpoint(config)
  const model = config.model
  const limit = config.outputTokens
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  let path = '/chat/completions'
  let data: object = { model, messages: [{ role: 'user', content: prompt }], max_tokens: limit, stream: false }
  switch (config.provider) {
    case 'Anthropic':
      path = '/messages'
      headers['x-api-key'] = key
      headers['anthropic-version'] = '2023-06-01'
      break
    case 'Gemini':
      path = '/models/' + encodeURIComponent(model.replace(/^models\//, '')) + ':generateContent'
      headers['x-goog-api-key'] = key
      data = { contents: [{ parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: limit } }
      break
    case 'Ollama':
      path = '/api/chat'
      data = { model, messages: [{ role: 'user', content: prompt }], options: { num_predict: limit }, stream: false }
      if (key) headers.authorization = 'Bearer ' + key
      break
    case 'OpenAI':
      data = { model, messages: [{ role: 'user', content: prompt }], max_completion_tokens: limit, stream: false }
      if (key) headers.authorization = 'Bearer ' + key
      break
    default:
      if (key) headers.authorization = 'Bearer ' + key
  }
  return { url: base + path, headers, data }
}

const answerEnvelopes = {
  anthropic: z.object({ content: z.array(z.object({ text: z.string().optional() })).max(40) }),
  gemini: z.object({ candidates: z.array(z.object({ content: z.object({ parts: z.array(z.object({ text: z.string().optional() })).max(80) }) })).min(1) }),
  openAI: z.object({ choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1) }),
  ollama: z.object({ message: z.object({ content: z.string() }) }),
}

async function boundedResponse(response: Response) {
  if (!response.body) throw new Error('The provider returned an empty response.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let length = 0
  let out = ''
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) return JSON.parse(out + decoder.decode()) as unknown
      length += chunk.value.byteLength
      if (length > 524_288) throw new Error('Provider response exceeded the size limit.')
      out += decoder.decode(chunk.value, { stream: true })
    }
  } finally { await reader.cancel().catch(() => {}) }
}

export class AssistantService {
  #running = false
  constructor(private readonly path: string, private readonly fetcher = fetch) {}

  get(): ProviderStatus | null {
    const saved = this.#load()
    return saved ? this.#status(saved) : null
  }

  save(raw: unknown): ProviderStatus {
    const { key, ...input } = providerInput.parse(raw)
    const config = { ...input, endpoint: normalizeEndpoint(input) }
    const previous = this.#load()
    const keep = previous?.config.provider === config.provider && previous.config.endpoint === config.endpoint
    if (key && !safeStorage.isEncryptionAvailable()) throw new Error('Windows credential encryption is unavailable.')
    const encrypted = key ? safeStorage.encryptString(key).toString('base64') : keep ? previous.encrypted : ''
    if (!encrypted && ['OpenAI', 'Anthropic', 'Gemini', 'DeepSeek'].includes(config.provider)) {
      throw new Error('Add the provider API key.')
    }
    const saved = { config, encrypted, day: previous?.day ?? this.#today(), count: previous?.count ?? 0 }
    writeJson(this.path, saved)
    return this.#status(saved)
  }

  async ask(prompt: string) {
    if (this.#running) throw new Error('Wait for the active AI request.')
    const saved = this.#load()
    if (!saved) throw new Error('Set up an AI provider first.')
    const today = this.#today()
    const count = saved.day === today ? saved.count : 0
    if (count >= saved.config.dailyRequests) throw new Error('The daily AI request limit has been reached.')
    const key = saved.encrypted ? safeStorage.decryptString(Buffer.from(saved.encrypted, 'base64')) : ''
    const request = requestFor(saved.config, key, prompt)
    this.#running = true
    try {
      writeJson(this.path, { ...saved, day: today, count: count + 1 })
      let response: Response
      try {
        response = await this.fetcher(request.url, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90_000),
          headers: request.headers, body: JSON.stringify(request.data),
        })
      } catch { throw new Error('The provider could not be reached. Check the endpoint and connectivity.') }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {})
        throw new Error('The provider returned HTTP ' + response.status + '. Check the model, credentials, and quota.')
      }
      try {
        const payload = await boundedResponse(response)
        const provider = saved.config.provider
        const answer = provider === 'Anthropic'
          ? answerEnvelopes.anthropic.parse(payload).content.map(item => item.text ?? '').join('\n')
          : provider === 'Gemini'
            ? answerEnvelopes.gemini.parse(payload).candidates[0].content.parts.map(item => item.text ?? '').join('\n')
            : provider === 'Ollama'
              ? answerEnvelopes.ollama.parse(payload).message.content
              : answerEnvelopes.openAI.parse(payload).choices[0].message.content
        if (!answer.trim()) throw new Error('Empty answer')
        return answer.trim().slice(0, 32_000)
      } catch { throw new Error('The provider returned no usable text.') }
    } finally { this.#running = false }
  }

  #load() {
    const value = readJson(this.path)
    return value === undefined ? null : savedConfig.parse(value)
  }

  #status(saved: Saved): ProviderStatus {
    return { ...saved.config, hasKey: Boolean(saved.encrypted),
      usedToday: saved.day === this.#today() ? saved.count : 0 }
  }

  #today() { return new Date().toISOString().slice(0, 10) }
}
