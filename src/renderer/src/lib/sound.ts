import type { NotificationUrgency } from '@shared/types'

let sharedAudioCtx: AudioContext | null = null

function getAudioContext(): AudioContext | null {
  try {
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioContext()
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume()
    }
    return sharedAudioCtx
  } catch {
    return null
  }
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffset: number,
  duration: number,
  gainPeak: number,
  type: OscillatorType = 'sine'
): void {
  const now = ctx.currentTime + startOffset
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()

  osc.type = type
  osc.frequency.setValueAtTime(freq, now)

  gain.gain.setValueAtTime(0.0001, now)
  gain.gain.exponentialRampToValueAtTime(Math.max(gainPeak, 0.001), now + 0.015)
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration)

  osc.connect(gain)
  gain.connect(ctx.destination)
  osc.start(now)
  osc.stop(now + duration + 0.02)
}

export function playNotificationChime(urgency: NotificationUrgency, volume = 0.65): void {
  const ctx = getAudioContext()
  if (!ctx || volume <= 0) return
  const v = Math.min(Math.max(volume, 0), 1) * 0.16

  if (urgency === 'normal') {
    playTone(ctx, 783.99, 0, 0.24, v * 0.85, 'sine') // G5
    playTone(ctx, 1174.66, 0.09, 0.34, v * 0.7, 'sine') // D6
  } else if (urgency === 'high') {
    playTone(ctx, 659.25, 0, 0.22, v * 0.9, 'triangle') // E5
    playTone(ctx, 987.77, 0.08, 0.28, v * 0.9, 'sine') // B5
    playTone(ctx, 1318.51, 0.16, 0.38, v * 0.85, 'sine') // E6
  } else {
    // Urgent crystalline 3-pulse chime
    playTone(ctx, 880, 0, 0.2, v * 1.0, 'triangle') // A5
    playTone(ctx, 1108.73, 0.08, 0.22, v * 0.95, 'sine') // C#6
    playTone(ctx, 1318.51, 0.16, 0.28, v * 1.0, 'sine') // E6
    playTone(ctx, 1760, 0.25, 0.42, v * 0.85, 'sine') // A6
  }
}

export function playPetTapSound(volume = 0.5): void {
  const ctx = getAudioContext()
  if (!ctx || volume <= 0) return
  const v = Math.min(Math.max(volume, 0), 1) * 0.09
  playTone(ctx, 620, 0, 0.08, v, 'sine')
  playTone(ctx, 930, 0.04, 0.12, v * 0.7, 'sine')
}

export function playSuccessSound(volume = 0.55): void {
  const ctx = getAudioContext()
  if (!ctx || volume <= 0) return
  const v = Math.min(Math.max(volume, 0), 1) * 0.11
  playTone(ctx, 523.25, 0, 0.16, v, 'sine')
  playTone(ctx, 659.25, 0.07, 0.18, v, 'sine')
  playTone(ctx, 1046.5, 0.14, 0.26, v * 0.85, 'sine')
}
