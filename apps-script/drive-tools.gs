var NAVI_DRIVE_MIME_ = {
  folder: 'application/vnd.google-apps.folder',
  document: 'application/vnd.google-apps.document',
  spreadsheet: 'application/vnd.google-apps.spreadsheet'
};

function naviDriveApi_(method, path, payload) {
  var response = UrlFetchApp.fetch('https://www.googleapis.com' + path, {
    method: method.toLowerCase(),
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    payload: payload === undefined ? undefined : JSON.stringify(payload),
    muteHttpExceptions: true
  });
  var code = response.getResponseCode();
  var text = response.getContentText();
  var result = text ? JSON.parse(text) : {};
  if (code < 200 || code >= 300) {
    var message = result.error && result.error.message || 'Google Drive devolvió HTTP ' + code + '.';
    throw new Error(message);
  }
  return result;
}

function naviDriveGetFile_(fileId) {
  if (!fileId) throw new Error('Falta el ID del archivo.');
  return naviDriveApi_(
    'GET',
    '/drive/v3/files/' + encodeURIComponent(fileId) +
      '?supportsAllDrives=true&fields=id,name,mimeType,parents,driveId,trashed,webViewLink,modifiedTime'
  );
}

function naviDriveRootId_() {
  var rootId = PropertiesService.getScriptProperties()
    .getProperty(NAVI_PROPERTIES_.driveRoot);
  if (!rootId) throw new Error('Configura NAVI_DRIVE_ROOT_ID con el ID de tu carpeta 2027.');
  return rootId;
}

function naviDriveListChildren_(folderId) {
  var files = [];
  var pageToken = '';
  var parent = naviDriveGetFile_(folderId);
  do {
    var query = "'"+ folderId.replace(/'/g, "\\'") + "' in parents and trashed=false";
    var params = {
      q: query,
      pageSize: 1000,
      orderBy: 'folder,name',
      includeItemsFromAllDrives: true,
      supportsAllDrives: true,
      fields: 'nextPageToken,files(id,name,mimeType,parents,modifiedTime,webViewLink)'
    };
    if (parent.driveId) {
      params.corpora = 'drive';
      params.driveId = parent.driveId;
    }
    if (pageToken) params.pageToken = pageToken;
    var queryString = Object.keys(params).map(function (key) {
      return encodeURIComponent(key) + '=' + encodeURIComponent(params[key]);
    }).join('&');
    var result = naviDriveApi_('GET', '/drive/v3/files?' + queryString);
    files = files.concat(result.files || []);
    pageToken = result.nextPageToken || '';
    if (files.length > 5000) throw new Error('La carpeta contiene demasiados archivos para una sola búsqueda.');
  } while (pageToken);
  return files;
}

function naviDriveWithinRoot_(fileId) {
  var rootId = naviDriveRootId_();
  var root = naviDriveGetFile_(rootId);
  if (root.mimeType !== NAVI_DRIVE_MIME_.folder || root.name !== '2027') {
    throw new Error('NAVI_DRIVE_ROOT_ID debe ser la carpeta llamada 2027.');
  }
  var file = naviDriveGetFile_(fileId);
  if (file.trashed) throw new Error('El archivo está en la papelera.');
  if (file.id === rootId) return root;
  var visited = {};
  var queue = (file.parents || []).map(function (id) { return { id: id, depth: 1 }; });
  while (queue.length) {
    var parent = queue.shift();
    if (parent.id === rootId) return file;
    if (visited[parent.id] || parent.depth > 25) continue;
    visited[parent.id] = true;
    var parentFile = naviDriveGetFile_(parent.id);
    (parentFile.parents || []).forEach(function (id) {
      queue.push({ id: id, depth: parent.depth + 1 });
    });
  }
  throw new Error('Ese archivo no está dentro de la carpeta 2027 autorizada.');
}

function naviDriveList_(folderId, nameQuery) {
  var targetFolderId = folderId || naviDriveRootId_();
  var folder = naviDriveWithinRoot_(targetFolderId);
  if (folder.mimeType !== NAVI_DRIVE_MIME_.folder) {
    throw new Error('El elemento seleccionado no es una carpeta.');
  }
  var needle = naviTodoNorm_(nameQuery || '');
  var found = [];
  var visited = {};
  var queue = [{ id: targetFolderId, depth: 0 }];
  var truncated = false;
  while (queue.length && found.length < 1000) {
    var current = queue.shift();
    if (visited[current.id] || current.depth > 12) continue;
    visited[current.id] = true;
    naviDriveListChildren_(current.id).forEach(function (file) {
      if (!needle || naviTodoNorm_(file.name).indexOf(needle) !== -1) {
        if (found.length === 1000) {
          truncated = true;
          return;
        }
        found.push({
          id: file.id,
          name: file.name,
          mimeType: file.mimeType,
          modifiedTime: file.modifiedTime || '',
          webViewLink: file.webViewLink || ''
        });
      }
      if (file.mimeType === NAVI_DRIVE_MIME_.folder && current.depth < 12) {
        queue.push({ id: file.id, depth: current.depth + 1 });
      }
    });
  }
  return { files: found, truncated: truncated || queue.length > 0 };
}

function naviDriveRead_(fileId, range) {
  var file = naviDriveWithinRoot_(fileId);
  if (file.mimeType === NAVI_DRIVE_MIME_.document) {
    var document = naviDriveApi_(
      'GET',
      '/v1/documents/' + encodeURIComponent(fileId) + '?includeTabsContent=true'
    );
    var text = naviExtractDocText_(document);
    return { id: file.id, name: file.name, type: 'document', text: text.slice(0, 50000) };
  }
  if (file.mimeType === NAVI_DRIVE_MIME_.spreadsheet) {
    return naviReadSpreadsheet_(file, range);
  }
  return {
    id: file.id,
    name: file.name,
    type: file.mimeType,
    webViewLink: file.webViewLink || ''
  };
}

function naviExtractDocText_(document) {
  var output = [];
  var visit = function (value) {
    if (!value) return;
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (typeof value !== 'object') return;
    if (value.textRun && typeof value.textRun.content === 'string') {
      output.push(value.textRun.content);
    }
    Object.keys(value).forEach(function (key) {
      if (key !== 'textRun') visit(value[key]);
    });
  };
  if (document.tabs && document.tabs.length) visit(document.tabs);
  else visit(document.body);
  return output.join('').slice(0, 50000);
}

function naviReadSpreadsheet_(file, range) {
  var spreadsheet = naviDriveApi_(
    'GET',
    '/v4/spreadsheets/' + encodeURIComponent(file.id) +
      '?fields=properties(title),sheets(properties(sheetId,title))'
  );
  var selectedRange = String(range || '').trim();
  var output = [];
  (spreadsheet.sheets || []).forEach(function (sheet) {
    if (output.join('\n').length > 40000) return;
    var a1 = selectedRange || "'" + sheet.properties.title.replace(/'/g, "''") + "'!A1:Z100";
    if (selectedRange && selectedRange.indexOf('!') === -1) {
      a1 = "'" + sheet.properties.title.replace(/'/g, "''") + "'!" + selectedRange;
    }
    var result = naviDriveApi_(
      'GET',
      '/v4/spreadsheets/' + encodeURIComponent(file.id) +
        '/values/' + encodeURIComponent(a1)
    );
    output.push('## ' + sheet.properties.title + '\n' +
      (result.values || []).map(function (row) { return row.join('\t'); }).join('\n'));
  });
  return {
    id: file.id,
    name: file.name,
    type: 'spreadsheet',
    sheets: (spreadsheet.sheets || []).map(function (sheet) { return sheet.properties.title; }),
    values: output.join('\n\n').slice(0, 45000)
  };
}

function naviDriveCreate_(name, type, parentId, initialText) {
  var mimeType = NAVI_DRIVE_MIME_[String(type || '').toLowerCase()];
  if (!mimeType) throw new Error('Tipo permitido: folder, document o spreadsheet.');
  var parent = parentId || naviDriveRootId_();
  var parentFile = naviDriveWithinRoot_(parent);
  if (parentFile.mimeType !== NAVI_DRIVE_MIME_.folder) {
    throw new Error('La ubicación de destino no es una carpeta.');
  }
  var cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('El nombre no puede estar vacío.');
  var file = naviDriveApi_('POST', '/drive/v3/files?supportsAllDrives=true&fields=id,name,mimeType,parents,webViewLink', {
    name: cleanName,
    mimeType: mimeType,
    parents: [parent]
  });
  if (mimeType === NAVI_DRIVE_MIME_.document && String(initialText || '')) {
    naviDocsBatchUpdate_(file.id, [
      { insertText: { location: { index: 1 }, text: String(initialText) } }
    ]);
  }
  return { id: file.id, name: file.name, type: file.mimeType, webViewLink: file.webViewLink || '' };
}

function naviDriveMove_(fileId, destinationId) {
  var file = naviDriveWithinRoot_(fileId);
  if (file.id === naviDriveRootId_()) throw new Error('No se puede mover la carpeta raíz 2027.');
  var destination = naviDriveWithinRoot_(destinationId);
  if (destination.mimeType !== NAVI_DRIVE_MIME_.folder) {
    throw new Error('La ubicación de destino no es una carpeta.');
  }
  if (file.mimeType === NAVI_DRIVE_MIME_.folder) {
    var descendants = naviDriveList_(file.id, '');
    if (descendants.files.some(function (item) { return item.id === destinationId; })) {
      throw new Error('No se puede mover una carpeta dentro de sí misma.');
    }
  }
  return naviDriveApi_(
    'PATCH',
    '/drive/v3/files/' + encodeURIComponent(fileId) +
      '?addParents=' + encodeURIComponent(destinationId) +
      '&removeParents=' + encodeURIComponent((file.parents || []).join(',')) +
      '&supportsAllDrives=true&fields=id,name,parents,webViewLink',
    {}
  );
}

function naviDriveRename_(fileId, name) {
  naviDriveWithinRoot_(fileId);
  var cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('El nombre no puede estar vacío.');
  return naviDriveApi_(
    'PATCH',
    '/drive/v3/files/' + encodeURIComponent(fileId) +
      '?supportsAllDrives=true&fields=id,name,webViewLink',
    { name: cleanName }
  );
}

function naviDocsBatchUpdate_(documentId, requests) {
  var file = naviDriveWithinRoot_(documentId);
  if (file.mimeType !== NAVI_DRIVE_MIME_.document) throw new Error('El archivo no es un Google Doc.');
  if (!Array.isArray(requests) || !requests.length || requests.length > 100) {
    throw new Error('Envía entre 1 y 100 solicitudes de edición de Docs.');
  }
  return naviDriveApi_(
    'POST',
    '/v1/documents/' + encodeURIComponent(documentId) + ':batchUpdate',
    { requests: requests }
  );
}

function naviSheetsBatchUpdate_(spreadsheetId, requests) {
  var file = naviDriveWithinRoot_(spreadsheetId);
  if (file.mimeType !== NAVI_DRIVE_MIME_.spreadsheet) {
    throw new Error('El archivo no es un Google Sheet.');
  }
  if (!Array.isArray(requests) || !requests.length || requests.length > 100) {
    throw new Error('Envía entre 1 y 100 solicitudes de edición de Sheets.');
  }
  return naviDriveApi_(
    'POST',
    '/v4/spreadsheets/' + encodeURIComponent(spreadsheetId) + ':batchUpdate',
    { requests: requests }
  );
}

function naviSheetsValuesUpdate_(spreadsheetId, range, values) {
  var file = naviDriveWithinRoot_(spreadsheetId);
  if (file.mimeType !== NAVI_DRIVE_MIME_.spreadsheet) {
    throw new Error('El archivo no es un Google Sheet.');
  }
  if (!String(range || '').trim() || !Array.isArray(values)) {
    throw new Error('Se requiere un rango A1 y una matriz de valores.');
  }
  return naviDriveApi_(
    'PUT',
    '/v4/spreadsheets/' + encodeURIComponent(spreadsheetId) +
      '/values/' + encodeURIComponent(range) + '?valueInputOption=USER_ENTERED',
    { majorDimension: 'ROWS', values: values }
  );
}

function naviDriveComments_(fileId, operation, commentId, content) {
  var file = naviDriveWithinRoot_(fileId);
  var base = '/drive/v3/files/' + encodeURIComponent(fileId) +
    '/comments?supportsAllDrives=true';
  if (operation === 'list') {
    return naviDriveApi_('GET', base + '&fields=comments(id,content,author,createdTime,modifiedTime,resolved)');
  }
  if (operation === 'create') {
    if (!String(content || '').trim()) throw new Error('El comentario está vacío.');
    return naviDriveApi_('POST', base + '&fields=id,content,createdTime', { content: content });
  }
  if (operation === 'update') {
    if (!commentId || !String(content || '').trim()) throw new Error('Falta el comentario o su nuevo contenido.');
    return naviDriveApi_(
      'PATCH',
      base.split('?')[0] + '/' + encodeURIComponent(commentId) +
        '?supportsAllDrives=true&fields=id,content,modifiedTime',
      { content: content }
    );
  }
  if (operation === 'delete') {
    if (!commentId) throw new Error('Falta el ID del comentario.');
    return naviQueueDriveConfirmation_('delete_comment', {
      fileId: fileId,
      commentId: commentId,
      fileName: file.name
    });
  }
  throw new Error('Operación de comentarios no soportada.');
}

function naviDriveShare_(fileId, email, role, type, domain) {
  var file = naviDriveWithinRoot_(fileId);
  var shareType = String(type || 'user');
  var shareRole = String(role || 'reader');
  if (['user', 'group', 'domain', 'anyone'].indexOf(shareType) === -1) {
    throw new Error('Tipo de acceso inválido.');
  }
  if (['reader', 'commenter', 'writer'].indexOf(shareRole) === -1) {
    throw new Error('Permiso inválido.');
  }
  var shareDomain = String(domain || '');
  if ((shareType === 'user' || shareType === 'group') && !String(email || '').trim()) {
    throw new Error('Falta el correo para compartir.');
  }
  if (shareType === 'domain' && !shareDomain.trim()) {
    throw new Error('Falta el dominio para compartir.');
  }
  return naviQueueDriveConfirmation_('share', {
    fileId: fileId,
    fileName: file.name,
    email: String(email || ''),
    domain: shareDomain,
    type: shareType,
    role: shareRole
  });
}

function naviDriveDelete_(fileId) {
  var file = naviDriveWithinRoot_(fileId);
  if (file.id === naviDriveRootId_()) throw new Error('No se puede borrar la carpeta raíz 2027.');
  return naviQueueDriveConfirmation_('trash', { fileId: fileId, fileName: file.name });
}

function naviQueueDriveConfirmation_(operation, args) {
  var action = {
    operation: operation,
    args: args,
    createdAt: Date.now()
  };
  PropertiesService.getUserProperties().setProperty(
    NAVI_PROPERTIES_.pendingAction, JSON.stringify(action)
  );
  var description = operation === 'trash'
    ? 'Mover a la papelera "' + args.fileName + '"'
    : operation === 'share'
      ? 'Compartir "' + args.fileName + '" con ' +
        (args.email || args.domain || 'cualquier persona') + ' como ' + args.role
      : operation === 'delete_comment'
        ? 'Borrar un comentario de "' + args.fileName + '"'
        : 'Eliminar el pendiente "' + args.text + '" de ' + args.list;
  return {
    confirmationRequired: true,
    reply: 'Antes de continuar, confirma esta acción: ' + description +
      '. Escribe CONFIRMO para continuar o CANCELAR para detenerla.'
  };
}

function naviHandlePendingConfirmation_(message) {
  var properties = PropertiesService.getUserProperties();
  var raw = properties.getProperty(NAVI_PROPERTIES_.pendingAction);
  if (!raw) return { handled: false };
  var pending = JSON.parse(raw);
  if (Date.now() - Number(pending.createdAt) > 10 * 60 * 1000) {
    properties.deleteProperty(NAVI_PROPERTIES_.pendingAction);
    return { handled: true, reply: 'La confirmación venció. Vuelve a pedir la acción si aún la necesitas.' };
  }
  var answer = String(message || '').trim().toUpperCase();
  if (answer === 'CANCELAR') {
    properties.deleteProperty(NAVI_PROPERTIES_.pendingAction);
    return { handled: true, reply: 'Acción cancelada.' };
  }
  if (answer !== 'CONFIRMO') {
    return {
      handled: true,
      reply: 'Hay una acción pendiente de confirmación. Escribe CONFIRMO para ejecutarla o CANCELAR para detenerla.'
    };
  }
  properties.deleteProperty(NAVI_PROPERTIES_.pendingAction);
  var result = naviExecuteConfirmedDriveAction_(pending);
  return {
    handled: true,
    reply: 'Listo. ' + naviSummarizeDriveResult_(result),
    actionsExecuted: [{ ok: true, summary: 'Drive actualizado' }]
  };
}

function naviCheckPendingConfirmation_() {
  var properties = PropertiesService.getUserProperties();
  var raw = properties.getProperty(NAVI_PROPERTIES_.pendingAction);
  if (!raw) return { handled: false };
  var pending = JSON.parse(raw);
  if (Date.now() - Number(pending.createdAt) > 10 * 60 * 1000) {
    properties.deleteProperty(NAVI_PROPERTIES_.pendingAction);
    return {
      handled: true,
      reply: 'La confirmación venció. Vuelve a pedir la acción si aún la necesitas.'
    };
  }
  return {
    handled: true,
    reply: 'Hay una acción pendiente de confirmación. Escribe CONFIRMO para ejecutarla o CANCELAR para detenerla.'
  };
}

function naviExecuteConfirmedDriveAction_(pending) {
  var args = pending.args || {};
  if (pending.operation === 'todo_delete') {
    return naviTodoChatAction_(naviGetConfig_(), {
      type: 'delete_todo',
      list: args.list,
      text: args.text
    });
  }
  if (pending.operation === 'trash') {
    naviDriveWithinRoot_(args.fileId);
    return naviDriveApi_(
      'PATCH',
      '/drive/v3/files/' + encodeURIComponent(args.fileId) +
        '?supportsAllDrives=true&fields=id,name,trashed',
      { trashed: true }
    );
  }
  if (pending.operation === 'share') {
    naviDriveWithinRoot_(args.fileId);
    var permission = { type: args.type, role: args.role };
    if (args.email) permission.emailAddress = args.email;
    if (args.domain) permission.domain = args.domain;
    return naviDriveApi_(
      'POST',
      '/drive/v3/files/' + encodeURIComponent(args.fileId) +
        '/permissions?supportsAllDrives=true' +
        (['user', 'group'].indexOf(args.type) !== -1 ? '&sendNotificationEmail=true' : '') +
        '&fields=id,type,role,emailAddress',
      permission
    );
  }
  if (pending.operation === 'delete_comment') {
    naviDriveWithinRoot_(args.fileId);
    naviDriveApi_(
      'DELETE',
      '/drive/v3/files/' + encodeURIComponent(args.fileId) +
        '/comments/' + encodeURIComponent(args.commentId) + '?supportsAllDrives=true'
    );
    return { deleted: true };
  }
  throw new Error('Acción pendiente desconocida.');
}

function naviSummarizeDriveResult_(result) {
  if (!result) return 'La operación terminó.';
  if (result.deleted && result.text) return 'Se eliminó el pendiente "' + result.text + '".';
  if (result.name) return 'Se actualizó "' + result.name + '".';
  return 'La operación terminó correctamente.';
}

function naviExecuteDriveTool_(name, args) {
  switch (name) {
    case 'drive_list':
      return naviDriveList_(args.folderId, args.nameContains);
    case 'drive_read':
      return naviDriveRead_(args.fileId, args.range);
    case 'drive_create':
      return naviDriveCreate_(args.name, args.type, args.parentId, args.initialText);
    case 'drive_move':
      return naviDriveMove_(args.fileId, args.destinationFolderId);
    case 'drive_rename':
      return naviDriveRename_(args.fileId, args.name);
    case 'drive_delete':
      return naviDriveDelete_(args.fileId);
    case 'drive_share':
      return naviDriveShare_(args.fileId, args.email, args.role, args.type, args.domain);
    case 'docs_batch_update':
      return naviDocsBatchUpdate_(args.documentId, args.requests);
    case 'sheets_batch_update':
      return naviSheetsBatchUpdate_(args.spreadsheetId, args.requests);
    case 'sheets_values_update':
      return naviSheetsValuesUpdate_(args.spreadsheetId, args.range, args.values);
    case 'drive_comments':
      return naviDriveComments_(args.fileId, args.operation, args.commentId, args.content);
    case 'todo_add':
      return naviTodoChatAction_(naviGetConfig_(), {
        type: 'add_todo',
        list: args.list,
        text: args.text
      });
    case 'todo_set_status':
      return naviTodoChatAction_(naviGetConfig_(), {
        type: 'set_todo_status',
        list: args.list,
        text: args.text,
        status: args.status
      });
    case 'todo_delete':
      return naviQueueDriveConfirmation_('todo_delete', {
        list: args.list,
        text: args.text
      });
    default:
      throw new Error('Herramienta de Drive no soportada.');
  }
}
