const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { resolve } = require('node:path');
const { after, before, test } = require('node:test');
const { extensionDir, launchBrowser, openApplication, workdayUrl } = require('./fixtures/workday.cjs');

const popupUrl = 'https://workday-popup.test/popup.html';
const popupAssets = {
  '/popup.html': 'text/html',
  '/popup.css': 'text/css',
  '/popup.js': 'text/javascript',
  '/core.js': 'text/javascript',
  '/icon.png': 'image/png',
};
let browser;

before(async () => {
  browser = await launchBrowser();
});

after(async () => {
  await browser?.close();
});

async function openPopup(t, { storage = {}, activeUrl = workdayUrl, applicationOptions = {} } = {}) {
  const applicationPage = await browser.newPage();
  const popup = await browser.newPage({ viewport: { width: 360, height: 540 } });
  t.after(() => Promise.all([popup.close(), applicationPage.close()]));
  await openApplication(applicationPage, applicationOptions);
  await applicationPage.evaluate(() => {
    window.chrome ??= {};
    window.chrome.runtime = {
      id: 'workday-popup-fixture',
      onMessage: {
        addListener(listener) {
          window.fixtureContentListener = listener;
        },
      },
    };
  });

  const mock = {
    storage: structuredClone(storage),
    injectionCount: 0,
    pageErrors: [],
  };
  popup.setDefaultTimeout(7000);
  popup.on('pageerror', (error) => mock.pageErrors.push(error.message));
  await popup.route('https://workday-popup.test/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    if (!Object.hasOwn(popupAssets, pathname)) {
      await route.fulfill({ status: 404 });
      return;
    }
    const body = await readFile(resolve(extensionDir, pathname.slice(1)));
    await route.fulfill({ contentType: popupAssets[pathname], body });
  });
  await popup.exposeFunction('fixtureExtensionApi', async (method, payload) => {
    switch (method) {
      case 'storage.get':
        return Object.hasOwn(mock.storage, payload) ? { [payload]: mock.storage[payload] } : {};
      case 'storage.set':
        Object.assign(mock.storage, structuredClone(payload));
        return;
      case 'tabs.query':
        assert.deepEqual(payload, { active: true, currentWindow: true });
        return [{ id: 42, url: activeUrl }];
      case 'scripting.executeScript':
        assert.equal(payload.target.tabId, 42);
        assert.deepEqual(payload.files, ['core.js', 'content.js']);
        for (const file of payload.files) {
          await applicationPage.addScriptTag({ path: resolve(extensionDir, file) });
        }
        mock.injectionCount++;
        return;
      case 'tabs.sendMessage':
        assert.equal(payload.tabId, 42);
        assert.equal(payload.options.frameId, 0);
        return applicationPage.evaluate((request) => {
          if (!window.fixtureContentListener) throw new Error('Could not establish connection.');
          let response;
          const sender = { id: window.chrome.runtime.id };
          window.fixtureContentListener(request, sender, (value) => { response = value; });
          return response;
        }, payload.request);
      default:
        throw new Error('Unexpected Chrome API call: ' + method);
    }
  });
  await popup.addInitScript(() => {
    window.chrome ??= {};
    const call = window.fixtureExtensionApi;
    window.chrome.storage = {
      local: {
        get: (key) => call('storage.get', key),
        set: (value) => call('storage.set', value),
      },
    };
    window.chrome.tabs = {
      query: (query) => call('tabs.query', query),
      sendMessage: (tabId, request, options) => call('tabs.sendMessage', { tabId, request, options }),
    };
    window.chrome.scripting = { executeScript: (options) => call('scripting.executeScript', options) };
  });
  await popup.goto(popupUrl);
  return { applicationPage, mock, popup };
}

test('loads saved Workday profiles from legacy Chrome storage and persists profile switching', async (t) => {
  const profiles = [
    { id: 'backend-v1', name: 'Backend', skills: 'Java\nPostgreSQL' },
    { id: 'frontend-v1', name: 'Frontend', skills: 'React.js\nJavaScript\nGit' },
  ];
  const { mock, popup } = await openPopup(t, {
    storage: {
      workdaySkillProfiles: { activeId: 'frontend-v1', profiles },
      otherSetting: true,
    },
  });
  await popup.getByText('3 skills', { exact: true }).waitFor();
  assert.equal(await popup.getByLabel('Profile name').inputValue(), 'Frontend');
  assert.equal(await popup.getByLabel('Skills', { exact: true }).inputValue(), profiles[1].skills);

  await popup.getByLabel('Profile', { exact: true }).selectOption('backend-v1');
  await popup.getByText('2 skills', { exact: true }).waitFor();
  assert.equal(await popup.getByLabel('Skills', { exact: true }).inputValue(), profiles[0].skills);
  assert.deepEqual(mock.storage, {
    workdaySkillProfiles: { activeId: 'backend-v1', profiles },
    otherSetting: true,
  });
  await popup.reload();
  await popup.getByText('2 skills', { exact: true }).waitFor();
  assert.equal(await popup.getByLabel('Profile name').inputValue(), 'Backend');
  assert.equal(mock.injectionCount, 0);
  assert.deepEqual(mock.pageErrors, []);
});

test('creates, restores, and deletes a Workday skills profile using local storage', async (t) => {
  const { mock, popup } = await openPopup(t);
  await popup.getByText('19 skills', { exact: true }).waitFor();
  await popup.getByRole('button', { name: 'New', exact: true }).click();
  await popup.getByLabel('Profile name').fill('Java Backend');
  await popup.getByLabel('Skills', { exact: true }).fill('Java, Docker, JavaScript, java');
  await popup.getByText('3 skills', { exact: true }).waitFor();
  await popup.getByRole('button', { name: 'Save profile' }).click();
  await popup.getByText('Profile saved.').waitFor();

  await popup.reload();
  await popup.getByText('3 skills', { exact: true }).waitFor();
  assert.equal(await popup.getByLabel('Profile name').inputValue(), 'Java Backend');
  assert.equal(await popup.getByLabel('Skills', { exact: true }).inputValue(), 'Java\nDocker\nJavaScript');

  await popup.getByRole('button', { name: 'Delete profile' }).click();
  await popup.getByText('Profile deleted.').waitFor();
  await popup.getByText('19 skills', { exact: true }).waitFor();
  assert.equal(mock.storage.workdaySkillProfiles.profiles.length, 1);
  assert.deepEqual(mock.pageErrors, []);
});

test('resumes a Workday batch report after opening the popup again and can stop a later run', async (t) => {
  const { applicationPage, mock, popup } = await openPopup(t, {
    applicationOptions: { holdQueries: ['Java', 'Git'] },
  });
  await popup.getByLabel('Skills', { exact: true }).fill('Java\nDocker\nJavaScript');
  await popup.getByRole('button', { name: 'Fill skills' }).click();
  await applicationPage.waitForFunction(() => window.fixtureApplication.lookups.includes('Java'));
  await popup.reload();
  await popup.getByRole('button', { name: 'Stop', exact: true }).waitFor();
  await applicationPage.evaluate(() => window.fixtureReleaseQuery());
  await popup.getByText('Finished. Review the selections in Workday.').waitFor();
  await popup.getByText('Added (2)', { exact: true }).click();
  await popup.getByText('Already selected (1)', { exact: true }).waitFor();
  assert.equal(mock.injectionCount, 1);
  assert.deepEqual(await applicationPage.evaluate(() => window.fixtureApplication.selected), [
    'Docker', 'Java', 'JavaScript',
  ]);

  await popup.getByLabel('Skills', { exact: true }).fill('Git');
  await popup.getByRole('button', { name: 'Fill skills' }).click();
  await applicationPage.waitForFunction(() => window.fixtureApplication.lookups.includes('Git'));
  await popup.getByRole('button', { name: 'Stop', exact: true }).click();
  await popup.getByText('Stopped after 0 of 1 skills.').waitFor();
  const application = await applicationPage.evaluate(() => window.fixtureApplication);
  assert.deepEqual(application.clicks, ['Java', 'JavaScript']);
  assert.equal(application.submissions, 0);
  assert.equal(mock.injectionCount, 2);
  assert.deepEqual(mock.pageErrors, []);
});

test('does not enable the Workday popup on a lookalike host', async (t) => {
  const { mock, popup } = await openPopup(t, { activeUrl: 'https://notmyworkdayjobs.com/' });
  await popup.getByText('Open a job application on a supported Workday site.').waitFor();
  assert.ok(await popup.getByRole('button', { name: 'Fill skills' }).isDisabled());
  assert.equal(mock.injectionCount, 0);
  assert.deepEqual(mock.pageErrors, []);
});
