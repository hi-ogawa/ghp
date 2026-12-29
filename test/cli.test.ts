import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, onTestFinished, test } from "vite-plus/test";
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

function writeBodyFile(content: string): string {
  const dir = mkdtempSync(join(tmpdir(), "ghp-test-body-"));
  onTestFinished(() => rmSync(dir, { recursive: true }));
  const path = join(dir, "body.md");
  writeFileSync(path, content);
  return path;
}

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

  test.each([
    ["--body", "details"],
    ["--body", ""],
    ["--body", "-"],
    ["--body-file", "body.md"],
    ["--body-file", "-"],
  ])("rejects %s %j for an existing issue without waiting for stdin", async (flag, value) => {
    const url = "https://github.com/octo/repo/issues/1";
    const result = await runGhp(["add", url, flag, value], {
      responses: ADD_ITEM,
      stdin: new PassThrough(), // never ends
    });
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

describe("body from a file or stdin", () => {
  const BODY = "## Context\n\n- `code` and $HOME\n";

  function createdDraft(body: string) {
    return { name: "CreateDraftItem", input: { projectId: "PVT_1", title: "task", body } };
  }

  function editedDraft(body: string) {
    return {
      name: "EditDraftIssueItem",
      input: { draftIssueId: "DI_1", title: "old title", body },
    };
  }

  test("reads a file", async () => {
    const path = writeBodyFile(BODY);
    const added = await runGhp(["add", "task", "--body-file", path], { responses: CREATE_DRAFT });
    expect(added.exitCode).toBe(0);
    expect(added.mutations).toEqual([createdDraft(BODY)]);

    const edited = await runGhp(["edit", "123", "--body-file", path], { responses: EDIT_DRAFT });
    expect(edited.exitCode).toBe(0);
    expect(edited.mutations).toEqual([editedDraft(BODY)]);
  });

  test.each(["--body", "--body-file"])("reads stdin with %s -", async (flag) => {
    const added = await runGhp(["add", "task", flag, "-"], {
      responses: CREATE_DRAFT,
      stdin: BODY,
    });
    expect(added.exitCode).toBe(0);
    expect(added.mutations).toEqual([createdDraft(BODY)]);

    const edited = await runGhp(["edit", "123", flag, "-"], { responses: EDIT_DRAFT, stdin: BODY });
    expect(edited.exitCode).toBe(0);
    expect(edited.mutations).toEqual([editedDraft(BODY)]);
  });

  test("waits for delayed stdin", async () => {
    async function* delayedBody() {
      // long enough for ghp to start and read the pipe while it is still empty
      await sleep(1000);
      yield BODY;
    }
    const result = await runGhp(["add", "task", "--body", "-"], {
      responses: CREATE_DRAFT,
      stdin: Readable.from(delayedBody()),
    });
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
    expect(result.mutations).toEqual([createdDraft(BODY)]);
  });

  test("reads a large body from stdin", async () => {
    // 100 KB, more than a pipe holds at once, with characters that chunks can split
    const body = "日本語\n".repeat(10_000);
    const result = await runGhp(["add", "task", "--body", "-"], {
      responses: CREATE_DRAFT,
      stdin: body,
    });
    expect(result.exitCode).toBe(0);
    expect(result.mutations).toEqual([createdDraft(body)]);
  });

  test("rejects an empty file", async () => {
    const path = writeBodyFile("");
    const result = await runGhp(["edit", "123", "--body-file", path], { responses: EDIT_DRAFT });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(`Body is empty: ${path}`);
    expect(result.mutations).toEqual([]);
  });

  test("rejects empty stdin", async () => {
    const result = await runGhp(["edit", "123", "--body", "-"], {
      responses: EDIT_DRAFT,
      stdin: "",
    });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Body is empty: stdin");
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
