import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/command-state.ts", import.meta.url), "utf8");
const javascript = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
}).outputText;
const { mergeCommand } = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`);

const pending = {
  id: 1,
  deviceId: "node-1",
  commandType: "pump",
  commandValue: "on",
  status: "Pending",
  createdAt: "2026-01-01T00:00:00Z",
};

test("a late HTTP response does not overwrite a newer SignalR command", () => {
  const executed = { ...pending, status: "Executed" };
  assert.deepEqual(mergeCommand([executed], pending, 50, false), [executed]);
  assert.deepEqual(mergeCommand([pending], executed, 50, true), [executed]);
});

test("new command responses are added and the history limit is preserved", () => {
  const older = { ...pending, id: 2 };
  assert.deepEqual(mergeCommand([older], pending, 1, false), [pending]);
});
