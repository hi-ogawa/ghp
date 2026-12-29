# ghp

Ergonomic CLI wrapper for GitHub Projects.

## Install

```bash
npm install -g github:hi-ogawa/ghp
# or with Vite+
vp install -g @hiogawa/ghp@github:hi-ogawa/ghp
```

The package is installed from GitHub, not from the npm registry, so `vp update -g` cannot update it. To update, run the same install command again.

Requires Node.js 18 or newer and the GitHub CLI (`gh`) with project access.

## Setup

Authenticate with `gh`:

```bash
gh auth login -s project
```

Initialize project metadata:

```bash
ghp setup https://github.com/users/OWNER/projects/PROJECT_NUMBER
ghp setup https://github.com/orgs/ORG/projects/PROJECT_NUMBER
ghp status
```

Config is stored at `$GHP_CONFIG` when set, otherwise at:

```text
~/.config/ghp/config.json
```

## Commands

### Setup

Initialize the default project and cache its field metadata:

```bash
ghp setup https://github.com/users/OWNER/projects/PROJECT_NUMBER
ghp setup https://github.com/orgs/ORG/projects/PROJECT_NUMBER
```

URLs copied from a project view, such as `/views/1`, are also accepted.

### Status

```bash
ghp status
```

Shows the configured project, whether it is public or private, the config path, and the discovered field values. The visibility is read live from GitHub, so it shows `unknown` when the lookup fails.

### Add Item

```bash
ghp add "task title" --status backlog
ghp add "task title" --body "details here" --status ready
ghp add https://github.com/org/repo/issues/123 --status ready
ghp add "urgent fix" --status ready --priority P0
ghp add "book flights" --field area=personal
```

Use `--field <name>=<value>` (or `-f`) to set any single-select field. Repeat it to set several fields. Quote names or values that contain spaces, such as `--field "target release=next minor"`.

### List Items

```bash
ghp ls
ghp ls -q "status:Backlog"
ghp ls -q 'status:"In progress"'
ghp ls --json
ghp ls -L 200
```

The table has an Area column when the project has a single-select field named `Area`. The `--json` output always includes `area`, which is empty when the item has no area.

### Show Item

Accepts browser URL numeric `itemId` or `PVTI_` node ID:

```bash
ghp show 123456789
ghp show PVTI_exampleNodeId
```

### Edit Item

```bash
ghp edit 123456789 --title "new title"
ghp edit 123456789 --body "updated description"
ghp edit 123456789 --status "in progress" --priority P1
ghp edit 123456789 --field area=work --field size=S
```

`--field` works the same way as in `ghp add`. Use `--body ""` to clear the body.

For long or Markdown bodies, write the body to a file and pass it with `--body-file <path>`. This works in both `ghp add` and `ghp edit`, and the shell does not execute or expand the content:

```bash
cat > body.md <<'EOF'
## Context

- `literal backticks stay literal`
- $HOME does not expand
EOF
ghp edit 123456789 --body-file body.md
```

Prefer this over `--body "$(cat body.md)"`. On some machines a long command-line argument gets the `node` process killed at startup, which exits with 137 and prints nothing.

Do not put Markdown with backticks inside a double-quoted shell argument directly.

### Move Item

```bash
ghp mv 123456789 done
ghp mv 123456789 "in progress"
```

### Reorder Item

Move an item to the top of the project, or to the position right after another item:

```bash
ghp reorder 123456789 --top
ghp reorder 123456789 --after 987654321
```

The order belongs to the whole project, so `--top` places the item above every other item, not only those with the same status. `ghp ls` lists items in this order.

### Archive / Delete

```bash
ghp archive 123456789
ghp delete 123456789
```

### ID Conversion

```bash
ghp id 123456789
ghp id PVTI_exampleNodeId
```

## Field Values

Run `ghp setup` to initialize project metadata, including available fields and options. Run `ghp status` to inspect the configured project and discovered field values. Run `ghp setup` again after adding or changing a field on GitHub, because `ghp` reads field names and options from its saved config.

Typical values:

- **Status**: `Backlog`, `Ready`, `In progress`, `In review`, `Done`
- **Priority**: `P0`, `P1`, `P2`
- **Size**: `XS`, `S`, `M`, `L`, `XL`
- **Area**: `Work`, `Personal`

All field value arguments are matched case-insensitively: `done`, `Done`, and `DONE` all work.

## Development

Test locally on checkout source

```sh
pnpm install
pnpm vp config

# optionally make this checkout available as the global CLI while developing
pnpm link --global

# run from checkout source
pnpm cli --help
pnpm lint-check
pnpm test

# run with global link
ghp --help
```
