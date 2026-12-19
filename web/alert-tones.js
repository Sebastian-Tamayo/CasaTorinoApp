/**
 * Casa Torino — 2 tonos de aviso (único sitio para cambiar sonidos).
 *
 * · comanda        → pedidos cocina / plato listo (KDS + TPV camareras)
 * · reservaEncargo → reserva web + encargo
 */
;(function (global) {
  const PRESETS = {
    comanda: {
      label: 'Comanda / listo cocina',
      wave: 'square',
      pattern: [
        { f: 1480, dur: 0.16, gap: 0.07, vol: 0.28 },
        { f: 990, dur: 0.14, gap: 0.07, vol: 0.26 },
        { f: 1480, dur: 0.16, gap: 0.18, vol: 0.3 },
        { f: 1760, dur: 0.24, gap: 0, vol: 0.32 },
      ],
      wavFreqs: [990, 1480],
      vibe: [120, 60, 120, 60, 180, 80, 220],
    },
    reservaEncargo: {
      label: 'Reserva + encargo',
      wave: 'sine',
      pattern: [
        { f: 523, dur: 0.2, gap: 0.1, vol: 0.4 },
        { f: 659, dur: 0.22, gap: 0.08, vol: 0.42 },
        { f: 784, dur: 0.28, gap: 0, vol: 0.44 },
      ],
      wavFreqs: [523, 784],
      vibe: [100, 80, 140],
    },
  }

  function playPattern(ctx, preset, t0) {
    let t = t0
    for (const step of preset.pattern) {
      const o = ctx.createOscillator()
      const g = ctx.createGain()
      o.type = preset.wave || 'sine'
      o.frequency.setValueAtTime(step.f, t)
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(step.vol, t + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, t + step.dur)
      o.connect(g)
      g.connect(ctx.destination)
      o.start(t)
      o.stop(t + step.dur + 0.02)
      t += step.dur + (step.gap || 0)
    }
  }

  async function play(kind, options = {}) {
    const preset = PRESETS[kind] || PRESETS.comanda
    const Ctx = global.AudioContext || global.webkitAudioContext
    if (!Ctx) return false

    let ctx = options.ctx
    if (!ctx) {
      play._ctx = play._ctx || new Ctx()
      ctx = play._ctx
    }
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume()
      } catch {
        return false
      }
    }
    if (ctx.state !== 'running') return false

    playPattern(ctx, preset, ctx.currentTime + 0.02)
    try {
      global.navigator?.vibrate?.(preset.vibe)
    } catch {}
    return true
  }

  global.CasaTorinoAlertTones = {
    PRESETS,
    play,
    K: {
      COMANDA: 'comanda',
      RESERVA_ENCARGO: 'reservaEncargo',
    },
  }
})(typeof window !== 'undefined' ? window : globalThis)