import test from "node:test";
import assert from "node:assert/strict";
import {
  launchKey,
  mappedPath,
  executePlan,
  indexHits,
  rankHits,
  matchRule,
  validLink,
  extras,
} from "../src/studio/model.ts";
test("profiles", () => {
  const a = { path: "C:/App.exe", args: "--work" };
  assert.equal(launchKey(a), launchKey({ ...a, path: "c:\\app.exe" }));
  for (const patch of [
    { args: "--home" },
    { workDir: "D:/Data" },
    { admin: true },
  ])
    assert.notEqual(launchKey(a), launchKey({ ...a, ...patch }));
});
test("rank before slicing", () => {
  const hits = indexHits(
    Array.from({ length: 85 }, (_, i) => ({
      item: {
        id: i,
        path: "D:/微信/" + i,
        name: i === 84 ? "微信" : "工具" + i,
      },
      pageName: "主页",
      tabName: "工具",
    })),
  );
  for (const q of ["微信", "wx", "weixin"])
    assert.equal(rankHits(hits, q)[0].item.id, 84);
  assert.equal(rankHits(hits, "微信").length, 85);
});
test("root mapping", () => {
  assert.equal(
    mappedPath("D:/old/测试.exe", "d:\\old", "E:/new"),
    "E:/new/测试.exe",
  );
  assert.equal(mappedPath("D:/older/x", "D:/old", "E:/new"), "D:/older/x");
});
test("skip disabled and stop after error", async () => {
  const plan = {
    steps: ["a", "b", "c", "d"].map((id) => ({ id, enabled: id !== "b" })),
    stop: true,
  };
  const go = async (id) => {
    if (id === "c") throw Error("error");
    return id;
  };
  assert.deepEqual(await executePlan(plan, go, new AbortController().signal), [
    "a",
    "失败 · error",
  ]);
  plan.parallel = true;
  assert.equal(
    (await executePlan(plan, go, new AbortController().signal)).length,
    3,
  );
});
test("cancel delayed launch", async () => {
  const c = new AbortController();
  const done = executePlan(
    { steps: [{ id: "x", delay: 10, enabled: true }] },
    () => assert.fail(),
    c.signal,
  );
  c.abort();
  assert.deepEqual(await done, []);
});
test("limits and patterns", () => {
  assert.equal(
    extras({ plan: { steps: [{ id: "a", delay: -1 }] } }).plan.steps[0].delay,
    0,
  );
  assert(matchRule("d:/test.png", ".psd,.png"));
  assert(validLink("steam://run/1234"));
  assert(!validLink("file:///x"));
});
