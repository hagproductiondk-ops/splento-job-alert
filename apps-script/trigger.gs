/**
 * Splento Denmark watcher – reliable 10-minute timer (Google Apps Script, free in your own Google account).
 *
 * GitHub's own "every 10 minutes" schedule is only a wish: in practice it ran every 6–13 hours.
 * This script starts watch.yml itself every 10 minutes. GitHub's schedule stays as a backup.
 * If a check is already queued or running, it skips that turn.
 *
 * Setup (script.google.com → New project → paste this file):
 *   Project Settings → Script properties:
 *     GITHUB_TOKEN = fine-grained token, repository splento-job-alert only, permission "Actions: Read and write"
 *   Then choose installTrigger in the editor → Run, and allow access.
 */

const REPO = 'hagproductiondk-ops/splento-job-alert';
const WORKFLOW = 'watch.yml';
const EVERY_MINUTES = 10;   // Apps Script allows 1, 5, 10, 15 or 30

function installTrigger() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('startCheck').timeBased().everyMinutes(EVERY_MINUTES).create();
  startCheck();
}

function startCheck() {
  if (githubBusy_()) {
    console.log('A check is already queued or running – skipping this turn.');
    return;
  }
  github_('post', `/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, { ref: 'main' });
  console.log('Started Splento check.');
}

function githubBusy_() {
  for (const status of ['queued', 'in_progress']) {
    const runs = github_('get', `/repos/${REPO}/actions/workflows/${WORKFLOW}/runs?status=${status}&per_page=1`);
    // count the runs actually returned: GitHub's total_count can stay stuck above 0 with an empty list
    if ((runs.workflow_runs || []).length > 0) return true;
  }
  return false;
}

function github_(method, path, body) {
  const token = PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN');
  if (!token) throw new Error('Script property GITHUB_TOKEN is missing (Project Settings → Script properties).');
  const options = {
    method: method,
    contentType: 'application/json',
    payload: body ? JSON.stringify(body) : undefined,
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' },
    muteHttpExceptions: true,
  };
  let response;
  for (let attempt = 1; ; attempt++) {
    try {
      response = UrlFetchApp.fetch('https://api.github.com' + path, options);
      if (response.getResponseCode() < 500 || attempt >= 3) break;
    } catch (e) {               // e.g. "Address unavailable" – a passing network hiccup on Google's side
      if (attempt >= 3) throw e;
    }
    Utilities.sleep(5000 * attempt);
  }
  const code = response.getResponseCode();
  if (code >= 300) throw new Error(`GitHub ${method.toUpperCase()} ${path}: HTTP ${code} ${response.getContentText().slice(0, 200)}`);
  return code === 204 ? {} : JSON.parse(response.getContentText());
}
