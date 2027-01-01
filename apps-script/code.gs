/**
 * Navi / App 2027 — Drive-backed mission sections.
 *
 * This file is the maintained Apps Script module for Google Docs missions.
 * Add it to the existing Apps Script project alongside its current backend.
 * Route GET "todos" to naviTodoGetData_(cfg, listId). In POST, call
 * naviTodoAction_(cfg, action, body) before the existing switch and return
 * its data when handled. Also use naviTodoGetData_ in the chat context and
 * naviTodoChatAction_(cfg, act) in the existing <actions> loop.
 *
 * Google Docs format: heading paragraphs named "Activas", "En pausa", and
 * "Completadas", each followed by its own bullet list. Legacy flat lists are
 * read as active and receive the headings on their first write.
 */

var NAVI_TODO_STATUSES_ = ['active', 'paused', 'completed'];
var NAVI_TODO_SECTION_TITLES_ = {
  active: 'Activas',
  paused: 'En pausa',
  completed: 'Completadas'
};

function naviTodoAction_(cfg, action, body) {
  body = body || {};
  var data;
  switch (String(action || '').toLowerCase()) {
    case 'todos':
      data = naviTodoGetData_(cfg, body.list || 'all');
      break;
    case 'addtodo':
      data = naviTodoAddItem_(cfg, body.list, body.text);
      break;
    case 'settodostatus':
      data = naviTodoSetStatus_(cfg, body.list, body.text, body.status);
      break;
    case 'toggletodo':
      data = naviTodoToggleItem_(cfg, body.list, body.text);
      break;
    case 'deletetodo':
      data = naviTodoDeleteItem_(cfg, body.list, body.text);
      break;
    default:
      return { handled: false };
  }
  return { handled: true, data: data };
}

function naviTodoChatAction_(cfg, action) {
  if (!action || typeof action !== 'object') throw new Error('Acción de misión inválida.');
  if (action.type === 'add_todo') return naviTodoAddItem_(cfg, action.list, action.text);
  if (action.type === 'set_todo_status') {
    return naviTodoSetStatus_(cfg, action.list, action.text, action.status);
  }
  if (action.type === 'delete_todo') return naviTodoDeleteItem_(cfg, action.list, action.text);
  throw new Error('Acción de misión no soportada: ' + action.type);
}

function naviTodoGetData_(cfg, listId) {
  var sources = (cfg.sources.todos || []).filter(function (source) {
    return source.enabled !== false && source.docId;
  });
  var requested = naviTodoNorm_(listId || 'all');
  var lists = {};
  var meta = [];

  sources.forEach(function (source) {
    meta.push({ id: source.id, label: source.label });
    if (requested === 'all' || requested === naviTodoNorm_(source.id) ||
        requested === naviTodoNorm_(source.label)) {
      lists[source.id] = naviTodoReadDoc_(source.docId).sections;
    }
  });
  return { meta: meta, lists: lists };
}

function naviTodoChatContext_(todoData, personalOnly) {
  var sources = (todoData.meta || []).filter(function (source) {
    return !personalOnly || naviTodoNorm_(source.id) === 'personal';
  });
  return sources.map(function (source) {
    var sections = todoData.lists[source.id] || {};
    var describe = function (items) {
      return (items || []).map(function (item) {
        return item.text + (item.completedAt ? ' (completada el ' + item.completedAt + ')' : '');
      }).join('; ') || 'ninguna';
    };
    return source.label + ' — Activas: ' + describe(sections.active) +
      ' | En pausa: ' + describe(sections.paused) +
      ' | Completadas: ' + describe(sections.completed);
  }).join('\n');
}

function naviTodoChatInstructions_() {
  return 'Al hablar de pendientes, usa solo sus textos y nombres de lista visibles. Nunca muestres IDs internos, nombres de acciones ni detalles de implementación. Para listar tareas, respeta el filtro solicitado y usa listas sencillas, no tablas Markdown.';
}

function naviWeeklySummaryInstructions_() {
  return 'Al resumir el status semanal, muestra las fechas sin año. Usa una sola tabla Markdown compacta con dos columnas: Categoría y Hecho/meta. En cada fila escribe solo el nombre de la categoría y el conteo en formato actual/meta (por ejemplo, Dieta | 0/3). No incluyas porcentajes ni explicaciones repetitivas. Después de la tabla, agrega 1 o 2 sugerencias breves y prácticas basadas únicamente en los datos de esa semana.';
}

function naviTodoAddItem_(cfg, listId, text) {
  var clean = String(text || '').trim();
  if (!clean) throw new Error('El pendiente está vacío.');
  var source = naviTodoFindSource_(cfg, listId);
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var doc = DocumentApp.openById(source.docId);
    var body = doc.getBody();
    naviTodoEnsureSections_(body);
    var insertAt = naviTodoSectionEnd_(body, 'active');
    body.insertListItem(insertAt, clean).setGlyphType(DocumentApp.GlyphType.BULLET);
    doc.saveAndClose();
    return { list: source.id, text: clean, status: 'active', added: true };
  } finally {
    lock.releaseLock();
  }
}

function naviTodoSetStatus_(cfg, listId, targetText, nextStatus) {
  var status = String(nextStatus || '').toLowerCase();
  if (NAVI_TODO_STATUSES_.indexOf(status) === -1) {
    throw new Error('Estado de misión inválido: ' + nextStatus);
  }
  var source = naviTodoFindSource_(cfg, listId);
  return naviTodoMoveItem_(source, targetText, status);
}

function naviTodoToggleItem_(cfg, listId, targetText) {
  var source = naviTodoFindSource_(cfg, listId);
  var current = naviTodoFindItem_(source.docId, targetText);
  if (current.status === 'paused') {
    return naviTodoMoveItem_(source, targetText, 'completed');
  }
  return naviTodoMoveItem_(source, targetText, current.status === 'completed' ? 'active' : 'completed');
}

function naviTodoMoveItem_(source, targetText, nextStatus) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var doc = DocumentApp.openById(source.docId);
    var body = doc.getBody();
    naviTodoEnsureSections_(body);
    var current = naviTodoFindItemInBody_(body, targetText);
    if (current.status === nextStatus &&
        !(nextStatus === 'completed' && !current.completedAt)) {
      doc.saveAndClose();
      return {
        list: source.id,
        text: current.text,
        status: current.status,
        completedAt: current.completedAt || '',
        changed: false
      };
    }

    var completedAt = nextStatus === 'completed'
      ? Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'America/Vancouver', 'dd/MM/yyyy')
      : '';
    var storedText = current.text;
    if (nextStatus === 'completed') storedText += ' — Completada el ' + completedAt;

    current.element.removeFromParent();
    var insertAt = naviTodoSectionEnd_(body, nextStatus);
    body.insertListItem(insertAt, storedText).setGlyphType(DocumentApp.GlyphType.BULLET);
    doc.saveAndClose();
    return {
      list: source.id,
      text: current.text,
      status: nextStatus,
      completedAt: completedAt,
      changed: true
    };
  } finally {
    lock.releaseLock();
  }
}

function naviTodoDeleteItem_(cfg, listId, targetText) {
  var source = naviTodoFindSource_(cfg, listId);
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var doc = DocumentApp.openById(source.docId);
    var body = doc.getBody();
    naviTodoEnsureSections_(body);
    var item = naviTodoFindItemInBody_(body, targetText);
    var result = { list: source.id, text: item.text, deleted: true };
    item.element.removeFromParent();
    doc.saveAndClose();
    return result;
  } finally {
    lock.releaseLock();
  }
}

function naviTodoReadDoc_(docId) {
  var body = DocumentApp.openById(docId).getBody();
  var sections = { active: [], paused: [], completed: [] };
  var status = 'active';
  var headingsFound = {};

  for (var i = 0; i < body.getNumChildren(); i++) {
    var child = body.getChild(i);
    var raw = child.getText().trim();
    var headingStatus = naviTodoStatusForHeading_(raw);
    if (headingStatus) {
      status = headingStatus;
      headingsFound[status] = true;
      continue;
    }
    if (!naviTodoIsTaskElement_(child) || !raw) continue;
    var parsed = naviTodoParseTaskText_(raw, status);
    if (parsed.text) sections[status].push(parsed);
  }

  return { sections: sections, headingsFound: headingsFound };
}

function naviTodoEnsureSections_(body) {
  var found = {};
  for (var i = 0; i < body.getNumChildren(); i++) {
    var status = naviTodoStatusForHeading_(body.getChild(i).getText().trim());
    if (status) found[status] = true;
  }
  if (!found.active) {
    var heading = body.insertParagraph(0, NAVI_TODO_SECTION_TITLES_.active);
    heading.setHeading(DocumentApp.ParagraphHeading.HEADING2);
    found.active = true;
  }
  NAVI_TODO_STATUSES_.forEach(function (status) {
    if (found[status]) return;
    body.appendParagraph(NAVI_TODO_SECTION_TITLES_[status])
      .setHeading(DocumentApp.ParagraphHeading.HEADING2);
  });
}

function naviTodoSectionEnd_(body, targetStatus) {
  var targetIndex = -1;
  var nextSectionIndex = body.getNumChildren();
  for (var i = 0; i < body.getNumChildren(); i++) {
    var status = naviTodoStatusForHeading_(body.getChild(i).getText().trim());
    if (status === targetStatus) {
      targetIndex = i;
      for (var j = i + 1; j < body.getNumChildren(); j++) {
        if (naviTodoStatusForHeading_(body.getChild(j).getText().trim())) {
          nextSectionIndex = j;
          break;
        }
      }
      break;
    }
  }
  if (targetIndex === -1) throw new Error('No se encontró la sección ' + NAVI_TODO_SECTION_TITLES_[targetStatus] + '.');
  return nextSectionIndex;
}

function naviTodoFindItem_(docId, targetText) {
  var body = DocumentApp.openById(docId).getBody();
  return naviTodoFindItemInBody_(body, targetText);
}

function naviTodoFindItemInBody_(body, targetText) {
  var target = naviTodoNorm_(targetText);
  if (!target) throw new Error('El texto del pendiente está vacío.');
  var matches = [];
  var status = 'active';

  for (var i = 0; i < body.getNumChildren(); i++) {
    var child = body.getChild(i);
    var raw = child.getText().trim();
    var headingStatus = naviTodoStatusForHeading_(raw);
    if (headingStatus) {
      status = headingStatus;
      continue;
    }
    if (!naviTodoIsTaskElement_(child) || !raw) continue;
    var item = naviTodoParseTaskText_(raw, status);
    if (naviTodoNorm_(item.text) === target) {
      item.element = child;
      matches.push(item);
    }
  }
  if (!matches.length) throw new Error('Pendiente no encontrado: ' + targetText);
  if (matches.length > 1) throw new Error('Hay más de un pendiente con ese nombre; renombra uno en el documento y vuelve a intentar.');
  return matches[0];
}

function naviTodoParseTaskText_(raw, status) {
  var text = String(raw || '').trim()
    .replace(/^[-•*]\s*/, '')
    .replace(/^\[(x|X| )\]\s*/, '')
    .replace(/^✅\s*/, '')
    .trim();
  var dateMatch = text.match(/\s+[—–-]\s+completada el\s+(\d{1,2}\/\d{1,2}\/\d{4})\s*$/i);
  var completedAt = dateMatch ? dateMatch[1] : '';
  if (dateMatch) text = text.slice(0, dateMatch.index).trim();
  var actualStatus = status;
  if (/^\[(x|X)\]\s*/.test(raw) || /^✅\s*/.test(raw)) actualStatus = 'completed';
  if (actualStatus === 'completed' && !completedAt) {
    var legacyDate = String(raw).match(/\s+[—–-]\s+completada el\s+(\d{1,2}\/\d{1,2}\/\d{4})\s*$/i);
    if (legacyDate) completedAt = legacyDate[1];
  }
  return {
    text: text,
    status: actualStatus,
    done: actualStatus === 'completed',
    completedAt: completedAt
  };
}

function naviTodoStatusForHeading_(text) {
  var heading = naviTodoNorm_(text).replace(/:$/, '');
  if (heading === 'activa' || heading === 'activas' || heading === 'active') return 'active';
  if (heading === 'en pausa' || heading === 'pausada' || heading === 'pausadas' || heading === 'paused') return 'paused';
  if (heading === 'completada' || heading === 'completadas' || heading === 'completed') return 'completed';
  return '';
}

function naviTodoIsTaskElement_(element) {
  var type = element.getType();
  if (type === DocumentApp.ElementType.LIST_ITEM) return true;
  if (type !== DocumentApp.ElementType.PARAGRAPH) return false;
  return element.asParagraph().getHeading() === DocumentApp.ParagraphHeading.NORMAL;
}

function naviTodoFindSource_(cfg, listId) {
  var target = naviTodoNorm_(listId);
  var source = (cfg.sources.todos || []).find(function (item) {
    return item.enabled !== false && item.docId &&
      (naviTodoNorm_(item.id) === target || naviTodoNorm_(item.label) === target);
  });
  if (!source) throw new Error('Lista de pendientes no configurada: ' + listId);
  return source;
}

function naviTodoNorm_(value) {
  return String(value || '').toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').trim();
}
