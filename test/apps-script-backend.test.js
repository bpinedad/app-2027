const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function createBackendRuntime() {
  const scriptValues = new Map([
    ['NAVI_DRIVE_ROOT_ID', 'root'],
    ['APP_TOKEN', 'local-test-token']
  ]);
  const userValues = new Map();
  const files = {
    root: { id: 'root', name: '2027', mimeType: 'application/vnd.google-apps.folder', parents: [] },
    nested: { id: 'nested', name: 'Notes', mimeType: 'application/vnd.google-apps.folder', parents: ['root'] },
    doc: { id: 'doc', name: 'Plan', mimeType: 'application/vnd.google-apps.document', parents: ['nested'] },
    outsideFolder: { id: 'outsideFolder', name: 'Elsewhere', mimeType: 'application/vnd.google-apps.folder', parents: [] },
    outside: { id: 'outside', name: 'Private', mimeType: 'application/vnd.google-apps.document', parents: ['outsideFolder'] }
  };
  const calls = [];
  const sleeps = [];
  const aiResponses = [];
  const props = values => ({
    getProperty: key => values.get(key) || null,
    setProperty: (key, value) => { values.set(key, String(value)); return this; },
    deleteProperty: key => values.delete(key)
  });
  const context = {
    PropertiesService: {
      getScriptProperties: () => props(scriptValues),
      getUserProperties: () => props(userValues)
    },
    ScriptApp: { getOAuthToken: () => 'mock-oauth-token' },
    UrlFetchApp: {
      fetch(url, options) {
        calls.push({ url, options });
        if (url === 'https://api.groq.com/openai/v1/chat/completions') {
          const aiResponse = aiResponses.shift() || {
            status: 200,
            payload: { choices: [{ message: { role: 'assistant', content: 'Respuesta de prueba.' } }] }
          };
          return {
            getResponseCode: () => aiResponse.status,
            getContentText: () => JSON.stringify(aiResponse.payload),
            getAllHeaders: () => aiResponse.headers || {}
          };
        }
        if (url.startsWith('https://www.googleapis.com/v1/documents/doc')) {
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({
              body: { content: [{ paragraph: { elements: [{ textRun: { content: 'Plan de la semana' } }] } }] }
            })
          };
        }
        const match = url.match(/\/drive\/v3\/files\/([^/?]+)/);
        let payload = {};
        let status = 200;
        if (match && options.method === 'get') {
          payload = files[decodeURIComponent(match[1])] || {};
          if (!payload.id) status = 404;
        } else if (match && options.method === 'patch') {
          const fileId = decodeURIComponent(match[1]);
          Object.assign(files[fileId], JSON.parse(options.payload || '{}'));
          payload = files[fileId];
        } else if (options.method === 'delete') {
          payload = {};
          status = 204;
        } else {
          status = 404;
          payload = { error: { message: 'Not found' } };
        }
        return {
          getResponseCode: () => status,
          getContentText: () => status === 204 ? '' : JSON.stringify(payload)
        };
      }
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput(text) {
        return { text, setMimeType() { return this; } };
      }
    },
    Utilities: {
      sleep: milliseconds => sleeps.push(milliseconds),
      formatDate(date, timezone, pattern) {
        const iso = date.toISOString();
        if (pattern === 'yyyy-MM-dd') return iso.slice(0, 10);
        if (pattern === 'dd/MM') return iso.slice(8, 10) + '/' + iso.slice(5, 7);
        return iso.slice(0, 10);
      }
    },
    Date,
    JSON,
    Math,
    String,
    Error
  };
  for (const file of ['code.gs', 'backend.gs', 'drive-tools.gs', 'chat-tools.gs']) {
    const source = fs.readFileSync(path.join(__dirname, '../apps-script', file), 'utf8');
    vm.runInNewContext(source, context, { filename: file });
  }
  return { context, files, calls, scriptValues, userValues, aiResponses, sleeps };
}

test('Apps Script endpoint authenticates requests before dispatching actions', () => {
  const { context } = createBackendRuntime();
  const authorized = context.doPost({
    postData: { contents: JSON.stringify({ action: 'ping', token: 'local-test-token' }) }
  });
  const rejected = context.doPost({
    postData: { contents: JSON.stringify({ action: 'ping', token: 'wrong' }) }
  });

  assert.deepEqual(JSON.parse(authorized.text), { ok: true, data: { connected: true } });
  assert.deepEqual(JSON.parse(rejected.text), { ok: false, error: 'Token inválido.' });
});

test('Drive access returns nested files but rejects files outside the configured folder', () => {
  const { context } = createBackendRuntime();

  assert.equal(context.naviDriveWithinRoot_('doc').id, 'doc');
  assert.throws(() => context.naviDriveWithinRoot_('outside'), /no está dentro de la carpeta 2027/);
});

test('deleting a Drive file requires exact confirmation and moves it to trash', () => {
  const { context, files, calls, userValues } = createBackendRuntime();
  const proposal = context.naviDriveDelete_('doc');

  assert.equal(proposal.confirmationRequired, true);
  assert.match(proposal.reply, /Escribe CONFIRMO/);
  assert.equal(files.doc.trashed, undefined);
  assert.equal(calls.some(call => call.options.method === 'patch'), false);

  assert.equal(context.naviHandlePendingConfirmation_('CANCELAR').reply, 'Acción cancelada.');
  assert.equal(files.doc.trashed, undefined);
  assert.equal(userValues.size, 0);

  context.naviDriveDelete_('doc');
  const confirmation = context.naviHandlePendingConfirmation_('CONFIRMO');
  assert.match(confirmation.reply, /Se actualizó "Plan"/);
  assert.equal(files.doc.trashed, true);
  assert.equal(userValues.size, 0);
});

test('pending action status does not require sending the chat message to Apps Script', () => {
  const { context, userValues } = createBackendRuntime();
  context.naviDriveDelete_('doc');

  const response = context.doPost({
    postData: {
      contents: JSON.stringify({ action: 'chatPending', token: 'local-test-token' })
    }
  });
  const status = JSON.parse(response.text).data;

  assert.equal(status.handled, true);
  assert.match(status.reply, /Escribe CONFIRMO/);
  assert.equal(userValues.size, 1);
});

test('deleting a task through chat requires confirmation', () => {
  const { context, userValues } = createBackendRuntime();
  let deleted = false;
  context.naviTodoChatAction_ = (config, action) => {
    deleted = action.type === 'delete_todo' && action.list === 'personal' &&
      action.text === 'Llamar a casa';
    return { list: 'personal', text: 'Llamar a casa', deleted: true };
  };

  const proposal = context.naviExecuteDriveTool_('todo_delete', {
    list: 'personal',
    text: 'Llamar a casa'
  });
  assert.equal(proposal.confirmationRequired, true);
  assert.equal(deleted, false);
  assert.match(proposal.reply, /Eliminar el pendiente "Llamar a casa"/);

  const confirmation = context.naviHandlePendingConfirmation_('CONFIRMO');
  assert.equal(deleted, true);
  assert.match(confirmation.reply, /Se eliminó el pendiente "Llamar a casa"/);
  assert.equal(userValues.size, 0);
});

test('chat tool catalog supports generic Docs and Sheets API request bodies', () => {
  const { context } = createBackendRuntime();
  const tools = context.naviDriveToolDefinitions_();
  const byName = Object.fromEntries(tools.map(tool => [tool.function.name, tool.function]));

  assert.ok(byName.docs_batch_update);
  assert.ok(byName.sheets_batch_update);
  assert.equal(byName.docs_batch_update.parameters.properties.requests.items.additionalProperties, true);
  assert.equal(byName.sheets_batch_update.parameters.properties.requests.items.additionalProperties, true);
  assert.ok(byName.drive_comments);
  assert.ok(byName.drive_create);
  assert.ok(byName.drive_move);
});

test('settings keep the Groq key server-side and remove custom provider URLs', () => {
  const { context, scriptValues, calls } = createBackendRuntime();
  scriptValues.set('AI_API_KEY', 'private-groq-key');
  scriptValues.set('APP_CONFIG_JSON', JSON.stringify({
    ai: {
      providerUrl: 'https://api.groq.com/openai/v1/chat/completions',
      model: 'openai/gpt-oss-120b',
      systemInstructions: 'Responde en español.'
    }
  }));

  const settings = context.naviGetSettings_();

  assert.equal(scriptValues.get('AI_API_KEY'), 'private-groq-key');
  assert.deepEqual(JSON.parse(JSON.stringify(settings.config.ai)), {
    model: 'openai/gpt-oss-120b',
    systemInstructions: 'Responde en español.'
  });
  assert.equal(settings.hasApiKey, true);
  assert.equal(JSON.stringify(settings).includes('private-groq-key'), false);
  assert.equal(calls.length, 0);
});

test('Groq key setup stores the key server-side and returns only its configured status', () => {
  const { context, scriptValues } = createBackendRuntime();
  const key = 'local-fixture-groq-key-not-real';
  const response = context.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'saveGroqKey',
        apiKey: key,
        token: 'local-test-token'
      })
    }
  });
  const envelope = JSON.parse(response.text);

  assert.equal(envelope.ok, true, envelope.error);
  assert.deepEqual(envelope.data, { hasApiKey: true });
  assert.equal(scriptValues.get('AI_API_KEY'), key);
  assert.equal(response.text.includes(key), false);

  const unauthorized = context.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'saveGroqKey',
        apiKey: 'unauthorized-fixture-key-not-real'
      })
    }
  });
  assert.equal(JSON.parse(unauthorized.text).ok, false);
  assert.equal(scriptValues.get('AI_API_KEY'), key);
});

test('Groq tool execution allows only catalogued Drive operations', () => {
  const { context, calls } = createBackendRuntime();
  const result = context.naviExecuteChatTool_({
    toolName: 'drive_read',
    args: { fileId: 'doc' }
  });

  assert.equal(result.result.text, 'Plan de la semana');
  assert.deepEqual(JSON.parse(JSON.stringify(result.actionExecuted)), {
    ok: true,
    summary: 'Archivo leído'
  });
  assert.ok(calls.every(call => call.url.startsWith('https://www.googleapis.com/')));
  assert.throws(() => context.naviExecuteChatTool_({
    toolName: 'arbitrary_call',
    args: {}
  }), /no permitida/);
});

test('Groq chat sends only relevant tools and a bounded recent history', () => {
  const { context, calls, scriptValues, aiResponses } = createBackendRuntime();
  scriptValues.set('AI_API_KEY', 'private-groq-key');
  aiResponses.push({
    status: 200,
    payload: { choices: [{ message: { role: 'assistant', content: 'Listo.' } }] }
  });

  const response = context.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'chat',
        message: 'Actualiza el Excel de gastos en Drive.',
        history: Array.from({ length: 10 }, (_, index) => ({
          role: index % 2 ? 'assistant' : 'user',
          content: 'mensaje-' + index + ' x'.repeat(2000)
        })),
        token: 'local-test-token'
      })
    }
  });
  const envelope = JSON.parse(response.text);
  assert.equal(envelope.ok, true, envelope.error);
  const result = envelope.data;
  const groqCall = calls.find(call =>
    call.url === 'https://api.groq.com/openai/v1/chat/completions');
  const payload = JSON.parse(groqCall.options.payload);
  const toolNames = payload.tools.map(tool => tool.function.name);

  assert.equal(result.reply, 'Listo.');
  assert.equal(payload.model, 'openai/gpt-oss-120b');
  assert.equal(payload.max_tokens, 512);
  assert.equal(payload.messages.length, 6);
  assert.deepEqual(toolNames, [
    'drive_list',
    'drive_read',
    'sheets_batch_update',
    'sheets_values_update'
  ]);
  assert.equal(groqCall.options.headers.Authorization, 'Bearer private-groq-key');
  assert.equal(groqCall.options.payload.includes('private-groq-key'), false);
});

test('Groq chat reports missing server-side API key without exposing secrets', () => {
  const { context } = createBackendRuntime();
  const response = context.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'chat',
        message: 'Hola',
        token: 'local-test-token'
      })
    }
  });

  assert.match(JSON.parse(response.text).error, /AI_API_KEY/);
});

test('Groq continuation keeps the original Drive tools available', () => {
  const { context, calls, scriptValues, aiResponses } = createBackendRuntime();
  scriptValues.set('AI_API_KEY', 'private-groq-key');
  aiResponses.push({
    status: 200,
    payload: { choices: [{ message: { role: 'assistant', content: 'Ya terminé de revisar el documento.' } }] }
  });

  const response = context.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'chat',
        message: 'Continúa',
        history: [
          { role: 'user', content: 'El doc habits 2027 en el drive 2027' },
          { role: 'assistant', content: 'Llegué al límite de pasos. Puedes pedirme que continúe.' },
          { role: 'user', content: 'Continúa' },
          { role: 'assistant', content: 'Ocurrió un error.' }
        ],
        token: 'local-test-token'
      })
    }
  });
  const envelope = JSON.parse(response.text);
  assert.equal(envelope.ok, true, envelope.error);
  assert.equal(envelope.data.reply, 'Ya terminé de revisar el documento.');

  const groqCall = calls.find(call =>
    call.url === 'https://api.groq.com/openai/v1/chat/completions');
  const payload = JSON.parse(groqCall.options.payload);
  const toolNames = payload.tools.map(tool => tool.function.name);
  assert.equal(payload.tool_choice, 'auto');
  assert.ok(toolNames.includes('drive_read'));
  assert.ok(payload.messages.some(message =>
    message.role === 'user' && message.content === 'El doc habits 2027 en el drive 2027'));
});

test('Spreadsheet follow-ups reuse prior intent and recognize tab names', () => {
  const { context, calls, scriptValues, aiResponses } = createBackendRuntime();
  scriptValues.set('AI_API_KEY', 'private-groq-key');
  const originalRequest = 'Actualiza el Excel agregando una fila antes; solo agregarla al sheets, no meter datos.';
  aiResponses.push({
    status: 200,
    payload: { choices: [{ message: { role: 'assistant', content: 'Voy a revisar las pestañas.' } }] }
  });

  const response = context.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'chat',
        message: 'No puedes tú checar?',
        history: [
          { role: 'user', content: originalRequest },
          { role: 'assistant', content: '¿En qué pestaña están las semanas?' }
        ],
        token: 'local-test-token'
      })
    }
  });
  const envelope = JSON.parse(response.text);
  assert.equal(envelope.ok, true, envelope.error);

  const groqCall = calls.find(call =>
    call.url === 'https://api.groq.com/openai/v1/chat/completions');
  const payload = JSON.parse(groqCall.options.payload);
  const toolNames = payload.tools.map(tool => tool.function.name);
  assert.equal(payload.tool_choice, 'auto');
  assert.ok(toolNames.includes('drive_read'));
  assert.ok(toolNames.includes('sheets_values_update'));
  assert.ok(payload.messages.some(message =>
    message.role === 'user' && message.content === originalRequest));

  const tabTools = context.naviChatSelectTools_('Checa los nombres de los tabs');
  assert.ok(tabTools.some(tool => tool.function.name === 'drive_list'));
  assert.ok(tabTools.some(tool => tool.function.name === 'sheets_values_update'));
});

test('A short answer to a file clarification retains spreadsheet tools', () => {
  const { context, calls, scriptValues, aiResponses } = createBackendRuntime();
  scriptValues.set('AI_API_KEY', 'private-groq-key');
  const originalRequest = 'Agrega una fila de la semana faltante al sheets, sin meter datos.';
  aiResponses.push({
    status: 200,
    payload: { choices: [{ message: { role: 'assistant', content: 'Voy a revisar ese archivo.' } }] }
  });

  const response = context.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'chat',
        message: 'Habits 2027',
        history: [
          { role: 'user', content: originalRequest },
          { role: 'assistant', content: '¿Cuál es el nombre del archivo cuya pestaña quieres revisar?' },
          { role: 'user', content: 'Habits 2027' },
          { role: 'assistant', content: 'Groq: Tool choice is none, but model called a tool' }
        ],
        token: 'local-test-token'
      })
    }
  });
  const envelope = JSON.parse(response.text);
  assert.equal(envelope.ok, true, envelope.error);

  const groqCall = calls.find(call =>
    call.url === 'https://api.groq.com/openai/v1/chat/completions');
  const payload = JSON.parse(groqCall.options.payload);
  assert.equal(payload.tool_choice, 'auto');
  assert.ok(payload.tools.some(tool => tool.function.name === 'drive_read'));
  assert.ok(payload.tools.some(tool => tool.function.name === 'sheets_values_update'));
});

test('Groq automatically continues through more than three tool calls', () => {
  const { context, calls, scriptValues, aiResponses } = createBackendRuntime();
  scriptValues.set('AI_API_KEY', 'private-groq-key');
  const executedArgs = [];
  context.naviExecuteChatTool_ = ({ toolName, args }) => {
    assert.equal(toolName, 'drive_list');
    executedArgs.push(JSON.parse(JSON.stringify(args)));
    return { result: { text: 'Lista consultada.' }, actionExecuted: { ok: true, summary: 'Drive consultado' } };
  };
  for (let index = 0; index < 4; index++) {
    aiResponses.push({
      status: 200,
      payload: {
        choices: [{
          message: {
            role: 'assistant',
            tool_calls: [{
              id: 'call-' + index,
              type: 'function',
              function: {
                name: 'drive_list',
                arguments: index === 0
                  ? JSON.stringify({ folderId: null, nameContains: null })
                  : '{}'
              }
            }]
          }
        }]
      }
    });
  }
  aiResponses.push({
    status: 200,
    payload: { choices: [{ message: { role: 'assistant', content: 'Terminé la búsqueda.' } }] }
  });

  const response = context.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'chat',
        message: 'Lista mis archivos en Drive.',
        token: 'local-test-token'
      })
    }
  });
  const envelope = JSON.parse(response.text);
  assert.equal(envelope.ok, true, envelope.error);
  assert.equal(envelope.data.reply, 'Terminé la búsqueda.');
  assert.equal(envelope.data.actionsExecuted.length, 4);
  assert.deepEqual(executedArgs[0], {});
  assert.equal(calls.filter(call =>
    call.url === 'https://api.groq.com/openai/v1/chat/completions').length, 5);

  const listTool = context.naviDriveToolDefinitions_().find(tool => tool.function.name === 'drive_list');
  assert.deepEqual(JSON.parse(JSON.stringify(listTool.function.parameters.properties.folderId.type)), ['string', 'null']);
});

test('Groq continues automatically when a response hits its token limit', () => {
  const { context, calls, scriptValues, aiResponses } = createBackendRuntime();
  scriptValues.set('AI_API_KEY', 'private-groq-key');
  aiResponses.push(
    {
      status: 200,
      payload: {
        choices: [{
          finish_reason: 'length',
          message: { role: 'assistant', content: 'Primera parte.' }
        }]
      }
    },
    {
      status: 200,
      payload: {
        choices: [{
          finish_reason: 'stop',
          message: { role: 'assistant', content: 'Respuesta completa.' }
        }]
      }
    }
  );

  const response = context.doPost({
    postData: {
      contents: JSON.stringify({ action: 'chat', message: 'Explícame esto.', token: 'local-test-token' })
    }
  });
  const envelope = JSON.parse(response.text);
  assert.equal(envelope.ok, true, envelope.error);
  assert.equal(envelope.data.reply, 'Respuesta completa.');

  const groqCalls = calls.filter(call =>
    call.url === 'https://api.groq.com/openai/v1/chat/completions');
  const continuation = JSON.parse(groqCalls[1].options.payload);
  assert.ok(continuation.messages.some(message =>
    message.role === 'user' && /Continúa exactamente/.test(message.content)));
});

test('Groq retries rate-limited requests after the provider-provided delay', () => {
  const { context, calls, aiResponses, sleeps } = createBackendRuntime();
  aiResponses.push(
    {
      status: 429,
      payload: { error: { message: 'Please try again in 2.5s.' } }
    },
    {
      status: 200,
      payload: { choices: [{ message: { role: 'assistant', content: 'Listo.' } }] }
    }
  );

  const result = context.naviCallGroq_('private-groq-key', { model: 'test', messages: [] });
  assert.equal(result.choices[0].message.content, 'Listo.');
  assert.equal(calls.filter(call =>
    call.url === 'https://api.groq.com/openai/v1/chat/completions').length, 2);
  assert.deepEqual(sleeps, [2500]);
});

test('Groq chat executes one selected tool and returns its action summary', () => {
  const { context, calls, scriptValues, aiResponses } = createBackendRuntime();
  scriptValues.set('AI_API_KEY', 'private-groq-key');
  context.naviExecuteChatTool_ = ({ toolName, args }) => ({
    result: { text: 'Rango actualizado.' },
    actionExecuted: { ok: true, summary: toolName + ':' + args.range }
  });
  aiResponses.push(
    {
      status: 200,
      payload: {
        choices: [{
          message: {
            role: 'assistant',
            tool_calls: [{
              id: 'call-1',
              type: 'function',
              function: {
                name: 'sheets_values_update',
                arguments: JSON.stringify({
                  spreadsheetId: 'sheet-1',
                  range: 'Hoja1!A1',
                  values: [['Listo']]
                })
              }
            }]
          }
        }]
      }
    },
    {
      status: 200,
      payload: { choices: [{ message: { role: 'assistant', content: 'Actualicé la hoja.' } }] }
    }
  );

  const response = context.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'chat',
        message: 'Actualiza el Excel de gastos en Drive.',
        token: 'local-test-token'
      })
    }
  });
  const envelope = JSON.parse(response.text);
  assert.equal(envelope.ok, true, envelope.error);
  assert.equal(envelope.data.reply, 'Actualicé la hoja.');
  assert.deepEqual(JSON.parse(JSON.stringify(envelope.data.actionsExecuted)), [{
    ok: true,
    summary: 'sheets_values_update:Hoja1!A1'
  }]);
  const groqCalls = calls.filter(call =>
    call.url === 'https://api.groq.com/openai/v1/chat/completions');
  const followUp = JSON.parse(groqCalls[1].options.payload);
  assert.equal(followUp.messages.some(message => message.role === 'tool'), true);
});

test('Groq tool routing omits write tools when only listing tasks', () => {
  const { context } = createBackendRuntime();

  assert.deepEqual(
    JSON.parse(JSON.stringify(context.naviChatSelectTools_('Dime mis tareas de hoy'))),
    []
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(
      context.naviChatSelectTools_('Agrega una tarea personal: llamar a casa')
        .map(tool => tool.function.name)
    )),
    ['todo_add']
  );
});

test('weekly status uses Monday-to-Sunday date ranges and counts one point per category/day', () => {
  const { context } = createBackendRuntime();
  const bounds = context.naviWeekBounds_(new Date('2027-01-01T12:00:00.000Z'), 'UTC');
  const counts = context.naviCountActivities_([
    { date: '2027-01-01', category: 'Dieta' },
    { date: '2027-01-01', category: 'Dieta' },
    { date: '2027-01-02', category: 'Dieta' },
    { date: '2027-01-02', category: 'Ejercicio' }
  ], bounds.startKey, bounds.endKey, 'UTC');

  assert.deepEqual(JSON.parse(JSON.stringify(bounds)), {
    startKey: '2026-12-28',
    endKey: '2027-01-03',
    label: '28/12–03/01'
  });
  assert.deepEqual(JSON.parse(JSON.stringify(counts)), { Dieta: 2, Ejercicio: 1 });
  assert.equal(context.naviScoreLabel_(70), 'Bien');
});
