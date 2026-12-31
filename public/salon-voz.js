// La transcripción de respaldo se procesa en el navegador. Los audios no se suben.
let transcriber
async function load(accurate) {
  self.postMessage({ status: 'Preparando el reconocimiento local…' })
  const { pipeline, env } =
    await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2/dist/transformers.min.js')
  env.allowLocalModels = false
  env.backends.onnx.wasm.numThreads = 1
  const loaded = new Map()
  let last = -1
  return pipeline(
    'automatic-speech-recognition',
    accurate ? 'onnx-community/whisper-small' : 'onnx-community/whisper-base',
    {
      dtype: 'q8',
      device: 'wasm',
      progress_callback: (e) => {
        if (e.status !== 'progress' || !e.file || !Number.isFinite(e.loaded)) return
        loaded.set(e.file, e.loaded)
        const mb = Math.floor([...loaded.values()].reduce((a, b) => a + b, 0) / 1048576)
        if (mb > last) {
          last = mb
          self.postMessage({ status: 'Descargando el modelo de voz… ' + mb + ' MB' })
        }
      },
    },
  )
}
self.onmessage = async ({ data }) => {
  try {
    const accurate = new URL(self.location.href).searchParams.get('modelo') === 'preciso'
    if (!transcriber) {
      try {
        transcriber = await load(accurate)
      } catch (error) {
        if (!accurate) throw error
        self.postMessage({ status: 'Preparando el modelo liviano de respaldo…' })
        transcriber = await load(false)
      }
    }
  } catch {
    self.postMessage({ error: 'load' })
    return
  }
  try {
    self.postMessage({ status: 'Transcribiendo el audio en este dispositivo…' })
    const result = await transcriber(data, {
      language: 'spanish',
      task: 'transcribe',
      num_beams: 4,
      max_new_tokens: 140,
    })
    const text = result.text
      ?.trim()
      .replace(/\[(?:música|ruido|silencio|inaudible)\]/gi, '')
      .trim()
    if (/^(gracias por ver el v[ií]deo|suscr[ií]bete|subt[ií]tulos (de|por)).*$/i.test(text || '')) {
      self.postMessage({ error: 'empty' })
      return
    }
    self.postMessage(text && /[\p{L}\d]/u.test(text) ? { text } : { error: 'empty' })
  } catch {
    self.postMessage({ error: 'decode' })
  }
}
