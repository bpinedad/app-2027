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

  return { orderTodoLists, chooseTodoListId };
});
