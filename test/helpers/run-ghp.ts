import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import process from "node:process";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { GH_LOOKUP_RESPONSES, setupGh } from "./gh.ts";
import { type GraphqlResponse, startGraphqlServer } from "./graphql-server.ts";
import { type CommandResult, runCommand } from "./run-command.ts";

const CLI = fileURLToPath(new URL("../../src/bin/cli.js", import.meta.url));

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

/** The item with numeric ID 123 in the project above. */
export const ITEM_ID = "PVTI_lADOAAAAAc4AAAACzgAAAHs";

type GhpResult = CommandResult & {
  /** Changes that GitHub would have received. */
  mutations: { name: string; input: unknown }[];
};

/** Runs the real `ghp` and the real `gh` against a fake GitHub API. */
export async function runGhp(
  args: string[],
  options: {
    /** GraphQL responses by operation name. Any other request fails the test. */
    responses?: Record<string, GraphqlResponse>;
    /** Directory with a `gh` to run in place of the installed one. */
    ghDir?: string;
    /** Extra environment variables. */
    env?: Record<string, string>;
    /** Input to pipe to `ghp`. A stream can delay it or never end it. */
    stdin?: string | Readable;
  } = {},
): Promise<GhpResult> {
  const dir = mkdtempSync(join(tmpdir(), "ghp-test-"));
  const socketPath = join(dir, "api.sock");
  const server = await startGraphqlServer({
    socketPath,
    responses: { ...GH_LOOKUP_RESPONSES, ...options.responses },
  });
  try {
    const configPath = join(dir, "ghp.json");
    writeFileSync(configPath, JSON.stringify(CONFIG));

    const result = await runCommand(process.execPath, [CLI, ...args], {
      env: {
        ...process.env,
        ...setupGh({ configDir: dir, socketPath }),
        PATH: [options.ghDir, process.env.PATH].filter(Boolean).join(delimiter),
        GHP_CONFIG: configPath,
        ...options.env,
      },
      stdin: options.stdin,
    });

    if (server.unexpectedRequests.length > 0) {
      throw new Error(`Unexpected API requests:\n${server.unexpectedRequests.join("\n")}`);
    }
    const mutations = server.operations
      .filter((operation) => operation.type === "mutation")
      .map((operation) => ({ name: operation.name, input: operation.variables.input }));
    return { ...result, mutations };
  } finally {
    server.close();
    rmSync(dir, { recursive: true });
  }
}
