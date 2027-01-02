# Navi Apps Script backend

This directory contains the Google Apps Script Web App backend for the Navi PWA. It calls Groq for chat and executes authorized Google Drive tools as the deploying Google account, restricted to the configured `2027` folder. The Groq key is submitted once over HTTPS and stored in Apps Script Script Properties; the backend never returns the key to the PWA.

Chat requests are optimized to include only relevant Drive tools and task/status data, at most four short history messages, bounded tool results, and 512 output tokens per completion. Navi can automatically perform up to eight sequential tool actions and continue truncated replies, with a ten-turn and 4.5-minute ceiling. When Groq returns HTTP 429, Navi waits for the provider's retry delay (up to 30 seconds) and retries twice. These safeguards reduce interruptions but cannot bypass Groq's model or rate limits.

## Capabilities

- PWA actions: `ping`, `getSettings`, `saveSettings`, `saveGroqKey`, `status`, `logHabit`, `todos`, and `chat`.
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
| `AI_API_KEY` | Your Groq API key |

Do not put these values in source code or commit them. You can set or replace `AI_API_KEY` in Script Properties, or enter it under **Navi Settings → Clave API de Groq**; Navi sends it over HTTPS and the backend stores it only in Script Properties. The default model is `openai/gpt-oss-120b`; the model can be changed in the advanced app config under `ai.model`. Run `naviInitializeWorkspace()` from the Apps Script editor. Review the requested permissions and authorize them. It creates the data workbook and task Docs inside `2027` if matching files do not already exist; existing matching files are reused.

The manifest requests broad Drive, Docs, and Sheets OAuth scopes. Google does not offer an OAuth scope limited to one folder. The backend enforces the `2027` root for every Drive, Docs, and Sheets file operation, and refuses moves outside that folder. Keep the Web App's `APP_TOKEN` private. Destructive or sharing actions still require in-chat confirmation.

### 4. Connect the PWA

In Navi **Settings**, enter:

- **Apps Script URL**: the `/exec` Web App URL from `clasp deployments`.
- **Personal security token**: the `APP_TOKEN` script property.

Choose **Test connection**, then **Save and sync**. In Navi Settings, enter your Groq key and choose **Guardar clave en Apps Script**; verify the success message before chatting. Chat text, recent conversation history, and only the tool schemas needed for the request are sent from Apps Script to Groq. Keep the Groq key private; replace it through the same settings field or Script Properties. Groq free-tier use is subject to its current per-model token and request limits.

The backend uses the fixed Groq chat-completions endpoint and removes any legacy custom provider URL from `APP_CONFIG_JSON`.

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
