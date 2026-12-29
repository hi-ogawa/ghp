import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import process from "node:process";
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

/** The item with numeric ID 456 in the project above. */
export const OTHER_ITEM_ID = "PVTI_lADOAAAAAc4AAAACzgAAAcg";

type GhpResult = CommandResult & {
  queries: { name: string; variables: Record<string, unknown> }[];
  /** Changes that GitHub would have received. */
  mutations: { name: string; input: unknown }[];
  /** The `ghp` config file after the run. */
  config: unknown;
};

/** Runs the real `ghp` and the real `gh` against a fake GitHub API. */
export async function runGhp(
  args: string[],
  options: {
    /**
     * GraphQL responses by operation name, with an array for one response per
     * call. Any other request fails the test.
     */
    responses?: Record<string, GraphqlResponse | GraphqlResponse[]>;
    /** Directory with a `gh` to run in place of the installed one. */
    ghDir?: string;
    /** Extra environment variables. */
    env?: Record<string, string>;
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
    });

    if (server.unexpectedRequests.length > 0) {
      throw new Error(`Unexpected API requests:\n${server.unexpectedRequests.join("\n")}`);
    }
    const queries = server.operations
      .filter((operation) => operation.type === "query")
      .map((operation) => ({ name: operation.name, variables: operation.variables }));
    const mutations = server.operations
      .filter((operation) => operation.type === "mutation")
      .map((operation) => ({ name: operation.name, input: operation.variables.input }));
    const config = JSON.parse(readFileSync(configPath, "utf8"));
    return { ...result, queries, mutations, config };
  } finally {
    server.close();
    rmSync(dir, { recursive: true });
  }
}
