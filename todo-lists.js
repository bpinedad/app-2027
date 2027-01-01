(function (root, factory) {
  const helpers = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = helpers;
  } else {
    root.App2027TodoLists = helpers;
  }
})(globalThis, function () {
  function orderTodoLists(items) {
    const priority = { personal: 0, work: 1 };
    return items.slice().sort((a, b) =>
      (priority[String(a.id || '').toLowerCase()] ?? 2) -
      (priority[String(b.id || '').toLowerCase()] ?? 2)
    );
  }

  function chooseTodoListId(currentId, items) {
    if (items.some(item => item.id === currentId)) return currentId;
    return items.find(item => item.id === 'personal')?.id || items[0]?.id || currentId;
  }

  function normalizeTodoSections(list) {
    const empty = { active: [], paused: [], completed: [] };
    if (Array.isArray(list)) {
      list.forEach(item => {
        const status = item.status || (item.done ? 'completed' : 'active');
        if (empty[status]) empty[status].push({ ...item, status });
      });
      return empty;
    }

    if (!list || typeof list !== 'object') return empty;
    Object.keys(empty).forEach(status => {
      if (Array.isArray(list[status])) {
        empty[status] = list[status].map(item => ({ ...item, status }));
      }
    });
    return empty;
  }

  return { orderTodoLists, chooseTodoListId, normalizeTodoSections };
});
