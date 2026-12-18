import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const origin = "https://savefirst.example";
const script = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");

async function click(url, action, existing = false) {
  let result;
  let listener;
  const open = async (target) => {
    result = new URL(target);
  };
  runInNewContext(script, {
    URL,
    self: {
      location: { origin, href: `${origin}/sw.js` },
      addEventListener: (name, handler) => {
        if (name === "notificationclick") listener = handler;
      },
      clients: {
        matchAll: async () =>
          existing
            ? [
                {
                  url: `${origin}/reports`,
                  navigate: async (target) => {
                    await open(target);
                    return { focus: async () => {} };
                  },
                },
              ]
            : [],
        openWindow: open,
      },
    },
  });
  let pending;
  listener({
    action,
    notification: { data: { url }, close() {} },
    waitUntil: (task) => {
      pending = task;
    },
  });
  await pending;
  return result;
}

test("monthly payment actions preserve the key and fragment in both a new and existing window", async () => {
  for (const [action, existing] of [
    ["make", false],
    ["not", true],
  ]) {
    const target = await click("/dashboard?scroll=ins&mp=cult%20fit#mp-card", action, existing);
    assert.equal(target.searchParams.get("act"), action);
    assert.equal(target.searchParams.get("mp"), "cult fit");
    assert.equal(target.hash, "#mp-card");
  }
});

test("notification actions are discarded for unrelated, external or malformed destinations", async () => {
  assert.equal((await click("/dashboard?scroll=run&act=make", "make")).search, "?scroll=run");
  assert.equal((await click("https://other.example/dashboard?scroll=ins&mp=x", "not")).href, `${origin}/dashboard`);
  assert.equal((await click("http://[", "not")).href, `${origin}/dashboard`);
});
