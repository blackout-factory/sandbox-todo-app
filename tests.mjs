import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const page = new URL("./index.html", import.meta.url);
const html = readFileSync(page, "utf8");

function openTaskList() {
  const script = html.match(/<script src="([^"]+)" defer><\/script>/);
  assert.ok(script, "The entry page loads the task script");

  let submitHandler;
  const form = {
    addEventListener(eventType, handler) {
      assert.equal(eventType, "submit");
      submitHandler = handler;
    },
  };
  const input = { value: "" };
  const tasks = [];
  const list = {
    append(item) {
      assert.equal(item.tagName, "li");
      tasks.push(item.textContent);
    },
  };

  const elements = new Map([
    ["task-form", form],
    ["task-input", input],
    ["task-list", list],
  ]);
  const document = {
    getElementById(id) {
      assert.ok(elements.has(id), `Unexpected element ID: ${id}`);
      assert.ok(html.includes(`id="${id}"`), `Missing element in index.html: ${id}`);
      return elements.get(id);
    },
    createElement(tagName) {
      return { tagName };
    },
  };

  runInNewContext(readFileSync(new URL(script[1], page), "utf8"), { document });
  assert.equal(typeof submitHandler, "function");

  return {
    input,
    tasks,
    submit(value) {
      input.value = value;
      let defaultPrevented = false;
      submitHandler({
        preventDefault() {
          defaultPrevented = true;
        },
      });
      assert.ok(defaultPrevented, "Submission must prevent page navigation");
    },
  };
}

test("adds both tasks in creation order on the same page", () => {
  const app = openTaskList();
  assert.deepEqual(app.tasks, []);

  app.submit("Buy milk");
  assert.deepEqual(app.tasks, ["Buy milk"]);
  assert.equal(app.input.value, "");

  app.submit("Read a book");
  assert.deepEqual(app.tasks, ["Buy milk", "Read a book"]);
});

test("ignores whitespace-only tasks and displays task text literally", () => {
  const app = openTaskList();
  app.submit("   ");
  assert.deepEqual(app.tasks, []);

  app.submit("  Read <chapter 1>  ");
  assert.deepEqual(app.tasks, ["Read <chapter 1>"]);
});
