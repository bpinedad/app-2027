# Navi Apps Script backend

This directory contains the Google Apps Script Web App backend for the Navi PWA. It provides task/status context and executes authorized Google Drive tools as the deploying Google account, restricted to the configured `2027` folder. Chat inference runs locally in the PWA with WebLLM; this backend does not call an AI provider.

The mobile model does not use WebLLM's native function-calling API or grammar-constrained output. The PWA prompts it for one structured JSON tool call at a time, validates it against the available tool catalog, and the backend independently enforces its allowlist.

Navi uses Llama 3.2 1B with a 2048-token context to reduce WebGPU memory use on iPhone. When switching down from Hermes 3 3B, the old cached model is removed to free storage. WebLLM caches the active model's downloaded weights for later launches, but iOS releases the in-memory WebGPU engine when it closes the PWA, so the engine must initialize again on the next launch.

## Capabilities

- PWA actions: `ping`, `getSettings`, `saveSettings`, `status`, `logHabit`, `todos`, `chatContext`, `chatTool`, `chatPending`, and `chatConfirmation`.
- Chat tools to search/read files, create Docs/Sheets/folders, move files within `2027`, edit Docs with native Docs API batch requests, edit Sheets with native Sheets API batch requests or A1 values, and list/create/update Drive comments.
- Delete-to-trash, comment deletion, and sharing are held until the user enters the exact confirmation `CONFIRMO`; `CANCELAR` discards the pending operation.
- `naviInitializeWorkspace()` creates or reuses the `Navi 2027 Data`, `Navi Work Tasks`, and `Navi Personal Tasks` files in the configured folder, then saves their IDs in the script's `APP_CONFIG_JSON`.
- Weekly and monthly status are backed by the `Activity Log` and `Categories` tabs.

The Docs and Sheets batch tools accept native Google API request objects. This allows formatting, cell colors, formulas, tables, text, paragraph styles, sheet operations, and other API-supported edits without adding a new Apps Script function for each request.

## One-time setup

### 1. Create the Google project

1. Create a new Apps Script project at [script.google.com](https://script.google.com), using the Google account that owns or can edit the `2027` folder.
2. In the project settings, enable the `appsscript.json` manifest.
3. In the Google Cloud project linked to Apps Script, enable the **Google Drive API**, **Google Docs API**, and **Google Sheets API**. The script uses `UrlFetchApp` with Google's REST APIs rather than advanced-service imports.
4. In Drive, open the target `2027` folder and copy its folder ID from the URL.

### 2. Push this source to the new project

Install and authorize clasp:

```sh
npm install --global @google/clasp
clasp login
```

From this directory, create `.clasp.json` locally:

```json
{
  "scriptId": "YOUR_APPS_SCRIPT_ID",
  "rootDir": "."
}
```

Then sync and create the first Web App deployment:

```sh
clasp push --force
clasp deploy --description "Navi backend initial deployment"
clasp deployments
```

`clasp push --force` replaces the source in the new project, so use a new/empty project, not a live project containing an existing backend. `.clasp.json` contains the project ID, not an authentication credential. Never copy `~/.clasprc.json` into this repo.

### 3. Add script properties and authorize Google

In Apps Script, open **Project Settings → Script Properties** and add:

| Property | Value |
| --- | --- |
| `APP_TOKEN` | A private random token; generate locally with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `NAVI_DRIVE_ROOT_ID` | The folder ID copied from the `2027` folder URL |

Do not put either value in source code or commit them. Run `naviInitializeWorkspace()` from the Apps Script editor. Review the requested permissions and authorize them. It creates the data workbook and task Docs inside `2027` if matching files do not already exist; existing matching files are reused.

The manifest requests broad Drive, Docs, and Sheets OAuth scopes. Google does not offer an OAuth scope limited to one folder. The backend enforces the `2027` root for every Drive, Docs, and Sheets file operation, and refuses moves outside that folder. Keep the Web App's `APP_TOKEN` private. Destructive or sharing actions still require in-chat confirmation.

### 4. Connect the PWA

In Navi **Settings**, enter:

- **Apps Script URL**: the `/exec` Web App URL from `clasp deployments`.
- **Personal security token**: the `APP_TOKEN` script property.

Choose **Test connection**, then **Save and sync**. In Navi Settings, choose **Descargar / cargar IA local** or send a chat message to initialize the local model. The first use downloads the pinned WebLLM engine and model weights; the download is large, so use Wi-Fi and ensure sufficient free storage. WebGPU and an Internet connection are required for that download. Chat inference runs in the browser and chat text is not sent to Apps Script or an AI API. The backend receives only `CONFIRMO`/`CANCELAR` responses, context requests, and the arguments/results needed for Drive tools; those actions require an Internet connection.

When the updated backend reads its settings, it removes the legacy `AI_API_KEY` Script Property and drops saved provider/model fields from `APP_CONFIG_JSON`.

## Weekly data format

`Navi 2027 Data` contains:

- `Activity Log`: `Date | Category | Note | Created At`; at most one point per category/day, with additional notes appended to that day's entry.
- `Categories`: `Category | Weekly Goal | Color`; seeded with Dieta 5, Ejercicio 5, Música 3, Gaming 3, Crecimiento 2, Social 2. Edit goals/colors in this sheet.

The weekly/monthly PWA summaries read these tabs. The two task Docs are initialized with active, paused, and completed sections.

## Publish future repo changes automatically

The workflow in `.github/workflows/deploy-apps-script.yml` runs on pushes to `main` that change `apps-script/**`. It runs `npm test`, pushes the source, and updates the existing Web App deployment so its URL stays the same. It can also be started manually from the Actions tab on `main`.

In the repository's **Settings → Secrets and variables → Actions**, configure:

- Secret `CLASPRC_JSON`: the contents of the authorized clasp credentials file. This contains a refresh token; treat it like a password and do not commit or print it.
- Variable `SCRIPT_ID`: the Apps Script project ID.
- Variable `SCRIPT_DEPLOYMENT_ID`: the Web App deployment ID created for Navi.

The workflow does not run until those values are configured and the workflow is on `main`. It redeploys only after tests pass. Script Properties such as `APP_TOKEN` and `NAVI_DRIVE_ROOT_ID` remain in Apps Script and are not overwritten by source updates.
