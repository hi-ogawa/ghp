import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vite-plus/test";
import { ITEM_ID, runGhp } from "./helpers/run-ghp.ts";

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

  test("adds an existing issue", async () => {
    const result = await runGhp(["add", "https://github.com/octo/repo/issues/1"], {
      responses: ADD_ITEM,
    });
    expect(result.exitCode).toBe(0);
    expect(result.mutations).toEqual([
      { name: "AddItem", input: { projectId: "PVT_1", contentId: "I_1" } },
    ]);
  });

  test("rejects a body for an existing issue", async () => {
    const url = "https://github.com/octo/repo/issues/1";
    const result = await runGhp(["add", url, "--body", "details"], { responses: ADD_ITEM });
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
