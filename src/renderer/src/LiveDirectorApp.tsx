import type { JSX } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Brain,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Mic,
  MicOff,
  Monitor,
  MousePointerClick,
  Plus,
  Send,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import type { LiveDirectorEvent, LiveDirectorSnapshot } from '../../shared/live-director'
import { useAudioPlayback } from './hooks/useAudioPlayback'
import { useMicLevel } from './hooks/useMicLevel'
import {
  encodeVoiceSegmentToWav,
  useVoiceActivity,
  type VoiceActivitySegment
} from './hooks/useVoiceActivity'

const STATE_COLOR: Record<LiveDirectorSnapshot['state'], string> = {
  idle: '#22c55e',
  listening: '#22c55e',
  collecting: '#f59e0b',
  working: '#38bdf8',
  speaking: '#a855f7'
}

const STATE_LABEL: Record<LiveDirectorSnapshot['state'], string> = {
  idle: 'Listening',
  listening: 'Hearing you…',
  collecting: 'Thinking…',
  working: 'Working…',
  speaking: 'Speaking'
}

const QUICK_PROMPTS = [
  'What was I working on 5 min ago?',
  'Write 3 punchy X posts here',
  'Draw a quick sketch here'
]

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function formatDelta(ms: number): string {
  if (ms < 1000) return `+${ms}ms`
  return `+${(ms / 1000).toFixed(1)}s`
}

export default function LiveDirectorApp(): JSX.Element {
  const [snap, setSnap] = useState<LiveDirectorSnapshot | null>(null)
  const [micEnabled, setMicEnabled] = useState(false)
  const [draft, setDraft] = useState('')
  const [showBrain, setShowBrain] = useState(false)
  const [hoverScreen, setHoverScreen] = useState<{ label: string; url: string } | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({})
  const feedEndRef = useRef<HTMLDivElement | null>(null)
  const prevSpeakingRef = useRef(false)
  const pcmOutCtxRef = useRef<AudioContext | null>(null)
  const pcmNextTimeRef = useRef(0)
  const pcmActiveSourcesRef = useRef<AudioBufferSourceNode[]>([])

  const stopPcmPlayback = useCallback(() => {
    for (const src of pcmActiveSourcesRef.current) {
      try {
        src.stop()
      } catch {
        /* ignore */
      }
    }
    pcmActiveSourcesRef.current = []
    if (pcmOutCtxRef.current) {
      pcmNextTimeRef.current = pcmOutCtxRef.current.currentTime
    }
  }, [])

  const enqueuePcm24k = useCallback((bytes: Uint8Array) => {
    if (bytes.byteLength < 2) return
    if (!pcmOutCtxRef.current) {
      pcmOutCtxRef.current = new AudioContext({ sampleRate: 24000 })
      pcmNextTimeRef.current = pcmOutCtxRef.current.currentTime
    }
    const ctx = pcmOutCtxRef.current
    if (ctx.state === 'suspended') void ctx.resume()
    const samples = Math.floor(bytes.byteLength / 2)
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const f32 = new Float32Array(samples)
    for (let i = 0; i < samples; i++) {
      f32[i] = view.getInt16(i * 2, true) / 32768
    }
    const audioBuf = ctx.createBuffer(1, samples, 24000)
    audioBuf.copyToChannel(f32, 0)
    const src = ctx.createBufferSource()
    src.buffer = audioBuf
    src.connect(ctx.destination)
    const startAt = Math.max(ctx.currentTime, pcmNextTimeRef.current)
    src.start(startAt)
    pcmNextTimeRef.current = startAt + audioBuf.duration
    pcmActiveSourcesRef.current.push(src)
    src.onended = () => {
      pcmActiveSourcesRef.current = pcmActiveSourcesRef.current.filter((s) => s !== src)
      if (pcmActiveSourcesRef.current.length === 0) {
        window.api.liveDirector.speakingDone()
      }
    }
  }, [])

  const playback = useAudioPlayback(() => {
    window.api.liveDirector.speakingDone()
  })

  const handleSegment = useCallback((seg: VoiceActivitySegment) => {
    const wav = encodeVoiceSegmentToWav(seg.audio)
    window.api.liveDirector.submitAudio(new Uint8Array(wav))
  }, [])

  const isGeminiMode = snap?.mode === 'gemini'
  const vad = useVoiceActivity(micEnabled && Boolean(snap?.active) && !isGeminiMode, handleSegment)
  const micLevel = useMicLevel(micEnabled && Boolean(snap?.active))

  useEffect(() => {
    if (!micEnabled || !snap?.active || !isGeminiMode) return
    let stopped = false
    let stream: MediaStream | null = null
    let ctx: AudioContext | null = null
    let proc: ScriptProcessorNode | null = null

    void navigator.mediaDevices
      .getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: 16000,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      })
      .then((s) => {
        if (stopped) {
          s.getTracks().forEach((t) => t.stop())
          return
        }
        stream = s
        ctx = new AudioContext({ sampleRate: 16000 })
        const source = ctx.createMediaStreamSource(s)
        proc = ctx.createScriptProcessor(2048, 1, 1)
        proc.onaudioprocess = (ev) => {
          if (stopped) return
          const input = ev.inputBuffer.getChannelData(0)
          const pcm = new Int16Array(input.length)
          for (let i = 0; i < input.length; i++) {
            const clamped = Math.max(-1, Math.min(1, input[i]))
            pcm[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff
          }
          window.api.liveDirector.sendPcm(new Uint8Array(pcm.buffer))
        }
        source.connect(proc)
        proc.connect(ctx.destination)
      })
      .catch(() => {
        /* mic unavailable */
      })

    return () => {
      stopped = true
      proc?.disconnect()
      void ctx?.close()
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [micEnabled, snap?.active, isGeminiMode])

  useEffect(() => {
    let mounted = true
    void window.api.liveDirector.getSnapshot().then((initial) => {
      if (mounted) {
        setSnap(initial)
        if (initial.active) setMicEnabled(true)
      }
    })
    const offSnap = window.api.liveDirector.onSnapshot((next) => {
      setSnap(next)
      if (next.active) setMicEnabled(true)
      else setMicEnabled(false)
    })
    const offAudio = window.api.liveDirector.onAudio((reply) => {
      if (reply.audio.byteLength > 0) playback.play(reply.audio, reply.mimeType)
    })
    const offPcm = window.api.liveDirector.onPcmOut((chunk) => {
      enqueuePcm24k(chunk.pcm24k)
    })
    const offInt = window.api.liveDirector.onInterruptAudio(() => {
      stopPcmPlayback()
    })
    return () => {
      mounted = false
      offSnap()
      offAudio()
      offPcm()
      offInt()
      stopPcmPlayback()
    }
  }, [playback.play, enqueuePcm24k, stopPcmPlayback])

  useEffect(() => {
    const wasSpeaking = prevSpeakingRef.current
    prevSpeakingRef.current = vad.speaking
    if (!wasSpeaking && vad.speaking) {
      if (playback.playing) playback.stop()
      window.api.liveDirector.speechStart()
    }
  }, [vad.speaking, playback.playing, playback.stop])

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [snap?.events.length])

  useEffect(() => {
    if (!snap) return
    const latest = snap.recentFrames[snap.recentFrames.length - 1]
    const paths = new Set<string>()
    if (latest) {
      paths.add(latest.path)
      if (latest.primaryThumbPath) paths.add(latest.primaryThumbPath)
      if (latest.secondaryThumbPath) paths.add(latest.secondaryThumbPath)
    }
    for (const e of snap.events) {
      if (e.imagePath) paths.add(e.imagePath)
    }
    const list = [...paths]
    if (list.length === 0) return
    let cancelled = false
    const bust = latest?.ts ?? 0
    void Promise.all(
      list.map(async (p) => {
        const u = await window.api.mediaUrl(p)
        return [p, u ? `${u}${u.includes('?') ? '&' : '?'}t=${bust}` : ''] as const
      })
    ).then((pairs) => {
      if (cancelled) return
      setMediaUrls((prev) => {
        const next = { ...prev }
        for (const [p, u] of pairs) {
          if (u) next[p] = u
        }
        return next
      })
    })
    return () => {
      cancelled = true
    }
  }, [snap?.recentFrames.length, snap?.events.length])

  const toggleLive = useCallback(async () => {
    if (!snap) return
    if (snap.active) {
      setMicEnabled(false)
      playback.stop()
      stopPcmPlayback()
      await window.api.liveDirector.stop()
    } else {
      await window.api.liveDirector.start()
      setMicEnabled(true)
    }
  }, [snap, playback, stopPcmPlayback])

  const endLive = useCallback(async () => {
    setMicEnabled(false)
    playback.stop()
    stopPcmPlayback()
    await window.api.liveDirector.stop()
    window.close()
  }, [playback, stopPcmPlayback])

  const sendText = useCallback((raw: string) => {
    const text = raw.trim()
    if (!text) return
    setDraft('')
    window.api.liveDirector.submitText(text)
  }, [])

  const latestFrame = snap?.recentFrames[snap.recentFrames.length - 1] ?? null
  const primaryThumb = latestFrame?.primaryThumbPath
    ? mediaUrls[latestFrame.primaryThumbPath]
    : latestFrame
      ? mediaUrls[latestFrame.path]
      : undefined
  const secondaryThumb = latestFrame?.secondaryThumbPath
    ? mediaUrls[latestFrame.secondaryThumbPath]
    : undefined

  const activeState = snap?.state ?? 'idle'
  const orbColor = snap?.active
    ? snap.geminiSleeping
      ? '#64748b'
      : STATE_COLOR[activeState]
    : '#52525b'
  const orbScale = snap?.active ? 1 + Math.min(0.45, micLevel.norm * 0.55) : 1
  const queuedItems = (snap?.queue ?? []).filter((q) => q.status === 'queued')
  const visibleEvents = (snap?.events ?? []).filter(
    (e) => e.kind !== 'frame' && e.kind !== 'status'
  )

  return (
    <div style={styles.root}>
      <style>{`
        .ld-drag { -webkit-app-region: drag; }
        .ld-nodrag { -webkit-app-region: no-drag; }
        @keyframes ldPulse {
          0%, 100% { box-shadow: 0 0 0 0 rgba(56, 189, 248, 0.35); }
          50% { box-shadow: 0 0 0 7px rgba(56, 189, 248, 0); }
        }
        @keyframes ldFadeIn {
          from { opacity: 0; transform: translateY(4px); }
          to { opacity: 1; transform: translateY(0); }
        }
        .ld-card-in { animation: ldFadeIn 160ms ease-out; }
        .ld-orb-live { animation: ldPulse 2.2s ease-in-out infinite; }
      `}</style>

      <header className="ld-drag" style={styles.header}>
        <div style={styles.leftHead}>
          <div style={styles.orbWrap}>
            <span
              className={snap?.active && !snap.geminiSleeping ? 'ld-orb-live' : undefined}
              style={{
                ...styles.orb,
                backgroundColor: orbColor,
                transform: `scale(${orbScale})`,
                boxShadow: snap?.active ? `0 0 14px ${orbColor}66` : 'none'
              }}
            />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={styles.title}>Live Director</div>
            <div style={styles.sub}>
              {snap?.active
                ? snap.geminiSleeping
                  ? 'Sleeping · $0 idle'
                  : STATE_LABEL[activeState]
                : 'Paused'}
              {snap?.active && latestFrame ? ` · ${latestFrame.appName}` : ''}
              {vad.error ? ` · ${vad.error}` : ''}
            </div>
          </div>
        </div>

        <div className="ld-nodrag" style={styles.rightHead}>
          <button
            type="button"
            title="Inspect live Memory Pyramid context"
            style={{
              ...styles.iconBtn,
              color: showBrain ? '#4ade80' : '#71717a',
              borderColor: showBrain ? 'rgba(74,222,128,0.45)' : 'rgba(255,255,255,0.08)'
            }}
            onClick={() => setShowBrain((v) => !v)}
          >
            <Brain size={14} />
          </button>
          <button
            type="button"
            title={snap?.visionEnabled ? 'Screen eyes on' : 'Screen eyes paused'}
            style={{
              ...styles.iconBtn,
              color: snap?.visionEnabled ? '#38bdf8' : '#71717a'
            }}
            onClick={() => void window.api.liveDirector.setVision(!(snap?.visionEnabled ?? true))}
          >
            {snap?.visionEnabled ? <Eye size={14} /> : <EyeOff size={14} />}
          </button>
          <button
            type="button"
            title={snap?.voiceReplyEnabled ? 'Voice replies on' : 'Voice muted'}
            style={{
              ...styles.iconBtn,
              color: snap?.voiceReplyEnabled ? '#c084fc' : '#71717a'
            }}
            onClick={() =>
              void window.api.liveDirector.setVoiceReply(!(snap?.voiceReplyEnabled ?? true))
            }
          >
            {snap?.voiceReplyEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
          </button>
          <button
            type="button"
            title={snap?.screenControl ? 'Drive screen ON' : 'Watch only'}
            style={{
              ...styles.iconBtn,
              color: snap?.screenControl ? '#fbbf24' : '#71717a'
            }}
            onClick={() =>
              void window.api.liveDirector.setScreenControl(!(snap?.screenControl ?? false))
            }
          >
            <MousePointerClick size={14} />
          </button>

          {snap?.workerBusy && (
            <button
              type="button"
              style={styles.stopBtn}
              onClick={() => {
                playback.stop()
                stopPcmPlayback()
                void window.api.liveDirector.stopWorker()
              }}
            >
              <Square size={10} />
            </button>
          )}

          <button
            type="button"
            style={snap?.active ? styles.liveOnBtn : styles.liveOffBtn}
            onClick={() => void toggleLive()}
          >
            {snap?.active ? <MicOff size={12} /> : <Mic size={12} />}
            <span>{snap?.active ? 'Pause' : 'Live'}</span>
          </button>

          <button
            type="button"
            title="End & close"
            style={styles.iconBtn}
            onClick={() => void endLive()}
          >
            <X size={14} />
          </button>
        </div>
      </header>

      <section style={styles.modeBar}>
        <div style={styles.modeTabs}>
          <button
            type="button"
            style={snap?.mode !== 'gemini' ? styles.modeActive : styles.modeIdle}
            onClick={() => {
              stopPcmPlayback()
              void window.api.liveDirector.setMode('diy')
            }}
          >
            DIY ($0)
          </button>
          <button
            type="button"
            disabled={!snap?.geminiAvailable}
            title={snap?.geminiAvailable ? 'Gemini 4 Live full-duplex voice + fast tools' : 'Set GEMINI_API_KEY'}
            style={snap?.mode === 'gemini' ? styles.modeGeminiActive : styles.modeIdle}
            onClick={() => {
              playback.stop()
              void window.api.liveDirector.setMode('gemini')
            }}
          >
            Gemini Live{' '}
            {snap?.mode === 'gemini'
              ? snap.geminiSleeping
                ? '💤'
                : snap.geminiConnected
                  ? '●'
                  : ''
              : ''}
          </button>
        </div>

        {snap?.visionEnabled && (
          <div style={styles.screensRow}>
            {primaryThumb ? (
              <div
                style={{ ...styles.screenPill, borderColor: 'rgba(56,189,248,0.55)' }}
                onMouseEnter={() =>
                  setHoverScreen({
                    label: `Active Screen · ${latestFrame?.appName ?? 'Desktop'}`,
                    url: primaryThumb
                  })
                }
                onMouseLeave={() => setHoverScreen(null)}
                onClick={() => setPreviewUrl(primaryThumb)}
              >
                <img src={primaryThumb} alt="Screen 1" style={styles.screenPillImg} />
                <span style={styles.screenNum}>1</span>
              </div>
            ) : (
              <div style={styles.screenWait}>
                <Monitor size={11} />
                <span>Watching</span>
              </div>
            )}

            {secondaryThumb && (
              <div
                style={styles.screenPill}
                onMouseEnter={() =>
                  setHoverScreen({ label: 'Second Screen (synced every 15s)', url: secondaryThumb })
                }
                onMouseLeave={() => setHoverScreen(null)}
                onClick={() => setPreviewUrl(secondaryThumb)}
              >
                <img src={secondaryThumb} alt="Screen 2" style={styles.screenPillImg} />
                <span style={styles.screenNum}>2</span>
              </div>
            )}
          </div>
        )}
      </section>

      {hoverScreen && (
        <div style={styles.hoverCard} className="ld-card-in">
          <div style={styles.hoverLabel}>{hoverScreen.label}</div>
          <img src={hoverScreen.url} alt={hoverScreen.label} style={styles.hoverImg} />
        </div>
      )}

      {snap?.mode !== 'gemini' && (
        <section style={styles.targetBar}>
          <select
            aria-label="Bound thread"
            style={styles.select}
            value={snap?.target?.id ?? ''}
            onChange={(e) => void window.api.liveDirector.selectTarget(e.target.value)}
          >
            {(snap?.availableTargets ?? []).length === 0 && (
              <option value="">Live Director Thread</option>
            )}
            {(snap?.availableTargets ?? []).map((t) => (
              <option key={t.id} value={t.id}>
                {t.kind === 'agent' ? '⚡ ' : '💬 '}
                {t.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            title="Start a new thread"
            style={styles.newBtn}
            onClick={() => void window.api.liveDirector.newMightyThread()}
          >
            <Plus size={13} />
            <span>New</span>
          </button>
        </section>
      )}

      {showBrain && snap?.memory && (
        <section style={styles.brainPanel} className="ld-card-in">
          <div style={styles.brainHead}>
            <span>Memory Pyramid · ~{snap.memory.estimatedTokens} tok</span>
            <span>{snap.memory.totalTodayMoments} moments today</span>
          </div>
          <div style={styles.brainTiers}>
            <div style={styles.brainTier}>
              <div style={styles.brainTierLbl}>L3 · Yesterday ({snap.memory.l3Yesterday.length})</div>
              {snap.memory.l3Yesterday.length === 0 ? (
                <div style={styles.brainMuted}>No prior day entries yet</div>
              ) : (
                snap.memory.l3Yesterday.map((l, i) => (
                  <div key={i} style={styles.brainLine}>
                    {l}
                  </div>
                ))
              )}
            </div>
            <div style={styles.brainTier}>
              <div style={styles.brainTierLbl}>
                L2 · Today ({snap.memory.l2TodayChapters.length} chapters)
              </div>
              {snap.memory.l2TodayChapters.length === 0 ? (
                <div style={styles.brainMuted}>Building chapters as you work…</div>
              ) : (
                snap.memory.l2TodayChapters.slice(-4).map((c, i) => (
                  <div key={i} style={styles.brainLine}>
                    {formatTime(c.startTs)}-{formatTime(c.endTs)} · <strong>{c.appName}</strong> ({c.count})
                  </div>
                ))
              )}
            </div>
            <div style={styles.brainTier}>
              <div style={styles.brainTierLbl}>L1 · Last 30m ({snap.memory.l1Recent.length})</div>
              {snap.memory.l1Recent.length === 0 ? (
                <div style={styles.brainMuted}>0 idle frames · snaps on change/speech</div>
              ) : (
                snap.memory.l1Recent.slice(-4).map((m) => (
                  <div key={m.id} style={styles.brainLine}>
                    {formatTime(m.ts)} · {m.appName}
                    {m.note ? ` - ${m.note}` : ` (Δ${m.deltaPct}%)`}
                  </div>
                ))
              )}
            </div>
          </div>
        </section>
      )}

      <main style={styles.feed}>
        {visibleEvents.length === 0 ? (
          <div style={styles.empty}>
            <div style={styles.emptyIcon}>
              <Sparkles size={18} color="#38bdf8" />
            </div>
            <div style={styles.emptyTitle}>
              {snap?.active ? 'Listening across your screens' : 'Ready to co-create'}
            </div>
            <div style={styles.emptyBody}>
              Hover the screen thumbnails above to peek what it sees. Talk naturally, interrupt
              anytime, or try one of these:
            </div>
            <div style={styles.chips}>
              {QUICK_PROMPTS.map((p) => (
                <button
                  key={p}
                  type="button"
                  style={styles.chip}
                  onClick={() => sendText(p)}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        ) : (
          visibleEvents.map((ev: LiveDirectorEvent, idx: number) => {
            const prevTs = idx > 0 ? visibleEvents[idx - 1].ts : ev.ts
            const dt = idx > 0 ? Math.max(0, ev.ts - prevTs) : 0
            const thumb = ev.imagePath ? mediaUrls[ev.imagePath] : undefined
            const isUser = ev.kind === 'heard'
            const isStep = ev.kind === 'step' || ev.kind === 'dispatch'
            const isErr = ev.kind === 'error' || ev.kind === 'interrupted'

            if (isUser) {
              return (
                <div key={ev.id} style={styles.userRow} className="ld-card-in">
                  <div style={styles.userBubble}>
                    <div>{ev.title}</div>
                    <div style={styles.userMeta}>
                      {thumb && (
                        <button
                          type="button"
                          style={styles.frameChip}
                          onClick={() => setPreviewUrl(thumb)}
                        >
                          <ImageIcon size={10} />
                          <span>view</span>
                        </button>
                      )}
                      <span>{formatTime(ev.ts)}</span>
                    </div>
                  </div>
                </div>
              )
            }

            if (isStep) {
              return (
                <div key={ev.id} style={styles.stepRow} className="ld-card-in">
                  <span style={styles.stepDot} />
                  <span style={styles.stepText}>{ev.title}</span>
                  {dt > 0 && dt < 60_000 && <span style={styles.dtChip}>{formatDelta(dt)}</span>}
                </div>
              )
            }

            return (
              <div
                key={ev.id}
                className="ld-card-in"
                style={{
                  ...styles.replyCard,
                  borderColor: isErr ? 'rgba(239,68,68,0.35)' : 'rgba(255,255,255,0.08)'
                }}
              >
                <div style={styles.replyBody}>{ev.title}</div>
                {ev.detail && <div style={styles.replyDetail}>{ev.detail}</div>}
              </div>
            )
          })
        )}
        <div ref={feedEndRef} />
      </main>

      {queuedItems.length > 0 && (
        <section style={styles.queueBar}>
          <div style={styles.queueHeading}>Queued next ({queuedItems.length})</div>
          {queuedItems.map((q) => (
            <div key={q.id} style={styles.queueItem}>
              <span style={styles.queueText}>{q.text}</span>
              <button
                type="button"
                style={styles.queueCancel}
                aria-label="Drop queued note"
                onClick={() => void window.api.liveDirector.cancelQueueItem(q.id)}
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </section>
      )}

      <footer style={styles.footer}>
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              sendText(draft)
            }
          }}
          placeholder="Talk live or type a note…"
          style={styles.input}
        />
        <button
          type="button"
          style={{ ...styles.sendBtn, opacity: draft.trim() ? 1 : 0.35 }}
          disabled={!draft.trim()}
          onClick={() => sendText(draft)}
        >
          <Send size={13} />
        </button>
        {visibleEvents.length > 0 && (
          <button
            type="button"
            title="Clear feed"
            style={styles.iconBtn}
            onClick={() => void window.api.liveDirector.clearFeed()}
          >
            <Trash2 size={13} />
          </button>
        )}
      </footer>

      {previewUrl && (
        <div style={styles.lightbox} onClick={() => setPreviewUrl(null)}>
          <img src={previewUrl} alt="Captured screen" style={styles.lightboxImg} />
        </div>
      )}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  root: {
    display: 'flex',
    flexDirection: 'column',
    height: '100vh',
    background: 'linear-gradient(180deg, #10131a 0%, #0b0d12 100%)',
    color: '#f4f4f5',
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", sans-serif',
    fontSize: 13,
    userSelect: 'none',
    overflow: 'hidden',
    position: 'relative'
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    padding: '11px 12px',
    borderBottom: '1px solid rgba(255,255,255,0.07)'
  },
  leftHead: {
    display: 'flex',
    alignItems: 'center',
    gap: 9,
    minWidth: 0
  },
  orbWrap: {
    width: 18,
    height: 18,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  orb: {
    width: 10,
    height: 10,
    borderRadius: '50%',
    transition: 'transform 90ms ease, background-color 200ms ease'
  },
  title: {
    fontWeight: 600,
    fontSize: 13.5,
    letterSpacing: '-0.01em',
    lineHeight: 1.2
  },
  sub: {
    fontSize: 11,
    color: '#94a3b8',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  rightHead: {
    display: 'flex',
    alignItems: 'center',
    gap: 4
  },
  iconBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 27,
    height: 27,
    borderRadius: 7,
    border: '1px solid rgba(255,255,255,0.08)',
    backgroundColor: 'rgba(255,255,255,0.03)',
    color: '#94a3b8',
    cursor: 'pointer'
  },
  liveOffBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    height: 27,
    padding: '0 10px',
    borderRadius: 7,
    border: 'none',
    backgroundColor: '#22c55e',
    color: '#052e16',
    fontWeight: 600,
    fontSize: 12,
    cursor: 'pointer'
  },
  liveOnBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    height: 27,
    padding: '0 10px',
    borderRadius: 7,
    border: '1px solid rgba(239,68,68,0.4)',
    backgroundColor: 'rgba(239,68,68,0.14)',
    color: '#fca5a5',
    fontWeight: 600,
    fontSize: 12,
    cursor: 'pointer'
  },
  stopBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 27,
    height: 27,
    borderRadius: 7,
    border: 'none',
    backgroundColor: '#dc2626',
    color: '#fff',
    cursor: 'pointer'
  },
  modeBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    padding: '7px 12px',
    borderBottom: '1px solid rgba(255,255,255,0.06)',
    backgroundColor: 'rgba(255,255,255,0.015)'
  },
  modeTabs: {
    display: 'inline-flex',
    backgroundColor: '#161922',
    borderRadius: 8,
    padding: 2,
    border: '1px solid rgba(255,255,255,0.08)',
    gap: 2
  },
  modeIdle: {
    border: 'none',
    backgroundColor: 'transparent',
    color: '#94a3b8',
    fontSize: 11.5,
    fontWeight: 500,
    padding: '4px 9px',
    borderRadius: 6,
    cursor: 'pointer'
  },
  modeActive: {
    border: 'none',
    backgroundColor: '#262b38',
    color: '#f8fafc',
    fontSize: 11.5,
    fontWeight: 600,
    padding: '4px 9px',
    borderRadius: 6,
    cursor: 'pointer'
  },
  modeGeminiActive: {
    border: 'none',
    backgroundColor: 'rgba(56,189,248,0.18)',
    color: '#7dd3fc',
    fontSize: 11.5,
    fontWeight: 600,
    padding: '4px 9px',
    borderRadius: 6,
    cursor: 'pointer'
  },
  screensRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 6
  },
  screenPill: {
    position: 'relative',
    width: 46,
    height: 28,
    borderRadius: 6,
    overflow: 'hidden',
    border: '1px solid rgba(255,255,255,0.16)',
    cursor: 'pointer',
    backgroundColor: '#0f1117'
  },
  screenPillImg: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    display: 'block'
  },
  screenNum: {
    position: 'absolute',
    bottom: 2,
    right: 3,
    fontSize: 9,
    fontWeight: 700,
    color: '#fff',
    backgroundColor: 'rgba(0,0,0,0.68)',
    borderRadius: 3,
    padding: '0 3px',
    lineHeight: 1.3
  },
  screenWait: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    fontSize: 10.5,
    color: '#64748b',
    padding: '3px 7px',
    borderRadius: 6,
    border: '1px solid rgba(255,255,255,0.06)'
  },
  hoverCard: {
    position: 'absolute',
    top: 94,
    right: 12,
    width: 260,
    backgroundColor: '#121620',
    border: '1px solid rgba(56,189,248,0.35)',
    borderRadius: 10,
    padding: 6,
    boxShadow: '0 14px 36px rgba(0,0,0,0.65)',
    zIndex: 30,
    pointerEvents: 'none'
  },
  hoverLabel: {
    fontSize: 10.5,
    fontWeight: 600,
    color: '#bae6fd',
    marginBottom: 4
  },
  hoverImg: {
    width: '100%',
    borderRadius: 6,
    display: 'block'
  },
  targetBar: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '7px 12px',
    borderBottom: '1px solid rgba(255,255,255,0.06)'
  },
  select: {
    flex: 1,
    minWidth: 0,
    backgroundColor: '#161922',
    color: '#f4f4f5',
    border: '1px solid rgba(255,255,255,0.1)',
    borderRadius: 7,
    padding: '5px 8px',
    fontSize: 12,
    outline: 'none'
  },
  newBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    height: 28,
    padding: '0 9px',
    borderRadius: 7,
    border: '1px solid rgba(255,255,255,0.1)',
    backgroundColor: '#161922',
    color: '#e4e4e7',
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer'
  },
  brainPanel: {
    padding: '8px 12px',
    backgroundColor: '#0d1119',
    borderBottom: '1px solid rgba(74,222,128,0.22)',
    maxHeight: 200,
    overflowY: 'auto',
    userSelect: 'text'
  },
  brainHead: {
    display: 'flex',
    justifyContent: 'space-between',
    fontSize: 10.5,
    fontWeight: 600,
    color: '#4ade80',
    marginBottom: 6
  },
  brainTiers: {
    display: 'flex',
    flexDirection: 'column',
    gap: 5
  },
  brainTier: {
    backgroundColor: '#141925',
    borderRadius: 7,
    padding: '5px 8px',
    border: '1px solid rgba(255,255,255,0.06)'
  },
  brainTierLbl: {
    fontSize: 9.5,
    fontWeight: 700,
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
    color: '#7dd3fc',
    marginBottom: 2
  },
  brainLine: {
    fontSize: 11,
    color: '#e2e8f0',
    lineHeight: 1.35,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  brainMuted: {
    fontSize: 11,
    color: '#64748b'
  },
  feed: {
    flex: 1,
    overflowY: 'auto',
    padding: '12px',
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    userSelect: 'text'
  },
  empty: {
    margin: 'auto 0',
    textAlign: 'center',
    padding: '18px 14px',
    color: '#94a3b8'
  },
  emptyIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(56,189,248,0.1)',
    border: '1px solid rgba(56,189,248,0.25)',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10
  },
  emptyTitle: {
    fontSize: 14.5,
    fontWeight: 600,
    color: '#f8fafc',
    marginBottom: 5
  },
  emptyBody: {
    fontSize: 12,
    lineHeight: 1.5,
    marginBottom: 14
  },
  chips: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    alignItems: 'center'
  },
  chip: {
    border: '1px solid rgba(255,255,255,0.1)',
    backgroundColor: 'rgba(255,255,255,0.03)',
    color: '#e2e8f0',
    borderRadius: 999,
    padding: '6px 12px',
    fontSize: 11.5,
    cursor: 'pointer'
  },
  userRow: {
    display: 'flex',
    justifyContent: 'flex-end'
  },
  userBubble: {
    maxWidth: '86%',
    backgroundColor: 'rgba(34,197,94,0.14)',
    border: '1px solid rgba(34,197,94,0.28)',
    borderRadius: '13px 13px 4px 13px',
    padding: '8px 11px',
    fontSize: 12.5,
    color: '#ecfdf5',
    lineHeight: 1.4
  },
  userMeta: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
    marginTop: 4,
    fontSize: 10,
    color: '#86efac'
  },
  frameChip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 3,
    padding: '1px 5px',
    borderRadius: 4,
    border: '1px solid rgba(134,239,172,0.35)',
    backgroundColor: 'rgba(34,197,94,0.12)',
    color: '#bbf7d0',
    fontSize: 10,
    cursor: 'pointer'
  },
  stepRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '2px 4px',
    fontSize: 11.5,
    color: '#7dd3fc'
  },
  stepDot: {
    width: 5,
    height: 5,
    borderRadius: '50%',
    backgroundColor: '#38bdf8',
    flexShrink: 0
  },
  stepText: {
    fontWeight: 500,
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap'
  },
  dtChip: {
    fontSize: 10,
    fontFamily: 'ui-monospace, SFMono-Regular, monospace',
    color: '#64748b',
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderRadius: 4,
    padding: '1px 5px',
    flexShrink: 0
  },
  replyCard: {
    maxWidth: '92%',
    backgroundColor: '#151822',
    border: '1px solid rgba(255,255,255,0.08)',
    borderRadius: '13px 13px 13px 4px',
    padding: '9px 11px'
  },
  replyBody: {
    fontSize: 12.5,
    color: '#f8fafc',
    lineHeight: 1.45,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word'
  },
  replyDetail: {
    fontSize: 11.5,
    color: '#94a3b8',
    marginTop: 3,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word'
  },
  queueBar: {
    padding: '6px 12px',
    backgroundColor: '#1a160e',
    borderTop: '1px solid rgba(245,158,11,0.28)',
    display: 'flex',
    flexDirection: 'column',
    gap: 4
  },
  queueHeading: {
    fontSize: 10,
    fontWeight: 600,
    textTransform: 'uppercase',
    color: '#f59e0b'
  },
  queueItem: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    fontSize: 12,
    color: '#fef3c7'
  },
  queueText: {
    flex: 1,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  queueCancel: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'transparent',
    border: 'none',
    color: '#fcd34d',
    cursor: 'pointer',
    padding: 2
  },
  footer: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '9px 12px',
    borderTop: '1px solid rgba(255,255,255,0.07)',
    backgroundColor: '#0e1016'
  },
  input: {
    flex: 1,
    minWidth: 0,
    backgroundColor: '#161922',
    color: '#f8fafc',
    border: '1px solid rgba(255,255,255,0.1)',
    borderRadius: 9,
    padding: '7px 11px',
    fontSize: 12.5,
    outline: 'none'
  },
  sendBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 30,
    height: 30,
    borderRadius: 8,
    border: 'none',
    backgroundColor: '#22c55e',
    color: '#052e16',
    cursor: 'pointer'
  },
  lightbox: {
    position: 'fixed',
    inset: 0,
    backgroundColor: 'rgba(0,0,0,0.86)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 14,
    zIndex: 50,
    cursor: 'zoom-out'
  },
  lightboxImg: {
    maxWidth: '100%',
    maxHeight: '100%',
    borderRadius: 8,
    border: '1px solid rgba(255,255,255,0.2)'
  }
}
