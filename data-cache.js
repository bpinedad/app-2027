(function (root, factory) {
  const cache = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = cache;
  } else {
    root.App2027DataCache = cache;
  }
})(globalThis, function () {
  function createDataCache(loader) {
    let value;
    let loaded = false;
    let pending = null;

    function load(refresh = false) {
      if (!refresh && loaded) return Promise.resolve(value);
      if (pending) return pending;

      pending = Promise.resolve()
        .then(loader)
        .then(result => {
          value = result;
          loaded = true;
          return result;
        })
        .finally(() => { pending = null; });
      return pending;
    }

    return {
      load,
      get loaded() { return loaded; }
    };
  }

  return { createDataCache };
});
