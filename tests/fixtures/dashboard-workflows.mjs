import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import workday from "./workday.cjs";

export const extensionOrigin = "https://autofill-extension.test/";
export const greenhouseUrl = "https://boards.greenhouse.io/example/jobs/1234";
export const greenhouseOrigin = "https://boards.greenhouse.io/*";
export const dashboardUrl = extensionOrigin + "dashboard.html";
export const { workdayUrl } = workday;
export const applicationQuestion = "What interests you about this role?";
export const coverLetter = { id: "cover1", name: "Backend cover", text: "Example cover letter for the fixture." };
const extensionRoot = resolve(fileURLToPath(new URL("../../extension/", import.meta.url)));
const tabId = 7;
const types = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript",
  ".css": "text/css", ".png": "image/png" };
const workdayFiles = ["core.js", "content.js"];
const pageBundle = "autofill/page.bundle.js";
const extensionId = "test-extension-id";

export function compilePageScript() {
  return build({
    entryPoints: [resolve(extensionRoot, "autofill/page.mjs")],
    bundle: true, write: false, format: "iife", platform: "browser",
  }).then((bundle) => bundle.outputFiles[0].text);
}

function applicationMarkup(fields) {
  return '<form id="application_form"><h1>Application form</h1>' + fields +
    '<label for="terms">I agree to the terms and conditions</label><input id="terms" type="checkbox">' +
    '<label for="signature">Electronic signature</label><input id="signature">' +
    '<button type="submit">Submit application</button></form>';
}

const contact = '<label for="given">First name</label><input id="given" autocomplete="given-name">' +
  '<label for="family">Last name</label><input id="family" autocomplete="family-name" value="Kept">' +
  '<label for="email">Email address</label><input id="email" autocomplete="email" type="email">' +
  '<label for="custom">' + applicationQuestion + '</label><textarea id="custom"></textarea>' +
  '<label for="cover">Cover letter</label><input id="cover" type="file" accept=".txt">';
export const nextStep = applicationMarkup(
  '<label for="phone">Mobile number</label><input id="phone" autocomplete="tel" type="tel">' +
  '<label for="email">Email address</label><input id="email" autocomplete="email" type="email" value="held@example.test">',
);

function mockChromeInBrowser({ origin, id }) {
  const listeners = { message: [], activated: [], updated: [], removed: [] };
  const event = (type) => ({ addListener: (listener) => listeners[type].push(listener) });
  const rpc = globalThis.fixtureChromeRpc;
  const area = (name) => ({
    get: (keys) => rpc("storage.get", { area: name, keys }),
    set: (entries) => rpc("storage.set", { area: name, entries }),
    remove: (keys) => rpc("storage.remove", { area: name, keys }),
    setAccessLevel: (settings) => rpc("storage.setAccessLevel", { area: name, settings }),
  });
  Object.assign(globalThis.chrome ??= {}, {
    runtime: {
      id, getURL: (pathname) => origin + pathname,
      getManifest: () => ({ version: "2.0.0" }),
      onMessage: event("message"),
      sendMessage: (request) => rpc("runtime.sendMessage", request),
    },
    storage: { local: area("local"), session: area("session") },
    scripting: { executeScript: (options) => rpc("scripting.executeScript", options) },
    permissions: {
      request: (options) => rpc("permissions.request", options),
      contains: (options) => rpc("permissions.contains", options),
    },
    tabs: {
      get: (tabId) => rpc("tabs.get", tabId),
      query: () => rpc("tabs.query"),
      sendMessage: (tabId, request, options) => rpc("tabs.sendMessage", { tabId, request, options }),
      onActivated: event("activated"), onUpdated: event("updated"), onRemoved: event("removed"),
    },
  });
  globalThis.fixtureChromeMessage = ({ request, sender }) => new Promise((resolve, reject) => {
    if (!listeners.message.length) {
      reject(new Error("Could not establish connection. Receiving end does not exist."));
      return;
    }
    let replied = false;
    let waiting = false;
    for (const handler of listeners.message) {
      const keepAlive = handler(request, sender, (response) => {
        replied = true;
        resolve(response);
      });
      waiting ||= keepAlive === true;
    }
    if (!waiting && !replied) resolve(undefined);
  });
}

function monitorApplication() {
  const data = globalThis.fixtureForm = { accepted: {}, submissions: 0 };
  document.addEventListener("submit", (event) => {
    event.preventDefault();
    data.submissions++;
  });
  document.addEventListener("change", async (event) => {
    const control = event.target;
    if (!control.id) return;
    if (control.type === "file") {
      const file = control.files[0];
      if (file) data.accepted[control.id] = { name: file.name, type: file.type, text: await file.text() };
    } else {
      data.accepted[control.id] = control.type === "checkbox" ? control.checked : control.value;
    }
  });
}

function selectKeys(state, keys) {
  const requested = typeof keys === "string" ? [keys] : keys ?? Object.keys(state);
  return Object.fromEntries(requested.filter((key) => Object.hasOwn(state, key)).map((key) => [key, state[key]]));
}

export async function createDashboardFixture(browser, { pageScript, storage = {}, workdayForm = false } = {}) {
  const context = await browser.newContext();
  const local = structuredClone(storage);
  const session = {};
  const mock = {
    local, session, denyPermission: false, granted: new Set(), permissionRequests: [],
    injections: [], pageMessages: [], dashboardMessages: [], unexpectedRequests: [], pageErrors: [],
  };
  try {
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin + "/" === extensionOrigin) {
        if (url.pathname === "/fixture-worker.html") {
          return route.fulfill({ contentType: "text/html",
            body: '<!doctype html><script type="module">import "/background/service.mjs";window.fixtureWorkerLoaded=true;</script>' });
        }
        const filename = resolve(extensionRoot, decodeURIComponent(url.pathname).slice(1));
        if (!filename.startsWith(extensionRoot + sep) || !types[extname(filename)]) {
          if (url.pathname !== "/favicon.ico") mock.unexpectedRequests.push(url.href);
          return route.fulfill({ status: 404 });
        }
        return route.fulfill({ contentType: types[extname(filename)], body: await readFile(filename) });
      }
      if (url.href === greenhouseUrl) {
        return route.fulfill({ contentType: "text/html", body:
          '<!doctype html><html lang="en"><meta charset="utf-8"><main id="fixture"><div id="grnhse_app">' +
          applicationMarkup(contact) + "</div></main></html>" });
      }
      mock.unexpectedRequests.push(url.href);
      return route.abort();
    });
    const applicationPage = await context.newPage();
    const worker = await context.newPage();
    const dashboard = await context.newPage();
    for (const page of [applicationPage, worker, dashboard]) {
      page.setDefaultTimeout(8000);
      page.on("pageerror", (error) => mock.pageErrors.push(error.message));
    }
    const currentTab = () => ({ id: tabId, url: applicationPage.url() });
    const storageAreas = { local, session };
    await context.exposeBinding("fixtureChromeRpc", async ({ page, frame }, method, payload) => {
      switch (method) {
        case "storage.get": return selectKeys(storageAreas[payload.area], payload.keys);
        case "storage.set": Object.assign(storageAreas[payload.area], structuredClone(payload.entries)); return;
        case "storage.remove":
          for (const key of [payload.keys].flat()) delete storageAreas[payload.area][key];
          return;
        case "storage.setAccessLevel": return;
        case "tabs.get":
          if (payload !== tabId) throw new Error("Unknown fixture tab.");
          return currentTab();
        case "tabs.query": return [currentTab()];
        case "permissions.request":
          mock.permissionRequests.push(...payload.origins);
          if (mock.denyPermission) return false;
          for (const origin of payload.origins) mock.granted.add(origin);
          return true;
        case "permissions.contains": return payload.origins.every((origin) => mock.granted.has(origin));
        case "runtime.sendMessage": {
          if (page === dashboard) mock.dashboardMessages.push(payload.type);
          const sender = { id: extensionId, url: frame.url(), frameId: 0 };
          if (page === applicationPage) sender.tab = currentTab();
          return worker.evaluate((message) => globalThis.fixtureChromeMessage(message), { request: payload, sender });
        }
        case "tabs.sendMessage":
          if (payload.tabId !== tabId || payload.options.frameId !== 0) throw new Error("Invalid target.");
          mock.pageMessages.push(payload.request);
          if (payload.request.type === "start" && mock.startFailure) throw new Error(mock.startFailure);
          return applicationPage.evaluate((message) => globalThis.fixtureChromeMessage(message), {
            request: payload.request, sender: { id: extensionId, url: extensionOrigin },
          });
        case "scripting.executeScript": {
          const files = payload.files;
          mock.injections.push(files);
          if (payload.target.tabId !== tabId) throw new Error("Invalid injection tab.");
          if (files.length === 1 && files[0] === pageBundle) {
            await applicationPage.addScriptTag({ content: pageScript });
          } else if (files.join(" ") === workdayFiles.join(" ")) {
            for (const file of files) await applicationPage.addScriptTag({ path: resolve(extensionRoot, file) });
          } else {
            throw new Error("Unexpected fixture injection.");
          }
          return [{ frameId: 0 }];
        }
      }
      throw new Error("Unexpected Chrome API call: " + method);
    });
    await context.addInitScript(mockChromeInBrowser, { origin: extensionOrigin, id: extensionId });
    if (workdayForm) {
      await workday.openApplication(applicationPage, { holdQueries: ["Java"] });
    } else {
      await applicationPage.addInitScript(monitorApplication);
      await applicationPage.goto(greenhouseUrl);
    }
    await worker.goto(extensionOrigin + "fixture-worker.html");
    await worker.waitForFunction(() => globalThis.fixtureWorkerLoaded === true);
    await dashboard.goto(dashboardUrl);
    return { context, applicationPage, dashboard, mock };
  } catch (error) {
    await context.close();
    throw error;
  }
}
