import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, onTestFinished, test } from "vite-plus/test";
import { ITEM_ID, OTHER_ITEM_ID, runGhp } from "./helpers/run-ghp.ts";

const CREATE_DRAFT = {
  CreateDraftItem: { data: { addProjectV2DraftIssue: { projectItem: { id: ITEM_ID } } } },
};
const ADD_ITEM = { AddItem: { data: { addProjectV2ItemById: { item: { id: ITEM_ID } } } } };
const SET_FIELD = {
  UpdateItemValues: {
    data: { updateProjectV2ItemFieldValue: { projectV2Item: { id: ITEM_ID } } },
  },
};
const EDIT_DRAFT = {
  anonymous: {
    data: {
      node: {
        id: ITEM_ID,
        content: { __typename: "DraftIssue", id: "DI_1", title: "old title", body: "old body" },
      },
    },
  },
  EditDraftIssueItem: { data: { updateProjectV2DraftIssue: { draftIssue: { id: "DI_1" } } } },
};

const ARCHIVE_ITEM = {
  ArchiveProjectItem: { data: { archiveProjectV2Item: { item: { id: ITEM_ID } } } },
};
const DELETE_ITEM = {
  DeleteProjectItem: { data: { deleteProjectV2Item: { deletedItemId: ITEM_ID } } },
};
const REORDER = {
  ReorderItem: { data: { updateProjectV2ItemPosition: { clientMutationId: null } } },
};

const DRAFT_NODE = {
  id: ITEM_ID,
  fieldValues: { nodes: [{ field: { name: "Status" }, name: "Backlog" }, {}] },
  content: { __typename: "DraftIssue", id: "DI_1", title: "draft title", body: "draft body" },
};
const ISSUE_NODE = {
  id: OTHER_ITEM_ID,
  fieldValues: { nodes: [{ field: { name: "Status" }, name: "Done" }] },
  content: {
    __typename: "Issue",
    id: "I_1",
    title: "issue title",
    body: "issue body",
    url: "https://github.com/octo/repo/issues/7",
    number: 7,
    repository: { nameWithOwner: "octo/repo" },
  },
};
const DRAFT_ITEM = {
  id: ITEM_ID,
  title: "draft title",
  status: "Backlog",
  area: "",
  content: {
    id: "DI_1",
    title: "draft title",
    body: "draft body",
    type: "DraftIssue",
    url: "https://github.com/users/octo/projects/1/views/1?pane=issue&itemId=123",
    number: null,
    repository: "",
  },
};
const ISSUE_ITEM = {
  id: OTHER_ITEM_ID,
  title: "issue title",
  status: "Done",
  area: "",
  content: {
    id: "I_1",
    title: "issue title",
    body: "issue body",
    type: "Issue",
    url: "https://github.com/octo/repo/issues/7",
    number: 7,
    repository: "octo/repo",
  },
};

function itemsPage(options: { nodes: unknown[]; totalCount: number; endCursor?: string }) {
  const { nodes, totalCount, endCursor = null } = options;
  const pageInfo = { hasNextPage: endCursor !== null, endCursor };
  return { data: { node: { items: { totalCount, pageInfo, nodes } } } };
}

function writeBodyFile(content: string): string {
  const dir = mkdtempSync(join(tmpdir(), "ghp-test-body-"));
  onTestFinished(() => rmSync(dir, { recursive: true }));
  const path = join(dir, "body.md");
  writeFileSync(path, content);
  return path;
}

describe("setup", () => {
  const PROJECT = {
    id: "PVT_2",
    databaseId: 20,
    fields: {
      nodes: [
        // fields other than single-select come back empty
        {},
        { id: "F_size", name: "Size", options: [{ id: "O_s", name: "S" }] },
        {
          id: "F_release",
          name: "Target release",
          options: [
            { id: "O_now", name: "Now" },
            { id: "O_later", name: "Later" },
          ],
        },
      ],
    },
  };

  test.each([
    { path: "users/hexa/projects/2", key: "user", ownerType: "user" },
    { path: "orgs/hexa/projects/2/views/1", key: "organization", ownerType: "organization" },
  ])("saves the project at $path", async ({ path, key, ownerType }) => {
    const result = await runGhp(["setup", `https://github.com/${path}`], {
      responses: { anonymous: { data: { [key]: { databaseId: 10, projectV2: PROJECT } } } },
    });
    expect(result.exitCode).toBe(0);
    expect(result.queries).toEqual([
      { name: "anonymous", variables: { login: "hexa", number: 2 } },
    ]);
    expect(result.config).toEqual({
      owner: "hexa",
      owner_type: ownerType,
      project_number: 2,
      project_node_id: "PVT_2",
      org_db_id: 10,
      project_db_id: 20,
      fields: {
        size: { id: "F_size", name: "Size", options: { S: "O_s" } },
        "target release": {
          id: "F_release",
          name: "Target release",
          options: { Now: "O_now", Later: "O_later" },
        },
      },
    });
  });

  test("keeps the saved config when the project is not found", async () => {
    const result = await runGhp(["setup", "https://github.com/users/hexa/projects/2"], {
      responses: { anonymous: { data: { user: { databaseId: 10, projectV2: null } } } },
    });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Project not found: hexa/2");
    expect(result.config).toMatchObject({ owner: "octo", project_node_id: "PVT_1" });
  });
});

describe("ls", () => {
  test("prints a table", async () => {
    const result = await runGhp(["ls"], {
      responses: { anonymous: itemsPage({ nodes: [DRAFT_NODE, ISSUE_NODE], totalCount: 2 }) },
    });
    expect(result.exitCode).toBe(0);
    const rows = result.stdout.trimEnd().split("\n");
    expect(rows.map((row) => row.trim().split(/ {2,}/))).toEqual([
      ["ID", "Status", "Kind", "Title"],
      ["123", "Backlog", "draft", "draft title"],
      ["456", "Done", "issue", "issue title"],
    ]);
    expect(result.stderr).toBe("");
  });

  test("reads every page up to the limit", async () => {
    const result = await runGhp(["ls", "--json", "-L", "2", "-q", "status:Backlog"], {
      responses: {
        anonymous: [
          itemsPage({ nodes: [DRAFT_NODE], totalCount: 5, endCursor: "cursor_1" }),
          itemsPage({ nodes: [ISSUE_NODE], totalCount: 5, endCursor: "cursor_2" }),
        ],
      },
    });
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual([DRAFT_ITEM, ISSUE_ITEM]);
    expect(result.stderr).toContain("showing 2 of 5 items");
    const variables = { projectId: "PVT_1", filter: "status:Backlog" };
    expect(result.queries.map((query) => query.variables)).toEqual([
      { ...variables, first: 2 },
      { ...variables, first: 1, after: "cursor_1" },
    ]);
  });
});

describe("show", () => {
  test("prints an item", async () => {
    const result = await runGhp(["show", "123"], {
      responses: { anonymous: { data: { node: DRAFT_NODE } } },
    });
    expect(result.exitCode).toBe(0);
    expect(result.queries).toEqual([{ name: "anonymous", variables: { id: ITEM_ID } }]);
    expect(JSON.parse(result.stdout)).toEqual(DRAFT_ITEM);
  });

  test("fails when the item does not exist", async () => {
    const result = await runGhp(["show", "123"], {
      responses: { anonymous: { data: { node: null } } },
    });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(`Item not found: ${ITEM_ID}`);
  });
});

describe("--field", () => {
  test("sets a field by name", async () => {
    const result = await runGhp(["edit", "123", "--field", " Status = done "], {
      responses: SET_FIELD,
    });
    expect(result.exitCode).toBe(0);
    expect(result.mutations).toEqual([
      {
        name: "UpdateItemValues",
        input: {
          projectId: "PVT_1",
          itemId: ITEM_ID,
          fieldId: "F_status",
          value: { singleSelectOptionId: "O_done" },
        },
      },
    ]);
  });

  test.each([
    { field: "status", error: "Expected --field <name>=<value>" },
    { field: "=done", error: "Expected --field <name>=<value>" },
    { field: "size=S", error: "Unknown field: size" },
    { field: "status=nope", error: "Unknown status option: nope" },
  ])("rejects $field before adding an item", async ({ field, error }) => {
    const result = await runGhp(["add", "task", "--field", field], {
      responses: { ...CREATE_DRAFT, ...SET_FIELD },
    });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(error);
    expect(result.mutations).toEqual([]);
  });
});

describe("add", () => {
  test("creates a draft item and sets its status", async () => {
    const result = await runGhp(["add", "task", "--body", "details", "--status", "backlog"], {
      responses: { ...CREATE_DRAFT, ...SET_FIELD },
    });
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ id: ITEM_ID, title: "task", status: "backlog" });
    expect(result.mutations).toEqual([
      { name: "CreateDraftItem", input: { projectId: "PVT_1", title: "task", body: "details" } },
      {
        name: "UpdateItemValues",
        input: {
          projectId: "PVT_1",
          itemId: ITEM_ID,
          fieldId: "F_status",
          value: { singleSelectOptionId: "O_backlog" },
        },
      },
    ]);
  });

  test("reports the new item when setting a field fails", async () => {
    const result = await runGhp(["add", "task", "--status", "backlog"], {
      responses: {
        ...CREATE_DRAFT,
        UpdateItemValues: { errors: [{ message: "option not found" }] },
      },
    });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(`Added ${ITEM_ID}\n`);
    expect(result.stderr).toContain("option not found");
    expect(result.stdout).toBe("");
  });

  test("adds an existing issue", async () => {
    const result = await runGhp(["add", "https://github.com/octo/repo/issues/1"], {
      responses: ADD_ITEM,
    });
    expect(result.exitCode).toBe(0);
    expect(result.mutations).toEqual([
      { name: "AddItem", input: { projectId: "PVT_1", contentId: "I_1" } },
    ]);
  });

  test.each([
    ["--body", "details"],
    ["--body", ""],
    ["--body-file", "body.md"],
  ])("rejects %s %j for an existing issue", async (flag, value) => {
    const url = "https://github.com/octo/repo/issues/1";
    const result = await runGhp(["add", url, flag, value], { responses: ADD_ITEM });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Cannot set a body when adding an existing issue");
    expect(result.mutations).toEqual([]);
  });
});

describe("edit", () => {
  test("keeps the title when only the body changes", async () => {
    const result = await runGhp(["edit", "123", "--body", "new body"], { responses: EDIT_DRAFT });
    expect(result.exitCode).toBe(0);
    expect(result.mutations).toEqual([
      {
        name: "EditDraftIssueItem",
        input: { draftIssueId: "DI_1", title: "old title", body: "new body" },
      },
    ]);
  });

  test("keeps the body when only the title changes", async () => {
    const result = await runGhp(["edit", "123", "--title", "new title"], { responses: EDIT_DRAFT });
    expect(result.exitCode).toBe(0);
    expect(result.mutations).toEqual([
      {
        name: "EditDraftIssueItem",
        input: { draftIssueId: "DI_1", title: "new title", body: "old body" },
      },
    ]);
  });

  test("clears the body", async () => {
    const result = await runGhp(["edit", "123", "--body", ""], { responses: EDIT_DRAFT });
    expect(result.exitCode).toBe(0);
    expect(result.mutations).toEqual([
      { name: "EditDraftIssueItem", input: { draftIssueId: "DI_1", title: "old title", body: "" } },
    ]);
  });

  test("rejects an empty title", async () => {
    const result = await runGhp(["edit", "123", "--title", ""], { responses: EDIT_DRAFT });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Title cannot be empty");
    expect(result.mutations).toEqual([]);
  });
});

describe("field values", () => {
  test("edit sets a field", async () => {
    const result = await runGhp(["edit", "123", "--status", "done"], { responses: SET_FIELD });
    expect(result.exitCode).toBe(0);
    expect(result.mutations).toEqual([
      {
        name: "UpdateItemValues",
        input: {
          projectId: "PVT_1",
          itemId: ITEM_ID,
          fieldId: "F_status",
          value: { singleSelectOptionId: "O_done" },
        },
      },
    ]);
  });

  test.each([
    { args: ["edit", "123", "--status", ""], error: "Unknown status option" },
    { args: ["edit", "123", "--priority", ""], error: "Unknown field: priority" },
    { args: ["add", "task", "--status", ""], error: "Unknown status option" },
    { args: ["edit", "123"], error: "Nothing to edit" },
  ])("rejects $args", async ({ args, error }) => {
    const result = await runGhp(args, { responses: { ...CREATE_DRAFT, ...SET_FIELD } });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(error);
    expect(result.stdout).toBe("");
    expect(result.mutations).toEqual([]);
  });
});

describe("body from a file", () => {
  const BODY = "## Context\n\n- `code` and $HOME\n";

  test("reads a file", async () => {
    const path = writeBodyFile(BODY);
    const added = await runGhp(["add", "task", "--body-file", path], { responses: CREATE_DRAFT });
    expect(added.exitCode).toBe(0);
    expect(added.mutations).toEqual([
      { name: "CreateDraftItem", input: { projectId: "PVT_1", title: "task", body: BODY } },
    ]);

    const edited = await runGhp(["edit", "123", "--body-file", path], { responses: EDIT_DRAFT });
    expect(edited.exitCode).toBe(0);
    expect(edited.mutations).toEqual([
      {
        name: "EditDraftIssueItem",
        input: { draftIssueId: "DI_1", title: "old title", body: BODY },
      },
    ]);
  });

  test("rejects an empty file", async () => {
    const path = writeBodyFile("");
    const result = await runGhp(["edit", "123", "--body-file", path], { responses: EDIT_DRAFT });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(`Body is empty: ${path}`);
    expect(result.mutations).toEqual([]);
  });

  test("rejects --body together with --body-file", async () => {
    const result = await runGhp(
      ["edit", "123", "--body", "details", "--body-file", writeBodyFile(BODY)],
      { responses: EDIT_DRAFT },
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Use only one of --body and --body-file");
    expect(result.mutations).toEqual([]);
  });
});

describe("mv, archive, delete", () => {
  test("mv sets the status", async () => {
    const result = await runGhp(["mv", "123", "done"], { responses: SET_FIELD });
    expect(result.exitCode).toBe(0);
    expect(result.mutations).toEqual([
      {
        name: "UpdateItemValues",
        input: {
          projectId: "PVT_1",
          itemId: ITEM_ID,
          fieldId: "F_status",
          value: { singleSelectOptionId: "O_done" },
        },
      },
    ]);
  });

  test("archive archives the item", async () => {
    const result = await runGhp(["archive", "123"], { responses: ARCHIVE_ITEM });
    expect(result.exitCode).toBe(0);
    expect(result.mutations).toEqual([
      { name: "ArchiveProjectItem", input: { projectId: "PVT_1", itemId: ITEM_ID } },
    ]);
  });

  test("delete deletes the item", async () => {
    const result = await runGhp(["delete", "123"], { responses: DELETE_ITEM });
    expect(result.exitCode).toBe(0);
    expect(result.mutations).toEqual([
      { name: "DeleteProjectItem", input: { projectId: "PVT_1", itemId: ITEM_ID } },
    ]);
  });

  test.each(["123 456", "123abc", ""])("delete rejects the ID %j", async (id) => {
    const result = await runGhp(["delete", id], { responses: DELETE_ITEM });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Expected numeric item ID");
    expect(result.mutations).toEqual([]);
  });
});

describe("reorder", () => {
  test("moves an item to the top", async () => {
    const result = await runGhp(["reorder", "123", "--top"], { responses: REORDER });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe(`Moved ${ITEM_ID} to top\n`);
    expect(result.mutations).toEqual([
      { name: "ReorderItem", input: { projectId: "PVT_1", itemId: ITEM_ID } },
    ]);
  });

  test("moves an item after another item", async () => {
    const result = await runGhp(["reorder", "123", "--after", "456"], { responses: REORDER });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe(`Moved ${ITEM_ID} after ${OTHER_ITEM_ID}\n`);
    expect(result.mutations).toEqual([
      {
        name: "ReorderItem",
        input: { projectId: "PVT_1", itemId: ITEM_ID, afterId: OTHER_ITEM_ID },
      },
    ]);
  });

  test.each([
    { name: "no position", args: ["123"], error: "Usage: ghp reorder" },
    {
      name: "both positions",
      args: ["123", "--top", "--after", "456"],
      error: "Usage: ghp reorder",
    },
    {
      name: "both positions with an empty ID",
      args: ["123", "--top", "--after", ""],
      error: "Usage: ghp reorder",
    },
    { name: "a missing item ID", args: ["--top"], error: "Usage: ghp reorder" },
    {
      name: "a missing ID after --after",
      args: ["123", "--after"],
      error: "Missing value for --after",
    },
    { name: "a bad item ID", args: ["abc", "--top"], error: "got: abc" },
    { name: "a bad ID after --after", args: ["123", "--after", "abc"], error: "got: abc" },
  ])("rejects $name", async ({ args, error }) => {
    const result = await runGhp(["reorder", ...args], { responses: REORDER });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(error);
    expect(result.stdout).toBe("");
    expect(result.mutations).toEqual([]);
  });

  test("reports an error from the API", async () => {
    const result = await runGhp(["reorder", "123", "--top"], {
      responses: { ReorderItem: { errors: [{ message: "item not found" }] } },
    });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("item not found");
    expect(result.stdout).toBe("");
  });
});

describe("environment", () => {
  test.each(["CLICOLOR_FORCE", "GH_FORCE_TTY"])("reads gh output with %s set", async (name) => {
    const result = await runGhp(["add", "task"], {
      responses: CREATE_DRAFT,
      env: { [name]: "1" },
    });
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ id: ITEM_ID, title: "task" });
  });
});

describe("gh failures", () => {
  test("reports an error from the API", async () => {
    const result = await runGhp(["mv", "123", "done"], {
      responses: { UpdateItemValues: { errors: [{ message: "item not found" }] } },
    });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("item not found");
    expect(result.stdout).toBe("");
  });

  test("reports a killed gh", async () => {
    const ghDir = fileURLToPath(new URL("./fixtures/killed-gh", import.meta.url));
    const result = await runGhp(["mv", "123", "done"], { ghDir });
    expect(result.exitCode).toBe(137);
    expect(result.stderr).toContain("gh was killed by SIGKILL");
    expect(result.stdout).toBe("");
  });
});
