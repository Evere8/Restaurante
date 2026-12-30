// Se usa solo para notas de voz adjuntas. El audio nunca sale de este worker.
let transcriber
self.onmessage = async ({ data }) => {
  try {
    const { pipeline, env } =
      await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2/dist/transformers.min.js')
    env.allowLocalModels = false
    env.backends.onnx.wasm.numThreads = 1
    transcriber ??= await pipeline('automatic-speech-recognition', 'onnx-community/whisper-base', {
      dtype: 'q8',
      device: 'wasm',
    })
    const result = await transcriber(data, {
      language: 'spanish',
      task: 'transcribe',
      num_beams: 3,
      max_new_tokens: 95,
    })
    self.postMessage({ text: result.text.trim() })
  } catch {
    self.postMessage({ error: true })
  }
}
