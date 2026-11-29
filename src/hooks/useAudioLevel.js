import { useState, useEffect, useRef } from 'react'

/**
 * Real microphone levels for the waveform.
 *
 * The bars move because the owner is actually speaking, not because a CSS
 * animation is looping. That difference matters: when the mic has not picked
 * up a voice, flat bars tell the owner to speak up or move closer, where a
 * decorative animation would cheerfully pretend everything is fine.
 *
 * Opens its own getUserMedia stream alongside SpeechRecognition. If the
 * browser refuses a second stream, `supported` goes false and the UI falls
 * back to the idle animation rather than breaking.
 *
 * @param {boolean} active  listen only while the mic is live
 * @param {number} bands    how many bars to produce
 */
export function useAudioLevel (active, bands = 24) {
  const [levels, setLevels] = useState(() => new Array(bands).fill(0))
  const [peak, setPeak] = useState(0)
  const [supported, setSupported] = useState(true)

  const streamRef = useRef(null)
  const ctxRef = useRef(null)
  const rafRef = useRef(0)

  useEffect(() => {
    let cancelled = false

    const stop = () => {
      cancelAnimationFrame(rafRef.current)
      try { streamRef.current?.getTracks().forEach((t) => t.stop()) } catch (_) {}
      try { ctxRef.current?.close() } catch (_) {}
      streamRef.current = null
      ctxRef.current = null
      setLevels(new Array(bands).fill(0))
      setPeak(0)
    }

    if (!active) { stop(); return }

    const AudioCtx = typeof window !== 'undefined' &&
      (window.AudioContext || window.webkitAudioContext)

    if (!AudioCtx || !navigator?.mediaDevices?.getUserMedia) {
      setSupported(false)
      return
    }

    navigator.mediaDevices.getUserMedia({ audio: true })
      .then((stream) => {
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return }
        streamRef.current = stream

        const ctx = new AudioCtx()
        ctxRef.current = ctx
        const source = ctx.createMediaStreamSource(stream)
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 128
        analyser.smoothingTimeConstant = 0.72
        source.connect(analyser)

        const bins = new Uint8Array(analyser.frequencyBinCount)
        // Speech energy sits low in the spectrum; the top bins are mostly
        // hiss, so sampling the full range would make the bars look dead.
        const usable = Math.floor(bins.length * 0.62)
        const perBand = Math.max(1, Math.floor(usable / bands))

        const tick = () => {
          analyser.getByteFrequencyData(bins)
          const next = new Array(bands)
          let max = 0
          for (let b = 0; b < bands; b++) {
            let sum = 0
            for (let i = 0; i < perBand; i++) sum += bins[b * perBand + i] || 0
            const v = Math.min(1, (sum / perBand) / 190)
            next[b] = v
            if (v > max) max = v
          }
          setLevels(next)
          setPeak(max)
          rafRef.current = requestAnimationFrame(tick)
        }
        tick()
      })
      .catch(() => { if (!cancelled) setSupported(false) })

    return () => { cancelled = true; stop() }
  }, [active, bands])

  return { levels, peak, supported }
}
