import assert from "node:assert/strict";
import test from "node:test";
import {
  checkForUpdate, newerVersion, RELEASES_URL, setUpdateEnabled, UPDATE_KEY,
} from "../extension/updates/release-check.mjs";

function fixture(preferences = {}) {
  let data = { [UPDATE_KEY]: preferences };
  const requests = [];
  return {
    storage: {
      get: async (key) => ({ [key]: data[key] }),
      set: async (write) => { data = { ...data, ...write }; },
    },
    requests,
    fetchRelease: async (url, options) => {
      requests.push([url, options]);
      return new Response(JSON.stringify({
        tag_name: "v2.10.0", draft: false, prerelease: false,
        html_url: "https://untrusted.example.com/download", body: "New release notes",
      }));
    },
  };
}

test("compares stable release numbers numerically and rejects unexpected versions", () => {
  assert.equal(newerVersion("2.9.1", "2.10.0"), true);
  assert.equal(newerVersion("2.10.0", "2.9.1"), false);
  assert.equal(newerVersion("2.10.0", "2.10.0"), false);
  assert.equal(newerVersion("2.9.0", "2.10.0-beta.1"), false);
  assert.equal(newerVersion("2.9.0", "2.65536.0"), false);
});

test("checks stay off by default and manual checks require permission", async () => {
  const settings = fixture();
  const options = { ...settings, installed: "2.0.0", hasPermission: () => false };
  assert.deepEqual(await checkForUpdate(options), { status: "off", update: null });
  assert.deepEqual(await checkForUpdate({ ...options, manual: true }), { status: "permission", update: null });
  assert.equal(settings.requests.length, 0);
});

test("fetches only public GitHub release metadata and ignores the supplied link", async () => {
  const settings = fixture();
  const result = await checkForUpdate({ ...settings, manual: true, installed: "2.0.0", hasPermission: () => true });
  assert.deepEqual(result, { status: "current", update: {
    version: "2.10.0", notes: "New release notes", url: RELEASES_URL + "/tag/v2.10.0",
  } });
  const [[url, options]] = settings.requests;
  assert.equal(url, "https://api.github.com/repos/hejazi-zarkawi/universal-job-autofill/releases/latest");
  assert.equal(options.credentials, "omit");
  assert.equal(options.referrerPolicy, "no-referrer");
  assert.equal(options.body, undefined);
  assert.deepEqual(options.headers, { Accept: "application/vnd.github+json" });
});

test("checks an opted-in browser at most daily and clears notice after installing the update", async () => {
  const settings = fixture();
  const options = { ...settings, installed: "2.0.0", hasPermission: () => true, now: 1000 };
  await setUpdateEnabled(true, settings.storage);
  assert.ok((await checkForUpdate(options)).update);
  assert.ok((await checkForUpdate({ ...options, now: 2000 })).update);
  assert.equal((await checkForUpdate({ ...options, now: 2000, installed: "2.10.0" })).update, null);
  assert.equal(settings.requests.length, 1);
  await setUpdateEnabled(false, settings.storage);
  assert.equal((await checkForUpdate(options)).status, "off");
});

test("ignores draft and prerelease responses and handles an empty release history", async () => {
  const { storage } = fixture();
  const options = { storage, manual: true, installed: "2.0.0", hasPermission: () => true };
  for (const data of [
    { tag_name: "v9.0.0", draft: true, prerelease: false },
    { tag_name: "v9.0.0", draft: false, prerelease: true },
    { tag_name: "v9.0.0-beta.1", draft: false, prerelease: false },
  ]) {
    const result = await checkForUpdate({ ...options, fetchRelease: async () => new Response(JSON.stringify(data)) });
    assert.equal(result.update, null);
  }
  const result = await checkForUpdate({ ...options, fetchRelease: async () => new Response(null, { status: 404 }) });
  assert.deepEqual(result, { status: "no-release", update: null });
});
