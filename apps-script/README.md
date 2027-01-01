# Apps Script mission backend

`code.gs` contains the Drive/Google Docs implementation for the Personal and Work mission lists. Each document has three sections: **Activas**, **En pausa**, and **Completadas**. Existing flat lists are interpreted as active; their headings are added on the first write. Completed items are stored with a completion date.

## Connect it to the existing backend

The full backend currently lives in the user's Apps Script project, not in this repository. Add this file's contents there as a new `.gs` file, then make these small changes to the existing entry points:

1. In `doGet`, route the `todos` action to `naviTodoGetData_(cfg, p.list || 'all')`.
2. Before the existing `doPost` switch, add:

   ```js
   const todoResult = naviTodoAction_(cfg, action, body);
   if (todoResult.handled) return json_({ ok: true, data: todoResult.data });
   ```

3. In `handleChat_`, load todos with `naviTodoGetData_(cfg, 'all')` and include all three sections in the prompt context. Route `add_todo`, `set_todo_status`, and `delete_todo` model actions through `naviTodoChatAction_(cfg, act)`.

Keep the existing `cfg.sources.todos` entries and their Google Docs IDs; no IDs or credentials belong in this module.

## Deploy

After adding the file and routing changes, authorize the Docs access if prompted, then edit the existing Web App deployment and publish a new version. The app's current endpoint URL and token can remain unchanged. This repository cannot publish to the user's Apps Script project without its project access and deployment authorization.
