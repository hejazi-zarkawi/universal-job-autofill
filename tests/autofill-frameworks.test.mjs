import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const fixtures = [
  {
    name: "React",
    file: "framework-react.mjs",
    url: "https://boards.greenhouse.io/example/jobs/42",
    ats: "greenhouse",
    mount: '<div id="react-app"></div>',
    readback: () => JSON.parse(document.querySelector("#framework-state").textContent),
    ready: "#framework-state",
  },
  {
    name: "Angular",
    file: "framework-angular.mjs",
    url: "https://jobs.ashbyhq.com/example/481469a6-e870-49f0-af97-e6b198beac79/application",
    ats: "ashby",
    mount: "<test-application></test-application>",
    readback: () => window.frameworkState(),
    ready: "test-application form",
  },
];
const profile = {
  personal: { firstName: "Alex", email: "alex@example.test", state: "Maharashtra" },
  professional: { summary: "I develop accessible application software." },
  preferences: { willingToRelocate: true },
};
const expectedState = {
  model: {
    firstName: profile.personal.firstName,
    email: profile.personal.email,
    state: "MH",
    summary: profile.professional.summary,
    relocate: true,
  },
  touched: true,
  submissions: 0,
};

let browser;
let engineScript;
let fixtureScripts;

async function bundle(entry) {
  const { outputFiles } = await build({ ...entry, platform: "browser", format: "iife", bundle: true, write: false });
  return outputFiles[0].text;
}

before(async () => {
  [browser, engineScript, fixtureScripts] = await Promise.all([
    chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH }),
    bundle({
      stdin: {
        contents: 'export { createEngine } from "./autofill/engine.mjs";',
        resolveDir: fileURLToPath(new URL("../extension", import.meta.url)),
      },
      globalName: "FrameworkEngine",
    }),
    Promise.all(fixtures.map(({ file }) => bundle({
      entryPoints: [fileURLToPath(new URL("./fixtures/" + file, import.meta.url))],
    }))),
  ]);
});

after(async () => browser?.close());

for (const [index, fixture] of fixtures.entries()) {
  test(fixture.name + " accepts values from an isolated-world autofill run", async (t) => {
    const page = await browser.newPage();
    t.after(() => page.close());
    const errors = [];
    const requests = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", (route) => {
      const url = route.request().url();
      if (url === fixture.url) {
        return route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><html lang="en"><meta charset="utf-8"><link rel="icon" href="data:,">' + fixture.mount,
        });
      }
      requests.push(url);
      return route.abort();
    });
    await page.goto(fixture.url);
    await page.addScriptTag({ content: fixtureScripts[index] });
    await page.locator(fixture.ready).waitFor({ state: "attached" });
    if (fixture.name === "Angular") await page.waitForFunction(() => typeof window.frameworkState === "function");

    const client = await page.context().newCDPSession(page);
    const { frameTree } = await client.send("Page.getFrameTree");
    const { executionContextId } = await client.send("Page.createIsolatedWorld", {
      frameId: frameTree.frame.id, worldName: "Application autofill fixture",
    });
    const evaluateEngine = async (expression) => {
      const { result, exceptionDetails } = await client.send("Runtime.evaluate", {
        expression, contextId: executionContextId, awaitPromise: true, returnByValue: true,
      });
      assert.equal(exceptionDetails, undefined, JSON.stringify(exceptionDetails));
      return result.value;
    };

    await evaluateEngine(engineScript);
    const report = await evaluateEngine("FrameworkEngine.createEngine({ document }).fill(" + JSON.stringify(profile) + ")");
    assert.equal(report.ats.id, fixture.ats);
    assert.equal(report.phase, "done");
    assert.equal(report.counts.filled, Object.keys(expectedState.model).length, JSON.stringify(report.fields, null, 2));
    assert.deepEqual(await page.evaluate(fixture.readback), expectedState);
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, []);
  });
}
