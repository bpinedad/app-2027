const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function createAppsScriptRuntime(initialTexts) {
  const docs = {};
  const body = {
    children: [],
    getNumChildren() { return this.children.length; },
    getChild(index) { return this.children[index]; },
    insertParagraph(index, text) { return insertElement(this, index, 'PARAGRAPH', text); },
    appendParagraph(text) { return this.insertParagraph(this.children.length, text); },
    insertListItem(index, text) { return insertElement(this, index, 'LIST_ITEM', text); }
  };

  function insertElement(parent, index, type, text) {
    const element = {
      type,
      text,
      heading: 'NORMAL',
      getType() { return this.type; },
      getText() { return this.text; },
      setText(value) { this.text = value; return this; },
      asParagraph() { return this; },
      getHeading() { return this.heading; },
      setHeading(value) { this.heading = value; return this; },
      setGlyphType() { return this; },
      removeFromParent() {
        const position = parent.children.indexOf(this);
        if (position !== -1) parent.children.splice(position, 1);
      }
    };
    parent.children.splice(index, 0, element);
    return element;
  }

  initialTexts.forEach(text => insertElement(body, body.children.length, 'LIST_ITEM', text));
  docs.doc = { getBody: () => body, saveAndClose() {} };

  const context = {
    DocumentApp: {
      ElementType: { PARAGRAPH: 'PARAGRAPH', LIST_ITEM: 'LIST_ITEM' },
      ParagraphHeading: { NORMAL: 'NORMAL', HEADING2: 'HEADING2' },
      GlyphType: { BULLET: 'BULLET' },
      openById: id => docs[id]
    },
    LockService: {
      getScriptLock: () => ({ waitLock() {}, releaseLock() {} })
    },
    Utilities: { formatDate: () => '01/01/2027' },
    Session: { getScriptTimeZone: () => 'America/Vancouver' },
    naviDriveWithinRoot_: () => ({ id: 'doc' })
  };
  const source = fs.readFileSync(path.join(__dirname, '../apps-script/code.gs'), 'utf8');
  vm.runInNewContext(source, context);
  return { context, body };
}

test('migrates a legacy flat Doc and moves items into status sections with completion dates', () => {
  const { context, body } = createAppsScriptRuntime(['Prepare proposal', '[x] Old completed task']);
  const config = { sources: { todos: [{ id: 'personal', label: 'Personal', docId: 'doc' }] } };

  const paused = context.naviTodoSetStatus_(config, 'personal', 'Prepare proposal', 'paused');
  const completed = context.naviTodoSetStatus_(config, 'personal', 'Old completed task', 'completed');
  const data = context.naviTodoGetData_(config, 'personal').lists.personal;

  assert.equal(paused.status, 'paused');
  assert.equal(completed.status, 'completed');
  assert.equal(completed.completedAt, '01/01/2027');
  assert.deepEqual(Array.from(data.active, item => item.text), []);
  assert.deepEqual(Array.from(data.paused, item => item.text), ['Prepare proposal']);
  assert.equal(data.completed[0].text, 'Old completed task');
  assert.equal(data.completed[0].completedAt, '01/01/2027');
  assert.ok(body.children.some(element => element.text === 'Activas'));
  assert.ok(body.children.some(element => element.text === 'En pausa'));
  assert.ok(body.children.some(element => element.text === 'Completadas'));
});

test('adds new missions inside the active section', () => {
  const { context, body } = createAppsScriptRuntime([]);
  const config = { sources: { todos: [{ id: 'work', label: 'Work', docId: 'doc' }] } };

  const added = context.naviTodoAddItem_(config, 'work', 'Review roadmap');
  const data = context.naviTodoGetData_(config, 'work').lists.work;

  assert.equal(added.status, 'active');
  assert.deepEqual(Array.from(data.active, item => item.text), ['Review roadmap']);
  assert.equal(body.children.find(element => element.text === 'Review roadmap').type, 'LIST_ITEM');
});

test('formats chat task context without internal IDs and can limit it to Personal', () => {
  const { context } = createAppsScriptRuntime([]);
  const todoData = {
    meta: [
      { id: 'work', label: 'Trabajo' },
      { id: 'personal', label: 'Personal' }
    ],
    lists: {
      work: { active: [{ text: 'Write report' }] },
      personal: { active: [{ text: 'Call dentist' }] }
    }
  };

  const allLists = context.naviTodoChatContext_(todoData, false);
  const personalOnly = context.naviTodoChatContext_(todoData, true);

  assert.match(allLists, /Trabajo — Activas: Write report/);
  assert.doesNotMatch(allLists, /id=/);
  assert.equal(personalOnly, 'Personal — Activas: Call dentist | En pausa: ninguna | Completadas: ninguna');
  assert.match(context.naviTodoChatInstructions_(), /Nunca muestres IDs internos/);
  assert.match(context.naviWeeklySummaryInstructions_(), /fechas sin año/);
  assert.match(context.naviWeeklySummaryInstructions_(), /formato habitual de Navi/);
  assert.match(context.naviWeeklySummaryInstructions_(), /score actual\/meta/);
  assert.match(context.naviWeeklySummaryInstructions_(), /Omite los porcentajes/);
});
