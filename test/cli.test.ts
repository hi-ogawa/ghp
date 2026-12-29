import { describe, expect, test } from "vite-plus/test";
import { ITEM_ID, runGhp } from "./helper.ts";

const ITEM_CREATE = { "project item-create": { stdout: JSON.stringify({ id: ITEM_ID }) } };
const ITEM_ADD = { "project item-add": { stdout: JSON.stringify({ id: ITEM_ID }) } };
const ITEM_EDIT = { "project item-edit": {} };
const DRAFT_ITEM = {
  "api graphql": {
    stdout: JSON.stringify({
      data: {
        node: {
          id: ITEM_ID,
          content: { __typename: "DraftIssue", id: "DI_1", title: "old title", body: "old body" },
        },
      },
    }),
  },
};

const EDIT_DRAFT = ["project", "item-edit", "--id", "DI_1", "--project-id", "PVT_1"];
const SET_BACKLOG = [
  ...["project", "item-edit", "--id", ITEM_ID, "--project-id", "PVT_1"],
  ...["--field-id", "F_status", "--single-select-option-id", "O_backlog"],
];

describe("add", () => {
  test("creates a draft item and sets its status", async () => {
    const result = await runGhp(["add", "task", "--body", "details", "--status", "backlog"], {
      ...ITEM_CREATE,
      ...ITEM_EDIT,
    });
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ id: ITEM_ID, title: "task", status: "backlog" });
    expect(result.projectCalls).toEqual([
      [
        ...["project", "item-create", "1", "--owner", "octo"],
        ...["--title", "task", "--body", "details", "--format", "json"],
      ],
      SET_BACKLOG,
    ]);
  });

  test("adds an existing issue", async () => {
    const url = "https://github.com/octo/repo/issues/1";
    const result = await runGhp(["add", url], ITEM_ADD);
    expect(result.exitCode).toBe(0);
    expect(result.projectCalls).toEqual([
      ["project", "item-add", "1", "--owner", "octo", "--url", url, "--format", "json"],
    ]);
  });

  test("rejects a body for an existing issue", async () => {
    const url = "https://github.com/octo/repo/issues/1";
    const result = await runGhp(["add", url, "--body", "details"], ITEM_ADD);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Cannot set a body when adding an existing issue");
    expect(result.projectCalls).toEqual([]);
  });
});

describe("edit", () => {
  test("keeps the title when only the body changes", async () => {
    const result = await runGhp(["edit", "123", "--body", "new body"], {
      ...DRAFT_ITEM,
      ...ITEM_EDIT,
    });
    expect(result.exitCode).toBe(0);
    expect(result.projectCalls).toEqual([
      [...EDIT_DRAFT, "--title", "old title", "--body", "new body"],
    ]);
  });

  test("keeps the body when only the title changes", async () => {
    const result = await runGhp(["edit", "123", "--title", "new title"], {
      ...DRAFT_ITEM,
      ...ITEM_EDIT,
    });
    expect(result.exitCode).toBe(0);
    expect(result.projectCalls).toEqual([[...EDIT_DRAFT, "--title", "new title"]]);
  });

  test("clears the body", async () => {
    const result = await runGhp(["edit", "123", "--body", ""], { ...DRAFT_ITEM, ...ITEM_EDIT });
    expect(result.exitCode).toBe(0);
    expect(result.projectCalls).toEqual([[...EDIT_DRAFT, "--title", "old title", "--body", ""]]);
  });

  test("rejects an empty title", async () => {
    const result = await runGhp(["edit", "123", "--title", ""], { ...DRAFT_ITEM, ...ITEM_EDIT });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Title cannot be empty");
    expect(result.projectCalls).toEqual([]);
  });
});

describe("gh failures", () => {
  test("reports an error from gh", async () => {
    const result = await runGhp(["mv", "123", "done"], {
      "project item-edit": { exitCode: 1, stderr: "GraphQL: item not found\n" },
    });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("item not found");
    expect(result.stdout).toBe("");
  });

  test("reports a killed gh", async () => {
    const result = await runGhp(["mv", "123", "done"], {
      "project item-edit": { signal: "SIGKILL" },
    });
    expect(result.exitCode).toBe(137);
    expect(result.stderr).toContain("gh was killed by SIGKILL");
    expect(result.stdout).toBe("");
  });
});
