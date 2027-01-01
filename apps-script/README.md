# Apps Script setup and automatic deployment

## Important current state

`apps-script/code.gs` is the Navi mission module, not a complete replacement for the Apps Script backend. Do not run `clasp push` from this folder until the full live backend and its `appsscript.json` are also in the repo; otherwise the Web App could lose its existing endpoints.

## One-time setup on your laptop

1. In the Apps Script project, open **Project Settings** and copy the **Script ID**. Confirm the project contains the current working backend and that its `APP_TOKEN` and `GROQ_API_KEY` are stored in Script Properties.
2. Enable the Apps Script API in the account's Apps Script settings. In the Apps Script editor's project settings, enable showing the `appsscript.json` manifest.
3. Install and authorize `clasp`:

   ```sh
   npm install --global @google/clasp
   clasp login
   ```

   Sign in as the Google account that can edit and deploy this script.
4. Clone the live project into a temporary empty directory:

   ```sh
   mkdir gas-project-export
   cd gas-project-export
   clasp clone YOUR_SCRIPT_ID
   ```

5. Copy the complete cloned project—every `.gs`/HTML file, `.clasp.json`, and `appsscript.json`—into this repo's `apps-script/` directory. Keep the live backend; rename this repo's mission module to `todo-sections.gs` so both files can be included. Integrate the route/chat changes below. Review the diff carefully; never copy `.clasprc.json` or tokens into the repo.
6. From `apps-script/`, run the tests from the repo root, then do the initial sync:

   ```sh
   cd ../
   npm test
   cd apps-script
   clasp push --force
   clasp deployments
   ```

7. Record the existing Web App deployment ID from `clasp deployments`. Update that deployment rather than creating a new one, so the app's endpoint URL remains stable:

   ```sh
   clasp deploy --deploymentId YOUR_DEPLOYMENT_ID --description "Initial repo sync"
   ```

   Re-authorize Docs/Drive scopes if Google prompts you, then test the app's existing `ping`, status, and todos actions.

## Connect the mission module

- In `doPost`, before its current action switch, add:

  ```js
  const todoResult = naviTodoAction_(cfg, action, body);
  if (todoResult.handled) return json_({ ok: true, data: todoResult.data });
  ```

- Route the existing `todos` GET handler to `naviTodoGetData_(cfg, p.list || 'all')`.
- In `handleChat_`, use `naviTodoGetData_(cfg, 'all')`, format task context with `naviTodoChatContext_(todos)`, and append both `naviTodoChatInstructions_()` and `naviWeeklySummaryInstructions_()` to the system instructions. Replace any context that prints `(id="work")` or `(id="personal")`; those are internal IDs and should never be sent as user-facing content.
- Route chat actions `add_todo`, `set_todo_status`, and `delete_todo` through `naviTodoChatAction_(cfg, act)`.

`naviWeeklySummaryInstructions_()` asks Navi to omit the year from dates, use a single compact **Categoría | Hecho/meta** table, and add one or two brief weekly suggestions grounded in the data.

## Automate future deploys from `main`

Once the whole live project is committed under `apps-script/` and the initial sync works:

1. Add a GitHub Actions **secret** named `CLASPRC_JSON` containing the contents of your laptop's `~/.clasprc.json`. Use a dedicated Google account with only the access needed to edit/deploy this script. Never commit this file.
2. Add a GitHub Actions **variable** named `SCRIPT_DEPLOYMENT_ID` with the existing Web App deployment ID. `.clasp.json` (with the Script ID and `rootDir`) belongs in the repo; it is not an auth credential.
3. Add a workflow that runs `npm test`, installs a pinned `@google/clasp` version, writes `CLASPRC_JSON` to `$HOME/.clasprc.json`, then runs `clasp push --force` and `clasp deploy --deploymentId "$SCRIPT_DEPLOYMENT_ID" --description "main $GITHUB_SHA"`. Trigger it only for merges to `main` that change `apps-script/**`.
4. Protect `main` with pull-request review. After that, the repo is canonical: merge code changes to `main`; Actions syncs them to Apps Script and updates the same Web App URL. Avoid editing code in the Apps Script web editor, because those edits would not be in the repo and the next push would overwrite them.

The workflow is intentionally not enabled yet: the repo still needs the full live backend before it is safe to publish automatically.
