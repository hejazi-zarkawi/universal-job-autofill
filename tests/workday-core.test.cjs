const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { after, before, test } = require('node:test');
const { defaultSkills, extensionDir, launchBrowser, openApplication, userscriptPath } =
  require('./fixtures/workday.cjs');

let browser;

before(async () => {
  browser = await launchBrowser();
});

after(async () => {
  await browser?.close();
});

async function fixturePage(t, options) {
  const page = await browser.newPage();
  t.after(() => page.close());
  await openApplication(page, options);
  return page;
}

async function runnerPage(t, options) {
  const page = await fixturePage(t, options);
  await page.addScriptTag({ path: resolve(extensionDir, 'core.js') });
  await page.evaluate(() => {
    window.fixtureRunner = WorkdaySkills.createRunner();
  });
  return page;
}

async function run(page, skills) {
  await page.evaluate((requested) => window.fixtureRunner.start(requested), skills);
  await page.waitForFunction(() => window.fixtureRunner.getState().phase !== 'running');
  return page.evaluate(() => ({
    state: window.fixtureRunner.getState(),
    application: window.fixtureApplication,
  }));
}

test('adds and confirms default Workday skills without submitting the application', async (t) => {
  const page = await runnerPage(t, { unrelated: true });
  assert.deepEqual(await page.evaluate(() => WorkdaySkills.defaultSkills), defaultSkills);

  const { state, application } = await run(page, [...defaultSkills, 'Navigation Builder']);

  const added = defaultSkills.filter((skill) => skill !== 'Docker');
  const chosen = added.map((skill) => skill === 'React.js' ? 'React' : skill);
  assert.equal(state.phase, 'done');
  assert.deepEqual(state.results, {
    added,
    existing: ['Docker'],
    unmatched: ['Navigation Builder'],
    unconfirmed: [],
  });
  assert.deepEqual(application.selected, ['Docker', ...chosen]);
  assert.deepEqual(application.clicks, chosen);
  assert.deepEqual(application.lookups.filter((name) => name.startsWith('React')), ['React.js', 'React']);
  assert.equal(await page.locator('#other').inputValue(), '');
  assert.equal(application.submissions, 0);
});

test('uses an expanded, focused Workday field with a detached suggestion list', async (t) => {
  const page = await runnerPage(t, { portal: true });
  const { state, application } = await run(page, ['Java']);

  assert.deepEqual(state.results.added, ['Java']);
  assert.deepEqual(application.selected, ['Docker', 'Java']);
  assert.deepEqual(application.clicks, ['Java']);
});

test('matches documented Workday catalog aliases without selecting JavaScript for Java', async (t) => {
  const page = await runnerPage(t, { catalog: ['JavaScript', 'Java (Programming Language)', 'PostgreSQL Database'] });
  const { state, application } = await run(page, ['Java', 'PostgreSQL']);

  assert.deepEqual(state.results.added, ['Java', 'PostgreSQL']);
  assert.deepEqual(application.clicks, ['Java (Programming Language)', 'PostgreSQL Database']);
  assert.equal(application.submissions, 0);
});

test('skips already-selected skills and aliases on a repeated run', async (t) => {
  const page = await runnerPage(t);
  await run(page, ['Java', 'React']);
  const { state, application } = await run(page, ['Java', 'Docker', 'ReactJS']);

  assert.deepEqual(state.results.existing, ['Java', 'Docker', 'ReactJS']);
  assert.deepEqual(state.results.added, []);
  assert.deepEqual(application.clicks, ['Java', 'React']);
  assert.deepEqual(application.lookups, ['Java', 'React']);
  assert.deepEqual(application.selected, ['Docker', 'Java', 'React']);
});

test('leaves ambiguous Workday suggestions untouched', async (t) => {
  const page = await runnerPage(t, { ambiguous: true });
  const { state, application } = await run(page, ['Java']);

  assert.equal(state.phase, 'done');
  assert.deepEqual(state.results.unmatched, ['Java']);
  assert.deepEqual(application.clicks, []);
});

for (const [description, options] of [
  ['a missing Skills field', { noField: true }],
  ['ambiguous Skills fields', { duplicateFields: true }],
]) {
  test('refuses to fill with ' + description, async (t) => {
    const page = await runnerPage(t, options);
    const { state, application } = await run(page, ['Java']);

    assert.equal(state.phase, 'error');
    assert.match(state.message, /one editable Skills field/);
    assert.deepEqual(application.lookups, []);
    assert.deepEqual(application.clicks, []);
  });
}

test('stops the batch on an unconfirmed selection without marking it added', async (t) => {
  const page = await runnerPage(t, { unconfirmed: true });
  const { state, application } = await run(page, ['Java', 'JavaScript']);

  assert.equal(state.phase, 'error');
  assert.deepEqual(state.results.unconfirmed, ['Java']);
  assert.deepEqual(state.results.added, []);
  assert.deepEqual(application.lookups, ['Java']);
  assert.deepEqual(application.clicks, ['Java']);
  assert.deepEqual(application.selected, ['Docker']);
});

test('cancels a pending lookup and clears its search without selecting a skill', async (t) => {
  const page = await runnerPage(t, { holdQueries: ['Java'] });
  await page.evaluate(() => window.fixtureRunner.start(['Java', 'Git']));
  await page.waitForFunction(() => window.fixtureApplication.lookups.includes('Java'));
  await page.evaluate(() => window.fixtureRunner.stop());
  await page.waitForFunction(() => window.fixtureRunner.getState().phase === 'stopped');

  const application = await page.evaluate(() => window.fixtureApplication);
  assert.deepEqual(application.lookups, ['Java']);
  assert.deepEqual(application.clicks, []);
  assert.equal(await page.locator('#search').inputValue(), '');
  assert.equal(application.submissions, 0);
});

test('packaged Tampermonkey panel reads and saves its legacy draft and reports results', async (t) => {
  const page = await fixturePage(t);
  await page.evaluate(() => {
    window.fixtureGmStorage = { 'workday-skills-draft': 'JavaScript\nDocker' };
    window.GM_getValue = (key, fallback) => window.fixtureGmStorage[key] ?? fallback;
    window.GM_setValue = (key, value) => { window.fixtureGmStorage[key] = value; };
    window.GM_registerMenuCommand = (name, callback) => { window.fixtureGmMenu = { name, callback }; };
    const attach = Element.prototype.attachShadow;
    // Let browser locators inspect the fixture's userscript panel.
    Element.prototype.attachShadow = function (options) {
      return attach.call(this, { ...options, mode: 'open' });
    };
  });
  await page.addScriptTag({ path: userscriptPath });
  assert.equal(await page.evaluate(() => window.fixtureGmMenu.name), 'Open Workday Skills Autofill');
  await page.evaluate(() => window.fixtureGmMenu.callback());
  const input = page.getByLabel('Skills, one per line');
  assert.equal(await input.inputValue(), 'JavaScript\nDocker');

  await input.fill('Java\n Docker\njava');
  await page.getByRole('button', { name: 'Fill skills' }).click();
  await page.getByText('Added (1) — Java').waitFor();
  await page.getByText('Already selected (1) — Docker').waitFor();

  const { storage, application } = await page.evaluate(() => ({
    storage: window.fixtureGmStorage,
    application: window.fixtureApplication,
  }));
  assert.deepEqual(storage, { 'workday-skills-draft': 'Java\n Docker\njava' });
  assert.deepEqual(application.clicks, ['Java']);
  assert.deepEqual(application.selected, ['Docker', 'Java']);
  assert.equal(application.submissions, 0);
});
