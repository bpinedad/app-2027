(function (root, factory) {
  const actions = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = actions;
  } else {
    root.App2027SettingsActions = actions;
  }
})(globalThis, function () {
  async function runSettingsPull({ silent, saveLocal, load }) {
    if (!silent) await saveLocal();
    return load();
  }

  return { runSettingsPull };
});
