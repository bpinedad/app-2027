var NAVI_PROPERTIES_ = {
  apiKey: 'AI_API_KEY',
  appToken: 'APP_TOKEN',
  config: 'APP_CONFIG_JSON',
  driveRoot: 'NAVI_DRIVE_ROOT_ID',
  pendingAction: 'NAVI_PENDING_DRIVE_ACTION'
};

var NAVI_DEFAULT_CATEGORIES_ = [
  { category: 'Dieta', goal: 5, color: '#e2bf63' },
  { category: 'Ejercicio', goal: 5, color: '#70c98b' },
  { category: 'Música', goal: 3, color: '#70d6d2' },
  { category: 'Gaming', goal: 3, color: '#b39ddb' },
  { category: 'Crecimiento', goal: 2, color: '#f0a86b' },
  { category: 'Social', goal: 2, color: '#e68d9b' }
];

function doPost(e) {
  try {
    var body = JSON.parse(e && e.postData && e.postData.contents || '{}');
    naviAuthorizeRequest_(body.token);
    var data = naviDispatch_(body);
    return naviJsonOutput_({ ok: true, data: data });
  } catch (error) {
    return naviJsonOutput_({ ok: false, error: naviErrorMessage_(error) });
  }
}

function doGet() {
  return naviJsonOutput_({ ok: true, data: { service: 'Navi', status: 'ready' } });
}

function naviDispatch_(body) {
  var action = String(body.action || '').toLowerCase();
  switch (action) {
    case 'ping':
      return { connected: true };
    case 'getsettings':
      return naviGetSettings_();
    case 'savesettings':
      return naviSaveSettings_(body);
    case 'savegroqkey':
      return naviSaveGroqKey_(body);
    case 'status':
      return naviGetStatus_(body.period || 'week');
    case 'loghabit':
      return naviLogHabit_(body.category, body.day, body.note);
    case 'todos':
    case 'addtodo':
    case 'settodostatus':
    case 'toggletodo':
    case 'deletetodo':
      var todo = naviTodoAction_(naviGetConfig_(), action, body);
      if (todo.handled) return todo.data;
      throw new Error('Acción de tareas no reconocida.');
    case 'chat':
      return naviHandleChat_(body);
    case 'chatpending':
      return naviCheckPendingConfirmation_();
    case 'chatconfirmation':
      return naviHandlePendingConfirmation_(body.message);
    default:
      throw new Error('Acción no reconocida.');
  }
}

function naviAuthorizeRequest_(providedToken) {
  var expected = PropertiesService.getScriptProperties().getProperty(NAVI_PROPERTIES_.appToken);
  if (!expected) throw new Error('Falta configurar APP_TOKEN en las propiedades del script.');
  if (!naviConstantTimeEquals_(String(providedToken || ''), expected)) {
    throw new Error('Token inválido.');
  }
}

function naviConstantTimeEquals_(left, right) {
  var length = Math.max(left.length, right.length);
  var difference = left.length ^ right.length;
  for (var i = 0; i < length; i++) {
    difference |= (left.charCodeAt(i) || 0) ^ (right.charCodeAt(i) || 0);
  }
  return difference === 0;
}

function naviJsonOutput_(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}

function naviErrorMessage_(error) {
  return error && error.message ? String(error.message) : 'Error interno del servidor.';
}

function naviGetConfig_() {
  var properties = PropertiesService.getScriptProperties();
  var raw = properties.getProperty(NAVI_PROPERTIES_.config);
  if (!raw) return naviDefaultConfig_();
  var config = JSON.parse(raw);
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error('APP_CONFIG_JSON debe contener un objeto JSON.');
  }
  config.ai = config.ai && typeof config.ai === 'object' && !Array.isArray(config.ai)
    ? config.ai
    : {};
  var changed = false;
  if (Object.prototype.hasOwnProperty.call(config.ai, 'providerUrl')) {
    delete config.ai.providerUrl;
    changed = true;
  }
  if (!config.ai.model) {
    config.ai.model = 'openai/gpt-oss-120b';
    changed = true;
  }
  if (changed) properties.setProperty(NAVI_PROPERTIES_.config, JSON.stringify(config));
  return config;
}

function naviDefaultConfig_() {
  return {
    ai: {
      model: 'openai/gpt-oss-120b',
      systemInstructions: 'Eres Navi, una asistente personal útil. Responde en español salvo que te pidan otro idioma.'
    },
    navigation: [
      { id: 'chat', label: 'Chat', title: 'Navi', icon: 'chat', enabled: true },
      { id: 'status', label: 'Progreso', title: 'Mapa de progreso', icon: 'status', enabled: true },
      { id: 'todos', label: 'Misiones', title: 'Misiones', icon: 'todos', enabled: true }
    ],
    sources: { todos: [], status: null }
  };
}

function naviGetSettings_() {
  return {
    config: naviGetConfig_(),
    hasApiKey: !!PropertiesService.getScriptProperties().getProperty(NAVI_PROPERTIES_.apiKey)
  };
}

function naviSaveGroqKey_(body) {
  var apiKey = String(body.apiKey || '').trim();
  if (apiKey.length < 20 || apiKey.length > 512 || /[\r\n]/.test(apiKey)) {
    throw new Error('La clave de Groq no parece válida.');
  }
  PropertiesService.getScriptProperties().setProperty(NAVI_PROPERTIES_.apiKey, apiKey);
  return { hasApiKey: true };
}

function naviSaveSettings_(body) {
  var properties = PropertiesService.getScriptProperties();
  var config = body.config || naviGetConfig_();
  if (typeof config === 'string') config = JSON.parse(config);
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error('La configuración debe ser un objeto JSON.');
  }
  config.ai = config.ai && typeof config.ai === 'object' ? config.ai : {};
  delete config.ai.providerUrl;
  if (body.systemInstructions !== undefined) {
    config.ai.systemInstructions = String(body.systemInstructions);
  }
  if (body.aiModel !== undefined) config.ai.model = String(body.aiModel).trim();
  if (!config.ai.model) config.ai.model = 'openai/gpt-oss-120b';
  properties.setProperty(NAVI_PROPERTIES_.config, JSON.stringify(config));
  return naviGetSettings_();
}

function naviInitializeWorkspace() {
  var rootId = PropertiesService.getScriptProperties().getProperty(NAVI_PROPERTIES_.driveRoot);
  if (!rootId) throw new Error('Configura NAVI_DRIVE_ROOT_ID con el ID de tu carpeta 2027.');
  var root = naviDriveGetFile_(rootId);
  if (root.mimeType !== 'application/vnd.google-apps.folder') {
    throw new Error('NAVI_DRIVE_ROOT_ID no apunta a una carpeta.');
  }
  if (root.name !== '2027') throw new Error('NAVI_DRIVE_ROOT_ID debe ser la carpeta llamada 2027.');

  var spreadsheet = naviFindOrCreateWorkspaceFile_(
    rootId, 'Navi 2027 Data', 'application/vnd.google-apps.spreadsheet'
  );
  var workDoc = naviFindOrCreateWorkspaceFile_(
    rootId, 'Navi Work Tasks', 'application/vnd.google-apps.document'
  );
  var personalDoc = naviFindOrCreateWorkspaceFile_(
    rootId, 'Navi Personal Tasks', 'application/vnd.google-apps.document'
  );

  naviInitializeStatusSpreadsheet_(spreadsheet.id);
  [workDoc.id, personalDoc.id].forEach(function (id) {
    var doc = DocumentApp.openById(id);
    naviTodoEnsureSections_(doc.getBody());
    doc.saveAndClose();
  });

  var config = naviGetConfig_();
  config.sources = config.sources || {};
  config.sources.status = {
    spreadsheetId: spreadsheet.id,
    activitySheet: 'Activity Log',
    categoriesSheet: 'Categories'
  };
  config.sources.todos = [
    { id: 'work', label: 'Trabajo', docId: workDoc.id, enabled: true },
    { id: 'personal', label: 'Personal', docId: personalDoc.id, enabled: true }
  ];
  PropertiesService.getScriptProperties().setProperty(
    NAVI_PROPERTIES_.config, JSON.stringify(config)
  );
  return {
    initialized: true,
    spreadsheet: spreadsheet.name,
    todoDocuments: [workDoc.name, personalDoc.name]
  };
}

function naviFindOrCreateWorkspaceFile_(rootId, name, mimeType) {
  var files = naviDriveListChildren_(rootId);
  var matches = files.filter(function (file) {
    return file.name === name && file.mimeType === mimeType;
  });
  if (matches.length > 1) {
    throw new Error('Hay más de un archivo llamado "' + name + '" en la carpeta 2027.');
  }
  if (matches.length === 1) return matches[0];
  return naviDriveApi_('POST', '/drive/v3/files?supportsAllDrives=true&fields=id,name,mimeType,parents', {
    name: name,
    mimeType: mimeType,
    parents: [rootId]
  });
}

function naviInitializeStatusSpreadsheet_(spreadsheetId) {
  var spreadsheet = SpreadsheetApp.openById(spreadsheetId);
  var activity = spreadsheet.getSheetByName('Activity Log') ||
    spreadsheet.insertSheet('Activity Log');
  var categories = spreadsheet.getSheetByName('Categories') ||
    spreadsheet.insertSheet('Categories');
  if (activity.getLastRow() === 0) {
    activity.appendRow(['Date', 'Category', 'Note', 'Created At']);
  }
  if (categories.getLastRow() === 0) {
    categories.appendRow(['Category', 'Weekly Goal', 'Color']);
    NAVI_DEFAULT_CATEGORIES_.forEach(function (item) {
      categories.appendRow([item.category, item.goal, item.color]);
    });
  }
}

function naviGetStatus_(period) {
  var config = naviGetConfig_();
  var source = config.sources && config.sources.status;
  if (!source || !source.spreadsheetId) {
    throw new Error('Inicializa la carpeta 2027 desde Apps Script para preparar el status.');
  }
  naviDriveWithinRoot_(source.spreadsheetId);
  if (period === 'month') return naviGetMonthlyStatus_(source);
  if (period !== 'week') throw new Error('Periodo de status inválido.');
  var timezone = Session.getScriptTimeZone();
  var now = new Date();
  var range = naviWeekBounds_(now, timezone);
  var rows = naviGetActivityRows_(source);
  var goals = naviGetCategories_(source);
  var counts = naviCountActivities_(rows, range.startKey, range.endKey, timezone);
  var categories = goals.map(function (goal) {
    var completed = counts[goal.category] || 0;
    return {
      category: goal.category,
      goal: goal.goal,
      completed: completed,
      pct: goal.goal ? Math.min(100, completed / goal.goal * 100) : 0,
      color: goal.color
    };
  });
  var totals = naviStatusTotals_(categories);
  return {
    range: range.label,
    categories: categories,
    totalCompleted: totals.completed,
    totalGoal: totals.goal,
    overallPct: totals.pct,
    label: 'Semana',
    scoreLabel: naviScoreLabel_(totals.pct),
    peso: null,
    notas: ''
  };
}

function naviStatusChatContext_(period) {
  var status = naviGetStatus_(period || 'week');
  if (period === 'month') {
    return 'Status del mes (' + status.range + '):\n' +
      status.weeks.map(function (week) {
        return '- ' + week.label + ': ' + week.totalCompleted + '/' + week.totalGoal;
      }).join('\n');
  }
  return 'Status semanal (' + status.range + '):\n' +
    status.categories.map(function (category) {
      return '- ' + category.category + ': ' + category.completed + '/' + category.goal;
    }).join('\n');
}

function naviGetMonthlyStatus_(source) {
  var timezone = Session.getScriptTimeZone();
  var nowKey = Utilities.formatDate(new Date(), timezone, 'yyyy-MM-dd');
  var year = Number(nowKey.slice(0, 4));
  var month = Number(nowKey.slice(5, 7));
  var rows = naviGetActivityRows_(source);
  var goals = naviGetCategories_(source);
  var first = new Date(year, month - 1, 1);
  var last = new Date(year, month, 0);
  var weeks = [];
  var weekStart = new Date(first);
  weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));
  var weekNumber = 1;
  while (weekStart <= last) {
    var weekEnd = new Date(weekStart);
    weekEnd.setDate(weekEnd.getDate() + 6);
    var countStart = weekStart < first ? first : weekStart;
    var countEnd = weekEnd > last ? last : weekEnd;
    var startKey = Utilities.formatDate(countStart, timezone, 'yyyy-MM-dd');
    var endKey = Utilities.formatDate(countEnd, timezone, 'yyyy-MM-dd');
    var counts = naviCountActivities_(rows, startKey, endKey, timezone);
    var completed = 0;
    goals.forEach(function (goal) { completed += counts[goal.category] || 0; });
    var goalTotal = goals.reduce(function (total, goal) { return total + goal.goal; }, 0);
    var pct = goalTotal ? Math.min(100, completed / goalTotal * 100) : 0;
    weeks.push({
      semana: weekNumber++,
      label: 'Semana ' + (weekNumber - 1),
      range: naviFormatDateRange_(weekStart, weekEnd, timezone),
      totalCompleted: completed,
      totalGoal: goalTotal,
      overallPct: pct,
      scoreLabel: naviScoreLabel_(pct),
      peso: null,
      pesoDelta: null
    });
    weekStart.setDate(weekStart.getDate() + 7);
  }
  var monthWeeks = weeks.filter(function (week) {
    return Number(week.range.slice(0, 2)) <= last.getDate();
  });
  var totalCompleted = monthWeeks.reduce(function (sum, week) {
    return sum + week.totalCompleted;
  }, 0);
  var totalGoal = monthWeeks.reduce(function (sum, week) { return sum + week.totalGoal; }, 0);
  var pct = totalGoal ? Math.min(100, totalCompleted / totalGoal * 100) : 0;
  return {
    range: Utilities.formatDate(first, timezone, 'MMMM yyyy'),
    overallPct: pct,
    scoreLabel: naviScoreLabel_(pct),
    label: 'Mes',
    weeks: monthWeeks
  };
}

function naviGetActivityRows_(source) {
  var sheet = SpreadsheetApp.openById(source.spreadsheetId)
    .getSheetByName(source.activitySheet || 'Activity Log');
  if (!sheet) throw new Error('No se encontró la hoja Activity Log.');
  var values = sheet.getDataRange().getValues();
  return values.slice(1).map(function (row) {
    return { date: row[0], category: String(row[1] || ''), note: String(row[2] || '') };
  }).filter(function (row) { return row.category; });
}

function naviGetCategories_(source) {
  var sheet = SpreadsheetApp.openById(source.spreadsheetId)
    .getSheetByName(source.categoriesSheet || 'Categories');
  if (!sheet) throw new Error('No se encontró la hoja Categories.');
  return sheet.getDataRange().getValues().slice(1).map(function (row) {
    return {
      category: String(row[0] || '').trim(),
      goal: Math.max(0, Number(row[1]) || 0),
      color: /^#[0-9a-f]{6}$/i.test(String(row[2] || '')) ? String(row[2]) : '#e2bf63'
    };
  }).filter(function (item) { return item.category; });
}

function naviCountActivities_(rows, startKey, endKey, timezone) {
  var seen = {};
  rows.forEach(function (row) {
    var date = row.date instanceof Date
      ? Utilities.formatDate(row.date, timezone, 'yyyy-MM-dd')
      : String(row.date || '').slice(0, 10);
    if (date < startKey || date > endKey) return;
    seen[date + '|' + row.category] = true;
  });
  return Object.keys(seen).reduce(function (counts, key) {
    var category = key.slice(key.indexOf('|') + 1);
    counts[category] = (counts[category] || 0) + 1;
    return counts;
  }, {});
}

function naviStatusTotals_(categories) {
  var completed = categories.reduce(function (sum, category) {
    return sum + category.completed;
  }, 0);
  var goal = categories.reduce(function (sum, category) { return sum + category.goal; }, 0);
  return { completed: completed, goal: goal, pct: goal ? Math.min(100, completed / goal * 100) : 0 };
}

function naviScoreLabel_(pct) {
  if (pct >= 80) return 'Excelente';
  if (pct >= 50) return 'Bien';
  if (pct >= 25) return 'Regular';
  return 'En progreso';
}

function naviLogHabit_(categoryName, day, note) {
  var config = naviGetConfig_();
  var source = config.sources && config.sources.status;
  if (!source || !source.spreadsheetId) {
    throw new Error('Inicializa la carpeta 2027 desde Apps Script para registrar actividades.');
  }
  naviDriveWithinRoot_(source.spreadsheetId);
  var categories = naviGetCategories_(source);
  var category = categories.find(function (item) {
    return naviTodoNorm_(item.category) === naviTodoNorm_(categoryName);
  });
  if (!category) throw new Error('Categoría de actividad no reconocida.');

  var timezone = Session.getScriptTimeZone();
  var date = Utilities.formatDate(new Date(), timezone, 'yyyy-MM-dd');
  var sheet = SpreadsheetApp.openById(source.spreadsheetId)
    .getSheetByName(source.activitySheet || 'Activity Log');
  var values = sheet.getDataRange().getValues();
  var existingRow = -1;
  for (var i = 1; i < values.length; i++) {
    var rowDate = values[i][0] instanceof Date
      ? Utilities.formatDate(values[i][0], timezone, 'yyyy-MM-dd')
      : String(values[i][0] || '').slice(0, 10);
    if (rowDate === date && naviTodoNorm_(values[i][1]) === naviTodoNorm_(category.category)) {
      existingRow = i + 1;
      break;
    }
  }
  var cleanNote = String(note || '').trim();
  if (existingRow > 0) {
    if (cleanNote) {
      var previous = String(sheet.getRange(existingRow, 3).getValue() || '');
      sheet.getRange(existingRow, 3).setValue([previous, cleanNote].filter(Boolean).join(' · '));
    }
    return { alreadyMarked: true, category: category.category };
  }
  sheet.appendRow([date, category.category, cleanNote, new Date()]);
  return { alreadyMarked: false, category: category.category };
}

function naviWeekBounds_(date, timezone) {
  var localDate = new Date(Utilities.formatDate(date, timezone, "yyyy-MM-dd'T'12:00:00"));
  var start = new Date(localDate);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  var end = new Date(start);
  end.setDate(end.getDate() + 6);
  return {
    startKey: Utilities.formatDate(start, timezone, 'yyyy-MM-dd'),
    endKey: Utilities.formatDate(end, timezone, 'yyyy-MM-dd'),
    label: naviFormatDateRange_(start, end, timezone)
  };
}

function naviFormatDateRange_(start, end, timezone) {
  return Utilities.formatDate(start, timezone, 'dd/MM') + '–' +
    Utilities.formatDate(end, timezone, 'dd/MM');
}
