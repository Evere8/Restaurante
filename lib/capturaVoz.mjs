import { chooseSpeech } from './asistente.mjs'
// Cada intento es dueño de su micrófono, reloj y transcripción.
// La transcripción rápida y la copia de respaldo compiten por un solo resultado.
export function mensajeMicrofono(e) {
  if (['NotAllowedError', 'SecurityError', 'not-allowed', 'service-not-allowed'].includes(e))
    return 'El micrófono está bloqueado. Permití el acceso desde el ícono junto a la dirección del sitio y volvé a intentar.'
  if (['NotFoundError', 'DevicesNotFoundError', 'audio-capture'].includes(e))
    return 'No se detectó un micrófono. Conectá uno o revisá la entrada de audio del dispositivo.'
  if (['NotReadableError', 'AbortError', 'TrackStartError'].includes(e))
    return 'No se pudo abrir el micrófono. Cerrá otras aplicaciones que lo estén usando y volvé a intentar.'
  return 'No se pudo iniciar la grabación. Probá adjuntar una nota de voz o escribir la consulta.'
}

export function prepararMuestras(channels) {
  const samples = new Float32Array(channels[0].length)
  if (samples.length < 4800 || samples.length > 16000 * 30.1)
    throw new Error('Usá una nota de voz de hasta 30 segundos, con una pregunta completa.')
  // Usar el canal con mayor energía evita perder una voz grabada solo a la derecha.
  let best = 0
  for (const channel of channels) {
    let energy = 0
    for (const v of channel) energy += v * v
    if (energy > best) {
      best = energy
      samples.set(channel)
    }
  }
  let peak = 0
  for (const v of samples) peak = Math.max(peak, Math.abs(v))
  if (peak < 0.003 || best / samples.length < 1e-8)
    throw new Error('La grabación quedó en silencio. Verificá la entrada de audio y acercate al micrófono.')
  // Filtro de graves a ~70 Hz para ventilación, golpes de mesa y zumbidos.
  // El percentil evita que un pico aislado deje demasiado bajo todo el mensaje.
  const blocks = []
  let prev = 0,
    out = 0,
    sum = 0
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i]
    out = v - prev + 0.973 * out
    prev = v
    samples[i] = out
    sum += out * out
    if ((i + 1) % 320 === 0) {
      blocks.push(Math.sqrt(sum / 320))
      sum = 0
    }
  }
  const levels = blocks.slice().sort((a, b) => a - b)
  const rms = levels[Math.floor(0.94 * levels.length)]
  const gain = Math.min(24, 0.13 / Math.max(rms, 0.001))
  const threshold = Math.min(0.008, Math.max(0.0004, rms * 0.04))
  const first = blocks.findIndex((x) => x > threshold)
  let last = blocks.length - 1
  while (last > first && blocks[last] < threshold) last--
  const speech = samples.subarray(
    Math.max(0, (first - 15) * 320),
    Math.min(samples.length, (last + 21) * 320),
  )
  for (let i = 0; i < speech.length; i++) {
    const v = speech[i] * gain
    speech[i] = Math.abs(v) < 0.8 ? v : Math.sign(v) * (0.8 + 0.2 * Math.tanh((Math.abs(v) - 0.8) * 5))
  }
  return speech
}

export function iniciarCaptura({ local = false, cloud = false, onReady, onLevel, onText, onAudio, onError }) {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition
  let ended = false,
    sending = false,
    stream,
    recorder,
    recognition,
    context,
    meter,
    clock,
    safety,
    grace,
    watchdog
  const parts = []
  let began,
    fallback = local || cloud || !Recognition,
    previousText = '',
    completed = '',
    uncertain = false,
    nativeEnd = 0,
    speechHits = 0,
    lastVoice = 0,
    noise = 0.004
  function closeRecognition() {
    const r = recognition
    recognition = null
    if (r) {
      r.onresult = r.onerror = r.onend = null
      try {
        r.abort()
      } catch {}
    }
  }
  function closeStream() {
    stream?.getTracks().forEach((t) => {
      t.onended = null
      t.stop()
    })
    stream = null
    if (context) {
      context.close().catch(() => {})
      context = null
    }
  }
  function release() {
    ended = true
    clearInterval(clock)
    clearTimeout(safety)
    clearTimeout(grace)
    clearTimeout(watchdog)
    closeRecognition()
    if (recorder) {
      recorder.onstop = recorder.ondataavailable = recorder.onerror = null
      if (recorder.state === 'recording')
        try {
          recorder.stop()
        } catch {}
    }
    closeStream()
  }
  function fail(message) {
    if (!ended) {
      release()
      onError(message)
    }
  }
  function result(text) {
    if (ended) return
    release()
    onText(text, true)
  }
  function finishBackup() {
    if (ended) return
    if (
      !cloud &&
      completed &&
      completed === previousText &&
      !uncertain &&
      (!meter || lastVoice <= nativeEnd + 320)
    ) {
      result(completed)
      return
    }
    closeRecognition()
    if (recorder?.state === 'recording') {
      try {
        recorder.stop()
        closeStream()
        watchdog = setTimeout(() => fail('El dispositivo no terminó de grabar. Volvé a intentarlo.'), 4500)
        return
      } catch {}
    }
    if (previousText) result(previousText)
    else fail('No escuché la pregunta. Probá grabar otra vez o adjuntar la nota.')
  }
  function send() {
    if (ended || sending || !began) return
    sending = true
    clearInterval(clock)
    clearTimeout(safety)
    onReady('sending')
    if (recognition) {
      grace = setTimeout(finishBackup, 850)
      try {
        recognition.stop()
        return
      } catch {
        clearTimeout(grace)
      }
    }
    finishBackup()
  }
  function connectedText() {
    return completed && !uncertain && !cloud
  }
  function useRecording(why) {
    if (ended || !recognition) return
    closeRecognition()
    clearTimeout(grace)
    if (!recorder) {
      if (previousText) result(previousText)
      else fail(why ? mensajeMicrofono(why) : 'No se escuchó la pregunta. Probá acercarte al micrófono.')
      return
    }
    fallback = true
    if (sending) finishBackup()
    else if (connectedText()) onReady('fast')
    else onReady('local')
  }
  function listenNative() {
    if (fallback) return
    try {
      const r = new Recognition()
      recognition = r
      r.lang = 'es-PY'
      r.maxAlternatives = 3
      r.interimResults = true
      r.continuous = true
      r.onresult = (event) => {
        if (ended || recognition !== r) return
        const rows = Array.from(event.results)
        const { text, low } = chooseSpeech(rows)
        if (!text) return
        previousText = text
        uncertain = low
        if (rows.at(-1)?.isFinal) {
          completed = text
          nativeEnd = Date.now()
          // No cortar al primer resultado parcial de una frase larga.
          if (sending || (!meter && !cloud)) {
            if (!cloud && (!low || !recorder)) result(text)
            else finishBackup()
            return
          }
        }
        onText(text, false)
      }
      r.onerror = (e) => useRecording(e.error)
      r.onend = () => useRecording()
      if (stream) r.start(stream.getAudioTracks()[0])
      else r.start()
    } catch {
      if (recognition) useRecording()
      else if (recorder) {
        fallback = true
        onReady('local')
      } else fail(mensajeMicrofono())
    }
  }
  async function open() {
    const canRecord = !!navigator.mediaDevices?.getUserMedia && !!window.MediaRecorder
    if (!window.isSecureContext) return fail('Para grabar, abrí la página con HTTPS.')
    if (!canRecord && fallback)
      return fail('Este navegador no permite grabar. Adjuntá un audio o escribí la consulta.')
    if (canRecord) {
      try {
        const C = window.AudioContext || window.webkitAudioContext
        if (C) {
          context = new C()
          context.resume().catch(() => {})
        }
      } catch {}
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        })
        if (ended) {
          s.getTracks().forEach((t) => t.stop())
          return
        }
        stream = s
      } catch (e) {
        return fail(mensajeMicrofono(e.name))
      }
      try {
        const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) =>
          MediaRecorder.isTypeSupported?.(t),
        )
        recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
        recorder.ondataavailable = (e) => {
          if (!ended && e.data.size) parts.push(e.data)
        }
        recorder.onerror = () =>
          fail('La grabación se interrumpió. Verificá el micrófono y volvé a intentarlo.')
        recorder.onstop = () => {
          if (ended) return
          const audio = new Blob(parts, { type: parts[0]?.type || recorder.mimeType })
          if (!audio.size) return fail('La grabación quedó vacía. Intentá otra vez.')
          release()
          onAudio(audio, completed === previousText ? completed : '', uncertain)
        }
        recorder.start()
      } catch {
        recorder = null
        closeStream()
        if (fallback) return fail(mensajeMicrofono())
      }
      if (stream) {
        stream.getAudioTracks()[0].onended = () => send()
        try {
          meter = context.createAnalyser()
          meter.fftSize = 2048
          context.createMediaStreamSource(stream).connect(meter)
        } catch {
          meter = null
        }
      }
    }
    if (ended) return
    began = Date.now()
    const buffer = new Float32Array(2048)
    clock = setInterval(() => {
      const now = Date.now()
      let level = 0
      if (meter) {
        meter.getFloatTimeDomainData(buffer)
        for (const v of buffer) level += v * v
        level = Math.sqrt(level / buffer.length)
        if (level < noise * 2 || now - began < 300) noise = 0.86 * noise + 0.14 * Math.min(0.025, level)
        if (level > Math.max(0.005, Math.min(0.025, noise * 2.3))) {
          lastVoice = now
          speechHits++
        }
      }
      onLevel(Math.min(1, level * 8), Math.floor((now - began) / 1000))
      if ((speechHits >= 3 || nativeEnd) && now - Math.max(lastVoice, nativeEnd || 0) >= 2900) send()
    }, 100)
    safety = setTimeout(send, 28500)
    onReady(fallback ? 'local' : 'fast')
    listenNative()
  }
  open().catch(() => fail(mensajeMicrofono()))
  return { send, cancel: release }
}
