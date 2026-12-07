import assert from "node:assert/strict";
import test from "node:test";

import { applicationScope, eligibleUrl, permissionPattern, workdaySkillsUrl } from "../extension/background/application.mjs";

test("automatic steps stay scoped to one Workday job and host", () => {
  const job = "https://example.wd1.myworkdayjobs.com/en-US/Careers/job/London/Engineer_R1";
  assert.equal(applicationScope(job + "/apply/applyManually"), job);
  assert.equal(applicationScope(job + "/apply/autofillWithResume"), job);
  assert.notEqual(applicationScope(job.replace("_R1", "_R2") + "/apply"), job);
  assert.notEqual(applicationScope(job.replace("example.", "another.") + "/apply"), job);
  assert.equal(workdaySkillsUrl(job), true);
  assert.equal(workdaySkillsUrl("https://notmyworkdayjobs.com/apply"), false);
});

test("automatic permission is a specific host and excludes job directories", () => {
  assert.equal(applicationScope("https://careers.example/jobs/search"), null);
  assert.equal(applicationScope("https://careers.example/jobs/engineer/step/2"), "https://careers.example/jobs/engineer");
  assert.equal(applicationScope("https://careers.example/apply?job_id=123&step=2"), "https://careers.example/?job=123");
  assert.equal(permissionPattern("https://careers.example:8080/apply"), "https://careers.example/*");
  assert.equal(eligibleUrl("https://user:password@careers.example/apply"), null);
  assert.equal(permissionPattern("file:///tmp/form.html"), null);
});
