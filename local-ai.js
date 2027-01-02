(function (global) {
  const MODEL_ID = 'Llama-3.2-1B-Instruct-q4f16_1-MLC';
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

    worker = new Worker('./local-ai-worker.js?v=27', { type: 'module' });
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

  function formatSystemPrompt(base, tools) {
    const catalog = (Array.isArray(tools) ? tools : []).map(tool => ({
      name: tool.function.name,
      description: tool.function.description,
      parameters: tool.function.parameters
    }));
    return `${base}\n\n` +
      'Responde siempre con un único objeto JSON y sin bloques Markdown. ' +
      'Usa exactamente estas propiedades: type, content, name, arguments. ' +
      'Para una respuesta normal usa type="message", escribe la respuesta en content, name="" y arguments={}. ' +
      'Para ejecutar una herramienta usa type="tool_call", content="", el nombre exacto en name y los parámetros en arguments. ' +
      'Ejecuta una sola herramienta por turno. No digas que una acción ocurrió hasta recibir su resultado. ' +
      'Las herramientas disponibles y sus parámetros son: ' + JSON.stringify(catalog);
  }

  function responseFormatForTools(tools) {
    const names = (Array.isArray(tools) ? tools : []).map(tool => tool.function.name);
    return {
      type: 'json_object',
      schema: JSON.stringify({
        type: 'object',
        properties: {
          type: { type: 'string', enum: names.length ? ['message', 'tool_call'] : ['message'] },
          content: { type: 'string' },
          name: { type: 'string', enum: [''].concat(names) },
          arguments: { type: 'object', additionalProperties: true }
        },
        required: ['type', 'content', 'name', 'arguments'],
        additionalProperties: false
      })
    };
  }

  function parseStructuredResponse(message, tools) {
    let output;
    try {
      output = JSON.parse(message && message.content || '');
    } catch (error) {
      throw new Error('El modelo local no devolvió una respuesta JSON válida. Inténtalo de nuevo.');
    }
    if (!output || typeof output !== 'object' || Array.isArray(output)) {
      throw new Error('El modelo local devolvió una respuesta estructurada inválida.');
    }
    if (typeof output.content !== 'string' || typeof output.name !== 'string' ||
        !output.arguments || typeof output.arguments !== 'object' || Array.isArray(output.arguments)) {
      throw new Error('El modelo local devolvió una respuesta estructurada inválida.');
    }
    if (output.type === 'message') {
      if (output.name !== '' || Object.keys(output.arguments).length) {
        throw new Error('El modelo local devolvió una respuesta estructurada inválida.');
      }
      return output;
    }
    if (output.type !== 'tool_call') throw new Error('El modelo local devolvió una acción estructurada inválida.');

    const tool = (Array.isArray(tools) ? tools : []).find(item =>
      item.function && item.function.name === output.name);
    if (!tool) throw new Error('El modelo local intentó usar una herramienta no disponible.');
    const parameters = tool.function.parameters || {};
    const properties = parameters.properties || {};
    const argumentNames = Object.keys(output.arguments);
    const missing = (parameters.required || []).filter(name =>
      !Object.prototype.hasOwnProperty.call(output.arguments, name));
    const unknown = parameters.additionalProperties === false
      ? argumentNames.filter(name => !Object.prototype.hasOwnProperty.call(properties, name))
      : [];
    if (missing.length || unknown.length) {
      throw new Error('El modelo local generó parámetros inválidos para la herramienta.');
    }
    argumentNames.forEach(name => {
      const schema = properties[name] || {};
      const value = output.arguments[name];
      if ((schema.type === 'string' && typeof value !== 'string') ||
          (schema.type === 'array' && !Array.isArray(value)) ||
          (schema.type === 'object' && (!value || typeof value !== 'object' || Array.isArray(value))) ||
          (schema.enum && !schema.enum.includes(value))) {
        throw new Error('El modelo local generó parámetros inválidos para la herramienta.');
      }
    });
    return output;
  }

  global.App2027LocalAI = {
    modelId: MODEL_ID,
    isSupported: () => !!navigator.gpu,
    isLoaded: () => loaded,
    compactToolResult,
    formatSystemPrompt,
    responseFormatForTools,
    parseStructuredResponse,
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
    complete: (messages, tools) => send('complete', {
      messages,
      responseFormat: responseFormatForTools(tools)
    })
  };
})(window);
