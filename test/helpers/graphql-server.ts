import http from "node:http";
import { text } from "node:stream/consumers";

export type GraphqlResponse = {
  data?: unknown;
  errors?: { message: string; type?: string; path?: string[] }[];
};

type GraphqlOperation = {
  type: string;
  name: string;
  variables: Record<string, unknown>;
};

type GraphqlServer = {
  /** Operations that had a response, in the order they arrived. */
  operations: GraphqlOperation[];
  /** Requests that had no response. The client got an error for each. */
  unexpectedRequests: string[];
  close: () => void;
};

/**
 * Serves canned GraphQL responses on a Unix socket. `responses` is keyed by
 * operation name, and an operation without a name uses the key `anonymous`. An
 * array holds one response for each call, in order.
 */
export async function startGraphqlServer(options: {
  socketPath: string;
  responses: Record<string, GraphqlResponse | GraphqlResponse[]>;
}): Promise<GraphqlServer> {
  const operations: GraphqlOperation[] = [];
  const unexpectedRequests: string[] = [];

  const server = http.createServer(async (request, response) => {
    const body = await text(request);
    const operation = request.url === "/graphql" ? parseOperation(body) : undefined;
    let result = operation && findResponse(operation.name);
    if (operation && result) {
      operations.push(operation);
    } else {
      const description = `${request.method} ${request.url} ${body}`;
      unexpectedRequests.push(description);
      result = { errors: [{ message: `Unexpected request: ${description}` }] };
    }
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(result));
  });

  function findResponse(name: string): GraphqlResponse | undefined {
    const entry = options.responses[name];
    const callCount = operations.filter((operation) => operation.name === name).length;
    return Array.isArray(entry) ? entry[callCount] : entry;
  }

  await new Promise<void>((resolve, reject) => {
    server.on("error", reject);
    server.listen(options.socketPath, resolve);
  });
  return { operations, unexpectedRequests, close: () => server.close() };
}

function parseOperation(body: string): GraphqlOperation | undefined {
  const { query, variables = {} } = JSON.parse(body);
  const match = /^\s*(query|mutation)\b\s*(\w+)?/.exec(query);
  return match ? { type: match[1], name: match[2] ?? "anonymous", variables } : undefined;
}
