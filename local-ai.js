(function (global) {
  const MODEL_ID = 'Hermes-3-Llama-3.2-3B-q4f16_1-MLC';
  let worker = null;
  let requestId = 0;
  let loaded = false;
  let loadPromise = null;
  const pending = new Map();

  function ensureWorker() {
    if (!navigator.gpu) {
      throw new Error('Este navegador no ofrece WebGPU; Navi no puede ejecutar IA local aquí.');
    }
    if (worker) return;

    worker = new Worker('./local-ai-worker.js', { type: 'module' });
    worker.onmessage = event => {
      const message = event.data || {};
      const request = pending.get(message.id);
      if (!request) return;
      if (message.type === 'progress') {
        request.onProgress?.(message.text || 'Preparando el modelo local…');
      } else if (message.type === 'result') {
        pending.delete(message.id);
        request.resolve(message.value);
      } else if (message.type === 'error') {
        pending.delete(message.id);
        request.reject(new Error(message.error || 'No se pudo ejecutar el modelo local.'));
      }
    };
    worker.onerror = event => {
      const error = new Error(event.message || 'Falló el trabajador de IA local.');
      pending.forEach(request => request.reject(error));
      pending.clear();
      worker?.terminate();
      worker = null;
      loaded = false;
      loadPromise = null;
    };
  }

  function send(type, value, onProgress) {
    try {
      ensureWorker();
    } catch (error) {
      return Promise.reject(error);
    }
    const id = ++requestId;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, onProgress });
      worker.postMessage({ id, type, value });
    });
  }

  function compactToolResult(value) {
    if (!value || typeof value !== 'object') return value;
    const compact = { ...value };
    ['text', 'values'].forEach(key => {
      if (typeof compact[key] === 'string' && compact[key].length > 5000) {
        compact[key] = compact[key].slice(0, 5000) +
          '\n[Contenido recortado para el modelo local; pide un rango o sección menor.]';
      }
    });
    if (Array.isArray(compact.files) && compact.files.length > 40) {
      compact.files = compact.files.slice(0, 40);
      compact.truncated = true;
    }
    return compact;
  }

  global.App2027LocalAI = {
    modelId: MODEL_ID,
    isSupported: () => !!navigator.gpu,
    isLoaded: () => loaded,
    compactToolResult,
    load: onProgress => {
      if (loaded) return Promise.resolve(true);
      if (!loadPromise) {
        loadPromise = send('load', null, onProgress)
          .then(value => {
            loaded = true;
            return value;
          })
          .catch(error => {
            loadPromise = null;
            throw error;
          });
      }
      return loadPromise;
    },
    complete: (messages, tools) => send('complete', { messages, tools })
  };
})(window);
