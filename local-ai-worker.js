const MODEL_ID = 'Llama-3.2-1B-Instruct-q4f16_1-MLC';
const PREVIOUS_MODEL_ID = 'Hermes-3-Llama-3.2-3B-q4f16_1-MLC';
const WEBLLM_URL = 'https://esm.run/@mlc-ai/web-llm@0.2.89';
let engine = null;

async function loadEngine(requestId) {
  if (engine) return;
  if (!navigator.gpu) {
    throw new Error('WebGPU no está disponible en este navegador.');
  }
  const { CreateMLCEngine, deleteModelAllInfoInCache } = await import(WEBLLM_URL);
  self.postMessage({
    id: requestId,
    type: 'progress',
    text: 'Liberando espacio del intento anterior…'
  });
  await deleteModelAllInfoInCache(PREVIOUS_MODEL_ID);
  engine = await CreateMLCEngine(MODEL_ID, {
    initProgressCallback(progress) {
      self.postMessage({
        id: requestId,
        type: 'progress',
        text: progress && progress.text ? progress.text : 'Descargando el modelo local…'
      });
    }
  });
}

self.onmessage = async event => {
  const { id, type, value } = event.data || {};
  try {
    await loadEngine(id);
    if (type === 'load') {
      self.postMessage({ id, type: 'result', value: true });
      return;
    }
    if (type !== 'complete') throw new Error('Solicitud de IA local desconocida.');

    const payload = {
      messages: value.messages,
      temperature: 0.2,
      max_tokens: 1024
    };
    if (Array.isArray(value.tools) && value.tools.length) {
      payload.tools = value.tools;
      payload.tool_choice = 'auto';
    }
    const response = await engine.chat.completions.create(payload);
    const message = response && response.choices && response.choices[0] &&
      response.choices[0].message;
    if (!message) throw new Error('El modelo local devolvió una respuesta vacía.');
    self.postMessage({ id, type: 'result', value: message });
  } catch (error) {
    self.postMessage({
      id,
      type: 'error',
      error: error && error.message ? String(error.message) : 'Error del modelo local.'
    });
  }
};
