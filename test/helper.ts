import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import process from "node:process";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../src/bin/cli.js", import.meta.url));
const FAKE_GH_DIR = fileURLToPath(new URL("./fake-gh", import.meta.url));

export const ITEM_ID = "PVTI_lADOAAAAAc4AAAACzgAAAHs"; // numeric ID 123

const CONFIG = {
  owner: "octo",
  owner_type: "user",
  project_number: 1,
  project_node_id: "PVT_1",
  org_db_id: 1,
  project_db_id: 2,
  fields: {
    status: { id: "F_status", name: "Status", options: { Backlog: "O_backlog", Done: "O_done" } },
  },
};

type GhResponse = {
  stdout?: string;
  stderr?: string;
  exitCode?: number;
  signal?: NodeJS.Signals;
};

type GhpResult = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  /** Arguments of each `gh project` call. Reads through `gh api` are left out. */
  projectCalls: string[][];
};

/**
 * Runs the real `ghp` with a fake `gh`. `responses` maps the first two
 * arguments of a `gh` call to its result, and any other call fails the test.
 */
export async function runGhp(
  args: string[],
  responses: Record<string, GhResponse> = {},
): Promise<GhpResult> {
  const dir = mkdtempSync(join(tmpdir(), "ghp-test-"));
  try {
    const configPath = join(dir, "config.json");
    const logPath = join(dir, "log");
    writeFileSync(configPath, JSON.stringify(CONFIG));

    const child = spawn(process.execPath, [CLI, ...args], {
      env: {
        ...process.env,
        PATH: `${FAKE_GH_DIR}${delimiter}${process.env.PATH}`,
        GHP_CONFIG: configPath,
        FAKE_GH_LOG: logPath,
        FAKE_GH_RESPONSES: JSON.stringify(responses),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      text(child.stdout),
      text(child.stderr),
      new Promise<number | null>((resolve, reject) => {
        child.on("error", reject);
        child.on("close", resolve);
      }),
    ]);

    const log = existsSync(logPath) ? readFileSync(logPath, "utf8").trim().split("\n") : [];
    const calls = log.map((line) => JSON.parse(line) as { args: string[]; unexpected: boolean });
    const unexpected = calls.filter((call) => call.unexpected);
    if (unexpected.length > 0) {
      throw new Error(`Unexpected gh calls: ${JSON.stringify(unexpected.map((c) => c.args))}`);
    }
    const projectCalls = calls.map((call) => call.args).filter((a) => a[0] === "project");
    return { stdout, stderr, exitCode, projectCalls };
  } finally {
    rmSync(dir, { recursive: true });
  }
}
