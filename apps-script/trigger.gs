/**
 * Reliable timers for two GitHub Actions bots (Google Apps Script, free in your own Google account).
 * GitHub's own schedules are only a wish: they ran hours late or not at all.
 *
 * 1. Splento Denmark watcher – starts watch.yml every 10 minutes (skips a turn if a check is still running).
 * 2. Flight Price Tracker – starts daily_tracker.yml at 09:00 Copenhagen time on the same days as its cron
 *    (cron every 4th day = day 1, 5, 9, 13, 17, 21, 25, 29). Checked every hour, so a failed start is retried.
 *    It passes only_if_due, and the workflow skips if a search already ran in the last 40 hours,
 *    so GitHub's late cron and this timer never both spend SearchApi searches.
 * GitHub's own schedules stay on as backups.
 *
 * Setup (script.google.com → New project → paste this file):
 *   Project Settings → Script properties:
 *     GITHUB_TOKEN = fine-grained token, repositories splento-job-alert + flight-tracker,
 *                    permission "Actions: Read and write"
 *   Then choose installTrigger in the editor → Run, and allow access.
 */

const OWNER = 'hagproductiondk-ops';
const SPLENTO = { repo: OWNER + '/splento-job-alert', workflow: 'watch.yml' };
const FLIGHTS = { repo: OWNER + '/flight-tracker', workflow: 'daily_tracker.yml' };
const EVERY_MINUTES = 10;   // Apps Script allows 1, 5, 10, 15 or 30
const FLIGHT_HOUR = 9;      // Copenhagen time
const TIMEZONE = 'Europe/Copenhagen';

function installTrigger() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('startCheck').timeBased().everyMinutes(EVERY_MINUTES).create();
  ScriptApp.newTrigger('startFlights').timeBased().everyHours(1).create();
  startCheck();
  startFlights();
}

function startCheck() {
  if (githubBusy_(SPLENTO)) {
    console.log('A check is already queued or running – skipping this turn.');
    return;
  }
  dispatch_(SPLENTO);
  console.log('Started Splento check.');
}

function startFlights() {
  const now = new Date();
  const day = Number(Utilities.formatDate(now, TIMEZONE, 'd'));
  const hour = Number(Utilities.formatDate(now, TIMEZONE, 'H'));
  const today = Utilities.formatDate(now, TIMEZONE, 'yyyy-MM-dd');
  const props = PropertiesService.getScriptProperties();
  if (day % 4 !== 1 || hour < FLIGHT_HOUR) return;                 // not a due day, or too early
  if (props.getProperty('FLIGHTS_STARTED') === today) return;      // already started today
  dispatch_(FLIGHTS, { only_if_due: 'true' });                      // throws on failure → retried next hour
  props.setProperty('FLIGHTS_STARTED', today);
  console.log('Started flight tracker for ' + today + '.');
}

function dispatch_(target, inputs) {
  const body = { ref: 'main' };
  if (inputs) body.inputs = inputs;
  github_('post', `/repos/${target.repo}/actions/workflows/${target.workflow}/dispatches`, body);
}

function githubBusy_(target) {
  for (const status of ['queued', 'in_progress']) {
    const runs = github_('get', `/repos/${target.repo}/actions/workflows/${target.workflow}/runs?status=${status}&per_page=1`);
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
