const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function createLocalAI(supported = true) {
  let worker;
  class FakeWorker {
    constructor(url, options) {
      this.url = url;
      this.options = options;
      this.messages = [];
      this.terminated = false;
      worker = this;
    }

    postMessage(message) {
      this.messages.push(message);
    }

    terminate() {
      this.terminated = true;
    }
  }

  const window = {};
  const context = {
    window,
    navigator: supported ? { gpu: {} } : {},
    Worker: FakeWorker,
    Map,
    Promise,
    Error
  };
  const source = fs.readFileSync(path.join(__dirname, '../local-ai.js'), 'utf8');
  vm.runInNewContext(source, context);
  return { api: window.App2027LocalAI, getWorker: () => worker };
}

test('local model loader reports progress and completes chat through its worker', async () => {
  const { api, getWorker } = createLocalAI();
  let progressText = '';
  const loading = api.load(text => { progressText = text; });
  const worker = getWorker();
  const loadRequest = worker.messages[0];

  worker.onmessage({ data: { id: loadRequest.id, type: 'progress', text: 'Descargando modelo' } });
  assert.equal(progressText, 'Descargando modelo');
  worker.onmessage({ data: { id: loadRequest.id, type: 'result', value: true } });
  assert.equal(await loading, true);
  assert.equal(api.isLoaded(), true);

  const messages = [{ role: 'user', content: 'Hola' }];
  const completion = api.complete(messages);
  const chatRequest = worker.messages[1];
  assert.deepEqual(JSON.parse(JSON.stringify(chatRequest.value)), { messages });
  worker.onmessage({
    data: {
      id: chatRequest.id,
      type: 'result',
      value: { role: 'assistant', content: '¡Hola!' }
    }
  });
  assert.deepEqual(JSON.parse(JSON.stringify(await completion)), {
    role: 'assistant',
    content: '¡Hola!'
  });
});

test('local model refuses to start when WebGPU is unavailable', async () => {
  const { api } = createLocalAI(false);

  assert.equal(api.isSupported(), false);
  await assert.rejects(api.load(), /WebGPU/);
});

test('local model restarts its worker and retries after a disposed-object error', async () => {
  const { api, getWorker } = createLocalAI();
  const loading = api.load();
  const firstWorker = getWorker();
  firstWorker.onmessage({ data: { id: firstWorker.messages[0].id, type: 'result', value: true } });
  await loading;

  const completion = api.complete([{ role: 'user', content: 'Hola' }]);
  const firstRequest = firstWorker.messages[1];
  firstWorker.onmessage({
    data: {
      id: firstRequest.id,
      type: 'error',
      error: 'The current Object has already been disposed'
    }
  });
  await new Promise(resolve => setTimeout(resolve, 0));

  const retryWorker = getWorker();
  assert.notEqual(retryWorker, firstWorker);
  assert.equal(firstWorker.terminated, true);
  const retryLoad = retryWorker.messages[0];
  retryWorker.onmessage({ data: { id: retryLoad.id, type: 'result', value: true } });
  await new Promise(resolve => setTimeout(resolve, 0));
  const retryCompletion = retryWorker.messages.find(message => message.type === 'complete');
  retryWorker.onmessage({
    data: {
      id: retryCompletion.id,
      type: 'result',
      value: { role: 'assistant', content: '{"type":"message","content":"Hola","name":"","arguments":{}}' }
    }
  });

  assert.match((await completion).content, /Hola/);
  assert.equal(api.isLoaded(), true);
});

test('large Drive results are bounded before entering the local model context', () => {
  const { api } = createLocalAI();
  const compact = api.compactToolResult({
    text: 'x'.repeat(6000),
    files: Array.from({ length: 50 }, (_, index) => ({ id: String(index) }))
  });

  assert.equal(compact.text.length < 5200, true);
  assert.match(compact.text, /pide un rango o sección menor/);
  assert.equal(compact.files.length, 40);
  assert.equal(compact.truncated, true);
});

test('local model builds JSON instructions and constrains tool names to available tools', () => {
  const { api } = createLocalAI();
  const tools = [{
    type: 'function',
    function: {
      name: 'drive_read',
      description: 'Lee un archivo.',
      parameters: {
        type: 'object',
        properties: { fileId: { type: 'string' } },
        required: ['fileId'],
        additionalProperties: false
      }
    }
  }];

  const prompt = api.formatSystemPrompt('Eres Navi.', tools);

  assert.match(prompt, /JSON/);
  assert.match(prompt, /drive_read/);
});

test('local model parses user messages and validates tool calls before execution', () => {
  const { api } = createLocalAI();
  const tools = [{
    function: {
      name: 'drive_read',
      parameters: {
        type: 'object',
        properties: { fileId: { type: 'string' } },
        required: ['fileId'],
        additionalProperties: false
      }
    }
  }];
  const message = {
    content: JSON.stringify({
      type: 'message',
      content: 'Hola',
      name: '',
      arguments: {}
    })
  };
  const call = {
    content: JSON.stringify({
      type: 'tool_call',
      content: '',
      name: 'drive_read',
      arguments: { fileId: 'file-123' }
    })
  };

  assert.equal(api.parseStructuredResponse(message, tools).content, 'Hola');
  assert.deepEqual(
    JSON.parse(JSON.stringify(api.parseStructuredResponse(call, tools))),
    JSON.parse(call.content)
  );
  assert.throws(() => api.parseStructuredResponse({
    content: JSON.stringify({
      type: 'tool_call',
      content: '',
      name: 'drive_delete',
      arguments: { fileId: 'file-123' }
    })
  }, tools), /herramienta no disponible/);
  assert.throws(() => api.parseStructuredResponse({
    content: JSON.stringify({
      type: 'tool_call',
      content: '',
      name: 'drive_read',
      arguments: {}
    })
  }, tools), /parámetros inválidos/);
});
