import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { runCommand } from "./helpers/run-command.ts";

const CLI = fileURLToPath(new URL("../src/bin/cli.js", import.meta.url));

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length !== 1) {
    throw new Error("Usage: pnpm smoke <project-url>");
  }

  const dir = mkdtempSync(join(tmpdir(), "ghp-smoke-"));
  // keep the user's own config out of the run
  process.env.GHP_CONFIG = join(dir, "config.json");
  try {
    await ghp("setup", args[0]);
    await checkDraftItem();
  } finally {
    rmSync(dir, { recursive: true });
  }
}

async function checkDraftItem(): Promise<void> {
  const title = `ghp smoke test ${new Date().toISOString()}`;
  const { id } = JSON.parse(await ghp("add", title, "--body", "first body"));
  console.log(`Created item ${id}`);
  try {
    await expectItem(id, { title, body: "first body" });

    const newTitle = `${title} (edited)`;
    await ghp("edit", id, "--title", newTitle);
    await expectItem(id, { title: newTitle, body: "first body" });

    await ghp("edit", id, "--body", "second body");
    await expectItem(id, { title: newTitle, body: "second body" });

    await ghp("edit", id, "--body", "");
    await expectItem(id, { title: newTitle, body: "" });
  } finally {
    await deleteItem(id);
  }
}

async function expectItem(id: string, expected: { title: string; body: string }): Promise<void> {
  const { title, body } = JSON.parse(await ghp("show", id)).content;
  assert.deepEqual({ title, body }, expected);
}

async function deleteItem(id: string): Promise<void> {
  try {
    await ghp("delete", id);
    await assert.rejects(ghp("show", id), /Could not resolve to a node/);
    console.log(`Deleted item ${id}`);
  } catch (err) {
    // not thrown, because that would hide the error of a failed step
    console.error(`Failed to delete item ${id}, so check the project and delete it by hand`, err);
    process.exitCode = 1;
  }
}

async function ghp(...args: string[]): Promise<string> {
  console.log(`ghp ${args.map((arg) => JSON.stringify(arg)).join(" ")}`);
  const result = await runCommand(process.execPath, [CLI, ...args], { env: process.env });
  if (result.exitCode !== 0) {
    throw new Error(`ghp ${args[0]} exited with ${result.exitCode}\n${result.stderr}`);
  }
  return result.stdout;
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
