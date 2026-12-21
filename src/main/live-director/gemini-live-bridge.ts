import { readFileSync } from 'fs'
import { GEMINI_LIVE_TOOL_DECLARATIONS } from './gemini-tools'

const GEMINI_LIVE_MODEL = 'models/gemini-4-live'
const BIDI_WS_BASE =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent'

export interface GeminiLiveCallbacks {
  onReady: () => void
  onAudioPcm24k: (pcm: Uint8Array) => void
  onInputTranscript: (text: string) => void
  onOutputTranscript: (text: string) => void
  onToolCall: (call: { id: string; name: string; args: Record<string, unknown> }) => Promise<Record<string, unknown>>
  onInterrupted: () => void
  onError: (message: string) => void
  onClose: (reason: string) => void
}

export function resolveGeminiApiKey(): string {
  return (process.env.GEMINI_API_KEY || '').trim()
}

export class GeminiLiveBridge {
  private ws: WebSocket | null = null
  private ready = false
  private callbacks: GeminiLiveCallbacks

  constructor(callbacks: GeminiLiveCallbacks) {
    this.callbacks = callbacks
  }

  isConnected(): boolean {
    return this.ready && this.ws !== null && this.ws.readyState === WebSocket.OPEN
  }

  connect(memoryBrief = ''): boolean {
    this.disconnect()
    const key = resolveGeminiApiKey()
    if (!key) {
      this.callbacks.onError('GEMINI_API_KEY not found in environment')
      return false
    }

    const ws = new WebSocket(`${BIDI_WS_BASE}?key=${encodeURIComponent(key)}`)
    this.ws = ws

    ws.onopen = () => {
      if (this.ws !== ws) return
      const memorySection = memoryBrief.trim()
        ? `\n\nUSER MEMORY PYRAMID (auto-updated from their computer):\n${memoryBrief.trim()}`
        : ''
      ws.send(
        JSON.stringify({
          setup: {
            model: GEMINI_LIVE_MODEL,
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: 'Puck' }
                }
              }
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            tools: [{ functionDeclarations: GEMINI_LIVE_TOOL_DECLARATIONS }],
            systemInstruction: {
              parts: [
                {
                  text:
                    'You are MightyMouse Live Director, a fast, sharp real-time voice and screen co-creator on the user computer. ' +
                    'You receive smart keyframe screenshots with a red ring showing their cursor (not continuous video) plus a multi-resolution Memory Pyramid of what they worked on in the last 30 min, today, and yesterday. ' +
                    'You have real tools: recall_moment (zoom into earlier screenshots/moments), write_in_app (draft & paste posts/text), draw_or_act_on_screen (draw shapes, click buttons, interact with UI), press_shortcut (undo/save/play), and send_to_agent (dispatch coding/video edits to a running coding agent). ' +
                    'When the user asks about earlier work ("5 min ago", "earlier today", "yesterday"), call recall_moment. When they ask to write, draw, click, or edit code, CALL the appropriate tool immediately. ' +
                    'CRITICAL: Never claim an action succeeded unless the tool returned screenChanged: true and you see the change in the updated screenshot. Keep spoken replies brief (1-2 sentences).' +
                    memorySection
                }
              ]
            }
          }
        })
      )
    }

    ws.onmessage = async (event) => {
      if (this.ws !== ws) return
      try {
        const raw = typeof event.data === 'string' ? event.data : await (event.data as Blob).text()
        const msg = JSON.parse(raw) as {
          setupComplete?: unknown
          toolCall?: {
            functionCalls?: Array<{ id?: string; name?: string; args?: Record<string, unknown> }>
          }
          serverContent?: {
            interrupted?: boolean
            inputTranscription?: { text?: string }
            outputTranscription?: { text?: string }
            modelTurn?: {
              parts?: Array<{
                text?: string
                inlineData?: { mimeType?: string; data?: string }
              }>
            }
          }
        }

        if (msg.setupComplete !== undefined) {
          this.ready = true
          this.callbacks.onReady()
          return
        }

        if (msg.toolCall?.functionCalls && msg.toolCall.functionCalls.length > 0) {
          const calls = msg.toolCall.functionCalls
          void Promise.all(
            calls.map(async (fc) => {
              const id = fc.id ?? ''
              const name = fc.name ?? ''
              try {
                const response = await this.callbacks.onToolCall({
                  id,
                  name,
                  args: fc.args ?? {}
                })
                return { id, name, response }
              } catch (err) {
                return {
                  id,
                  name,
                  response: { ok: false, error: err instanceof Error ? err.message : String(err) }
                }
              }
            })
          ).then((functionResponses) => {
            if (this.isConnected() && this.ws === ws) {
              ws.send(JSON.stringify({ toolResponse: { functionResponses } }))
            }
          })
          return
        }

        const sc = msg.serverContent
        if (!sc) return
        if (sc.interrupted) {
          this.callbacks.onInterrupted()
        }
        if (sc.inputTranscription?.text) {
          this.callbacks.onInputTranscript(sc.inputTranscription.text)
        }
        if (sc.outputTranscription?.text) {
          this.callbacks.onOutputTranscript(sc.outputTranscription.text)
        }
        for (const part of sc.modelTurn?.parts ?? []) {
          if (part.inlineData?.data && part.inlineData.mimeType?.startsWith('audio/pcm')) {
            const bytes = Buffer.from(part.inlineData.data, 'base64')
            this.callbacks.onAudioPcm24k(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength))
          }
        }
      } catch (err) {
        this.callbacks.onError(err instanceof Error ? err.message : String(err))
      }
    }

    ws.onerror = () => {
      if (this.ws !== ws) return
      this.callbacks.onError('Gemini Live WebSocket error')
    }

    ws.onclose = (ev) => {
      if (this.ws !== ws) return
      this.ready = false
      this.ws = null
      this.callbacks.onClose(ev.reason || `code ${ev.code}`)
    }

    return true
  }

  disconnect(): void {
    this.ready = false
    if (this.ws) {
      const old = this.ws
      this.ws = null
      try {
        old.close()
      } catch {
        /* ignore */
      }
    }
  }

  sendAudioPcm16k(pcm: Uint8Array): void {
    if (!this.isConnected() || !this.ws || pcm.byteLength === 0) return
    const b64 = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString('base64')
    this.ws.send(
      JSON.stringify({
        realtimeInput: {
          audio: { mimeType: 'audio/pcm;rate=16000', data: b64 }
        }
      })
    )
  }

  sendScreenFrameFile(jpegPath: string): void {
    if (!this.isConnected() || !this.ws) return
    try {
      const b64 = readFileSync(jpegPath).toString('base64')
      this.ws.send(
        JSON.stringify({
          realtimeInput: {
            video: { mimeType: 'image/jpeg', data: b64 }
          }
        })
      )
    } catch {
      /* frame evicted */
    }
  }

  sendTextTurn(text: string): void {
    if (!this.isConnected() || !this.ws || !text.trim()) return
    this.ws.send(
      JSON.stringify({
        clientContent: {
          turns: [{ role: 'user', parts: [{ text }] }],
          turnComplete: true
        }
      })
    )
  }
}
