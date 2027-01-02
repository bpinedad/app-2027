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
  return { context, files, calls, scriptValues, userValues };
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

test('settings remove legacy Groq credentials and provider configuration', () => {
  const { context, scriptValues, calls } = createBackendRuntime();
  scriptValues.set('AI_API_KEY', 'old-secret');
  scriptValues.set('APP_CONFIG_JSON', JSON.stringify({
    ai: {
      providerUrl: 'https://api.groq.com/openai/v1/chat/completions',
      model: 'openai/gpt-oss-20b',
      systemInstructions: 'Responde en español.'
    }
  }));

  const settings = context.naviGetSettings_();

  assert.equal(scriptValues.has('AI_API_KEY'), false);
  assert.deepEqual(JSON.parse(JSON.stringify(settings.config.ai)), {
    systemInstructions: 'Responde en español.'
  });
  assert.equal(settings.hasApiKey, undefined);
  assert.equal(calls.length, 0);
});

test('chat context returns the local system prompt and Drive tools without calling an AI API', () => {
  const { context, calls } = createBackendRuntime();
  const response = context.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'chatContext',
        period: 'week',
        token: 'local-test-token'
      })
    }
  });
  const result = JSON.parse(response.text).data;

  assert.match(result.system, /asistente personal útil/);
  assert.ok(result.tools.some(tool =>
    tool.function.name === 'docs_batch_update'));
  assert.equal(calls.length, 0);
});

test('chat tool endpoint executes only catalogued Drive operations', () => {
  const { context, calls } = createBackendRuntime();
  const response = context.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'chatTool',
        toolName: 'drive_read',
        args: { fileId: 'doc' },
        token: 'local-test-token'
      })
    }
  });
  const result = JSON.parse(response.text).data;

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
