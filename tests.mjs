import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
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

test("blank submissions leave empty and populated lists unchanged", () => {
  const app = openTaskList();
  const blanks = ["", "   ", " \t\u00a0 "];
  for (const value of blanks) {
    app.submit(value);
    assert.deepEqual(app.tasks, []);
  }

  app.submit("Buy milk");
  assert.deepEqual(app.tasks, ["Buy milk"]);
  for (const value of blanks) {
    app.submit(value);
    assert.deepEqual(app.tasks, ["Buy milk"]);
  }
});

test("trims task descriptions and displays text literally", () => {
  const app = openTaskList();
  app.submit("  Read <chapter 1>  ");
  assert.deepEqual(app.tasks, ["Read <chapter 1>"]);
});

test("Add Task is a submit button inside the task form", () => {
  const form = html.match(/<form id="task-form">([\s\S]*?)<\/form>/);
  assert.ok(form);
  assert.match(form[1], /<button type="submit">Add Task<\/button>/);
});

const chrome = process.env.CHROME_BIN || [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].find(path => existsSync(path));

test("Add Task ignores blank entries and preserves document and task order", {
  skip: chrome ? false : "Set CHROME_BIN to a local Chrome or Chromium executable",
}, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "todo-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const flags = [
    "--headless", "--disable-background-networking", "--no-first-run",
    "--user-data-dir=" + join(dir, "profile"), "--dump-dom",
  ];
  // Some sandboxes abort Chrome even on a blank page. Never skip an app failure.
  if (!process.env.CHROME_BIN) {
    const probe = spawnSync(chrome, [...flags, "about:blank"], { timeout: 10000 });
    if (probe.signal === "SIGABRT") {
      return t.skip("Chrome aborted on about:blank before the app test could run");
    }
  }
  const harness = join(dir, "test.html");
  // Keep the observer outside the app so a form navigation cannot erase the evidence.
  writeFileSync(harness, `<!doctype html>
    <iframe src="${page.href}"></iframe>
    <pre id="result"></pre>
    <script>
      window.onload = async () => {
        const frame = document.querySelector("iframe");
        const original = frame.contentDocument;
        const result = document.getElementById("result");
        const states = [];
        function record() {
          const doc = frame.contentDocument;
          states.push({
            sameDocument: doc === original,
            tasks: Array.from(doc.querySelectorAll("#task-list > li"), li => li.innerText)
          });
          result.textContent = JSON.stringify(states);
        }
        record();
        for (const task of ["Buy milk", "", "   ", "Read a book"]) {
          const doc = frame.contentDocument;
          doc.querySelector("#task-input").value = task;
          const button = Array.from(doc.querySelectorAll("button"))
            .find(button => button.innerText.trim() === "Add Task");
          button.click();
          await new Promise(resolve => setTimeout(resolve, 100));
          record();
        }
      };
    </script>`);

  const dom = execFileSync(chrome, [
    ...flags, "--allow-file-access-from-files", "--virtual-time-budget=1000",
    pathToFileURL(harness).href,
  ], { encoding: "utf8", timeout: 20000 });
  const result = dom.match(/<pre id="result">(.+?)<\/pre>/);
  assert.ok(result, "Browser did not report task list states");
  assert.deepEqual(JSON.parse(result[1]), [
    { sameDocument: true, tasks: [] },
    { sameDocument: true, tasks: ["Buy milk"] },
    { sameDocument: true, tasks: ["Buy milk"] },
    { sameDocument: true, tasks: ["Buy milk"] },
    { sameDocument: true, tasks: ["Buy milk", "Read a book"] },
  ]);
});
