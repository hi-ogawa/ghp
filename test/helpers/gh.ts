import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { GraphqlResponse } from "./graphql-server.ts";

/**
 * Creates a `gh` config that sends every API request to a Unix socket, and
 * returns the environment variables that make `gh` use it.
 */
export function setupGh(options: {
  configDir: string;
  socketPath: string;
}): Record<string, string> {
  writeFileSync(join(options.configDir, "config.yml"), `http_unix_socket: ${options.socketPath}\n`);
  return {
    GH_CONFIG_DIR: options.configDir,
    // gh uses plain HTTP only for this host
    GH_HOST: "github.localhost",
    GH_TOKEN: "dummy",
    // gh sends telemetry to its own host, not through the socket
    GH_TELEMETRY: "0",
  };
}

/** Responses to the queries that `gh project` makes on its own before a mutation. */
export const GH_LOOKUP_RESPONSES: Record<string, GraphqlResponse> = {
  // gh looks up a user and an organization at once, so GitHub always reports one as missing
  UserOrgOwner: {
    data: { user: { id: "U_1", login: "octo" }, organization: null },
    errors: [{ type: "NOT_FOUND", path: ["organization"], message: "Could not resolve" }],
  },
  UserProject: { data: { user: { login: "octo", projectV2: { id: "PVT_1", number: 1 } } } },
  GetIssueOrPullRequest: { data: { resource: { __typename: "Issue", id: "I_1" } } },
  DraftIssueByID: { data: { node: { id: "DI_1", title: "old title", body: "old body" } } },
};
