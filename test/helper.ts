import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import process from "node:process";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../src/bin/cli.js", import.meta.url));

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

type GraphqlResponse = {
  data?: unknown;
  errors?: { message: string; type?: string; path?: string[] }[];
};

// Queries that `gh project` makes on its own before a mutation.
const GH_LOOKUPS: Record<string, GraphqlResponse> = {
  UserOrgOwner: {
    data: { user: { id: "U_1", login: "octo" }, organization: null },
    errors: [{ type: "NOT_FOUND", path: ["organization"], message: "Could not resolve" }],
  },
  UserProject: { data: { user: { login: "octo", projectV2: { id: "PVT_1", number: 1 } } } },
  GetIssueOrPullRequest: { data: { resource: { __typename: "Issue", id: "I_1" } } },
  DraftIssueByID: { data: { node: { id: "DI_1", title: "old title", body: "old body" } } },
};

type Options = {
  /**
   * Maps a GraphQL operation name to its response. The queries in `ghp` have no
   * name, so they use the key `anonymous`. Any other request fails the test.
   */
  responses?: Record<string, GraphqlResponse>;
  /** Directory with a `gh` to run in place of the installed one. */
  ghDir?: string;
};

type GhpResult = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  mutations: { name: string; input: unknown }[];
};

/** Runs the real `ghp` and the real `gh` against a fake GitHub API. */
export async function runGhp(args: string[], options: Options = {}): Promise<GhpResult> {
  const responses = { ...GH_LOOKUPS, ...options.responses };
  const mutations: GhpResult["mutations"] = [];
  const unexpected: string[] = [];

  const server = http.createServer(async (req, res) => {
    const body = await text(req);
    const { query = "", variables } = req.url === "/graphql" ? JSON.parse(body) : {};
    const [, type, name = "anonymous"] = /^\s*(query|mutation)\s*(\w+)?/.exec(query) ?? [];
    let response = responses[name];
    if (!type || !response) {
      unexpected.push(`${req.method} ${req.url} ${body}`);
      response = { errors: [{ message: `unexpected request: ${name}` }] };
    } else if (type === "mutation") {
      mutations.push({ name, input: variables.input });
    }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(response));
  });

  const dir = mkdtempSync(join(tmpdir(), "ghp-test-"));
  try {
    const socketPath = join(dir, "api.sock");
    await new Promise<void>((resolve, reject) => {
      server.on("error", reject);
      server.listen(socketPath, resolve);
    });
    const configPath = join(dir, "ghp.json");
    writeFileSync(configPath, JSON.stringify(CONFIG));
    // GH_CONFIG_DIR points here, so gh sends every request to the fake API
    writeFileSync(join(dir, "config.yml"), `http_unix_socket: ${socketPath}\n`);

    const child = spawn(process.execPath, [CLI, ...args], {
      env: {
        ...process.env,
        PATH: [options.ghDir, process.env.PATH].filter(Boolean).join(delimiter),
        GHP_CONFIG: configPath,
        GH_CONFIG_DIR: dir,
        GH_HOST: "github.localhost",
        GH_TOKEN: "dummy",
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

    if (unexpected.length > 0) {
      throw new Error(`Unexpected API requests:\n${unexpected.join("\n")}`);
    }
    return { stdout, stderr, exitCode, mutations };
  } finally {
    server.close();
    rmSync(dir, { recursive: true });
  }
}
