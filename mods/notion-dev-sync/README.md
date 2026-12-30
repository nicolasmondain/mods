# Notion Dev

A page in the left rail of n8n Werk for the Notion tasks assigned to you: choose the Werk project of each one, then open a project's tasks from the top of its board.

It only reads Notion, and starts nothing yet.

## Before you start

- Notion, connected in n8n Werk as an MCP server named `notion`. The mod sees what that account sees.
- One or more Notion databases with a title, a person and a status. The status must be a **Select** property: Notion's own **Status** type does not work yet.
- A settings file, described [below](#settings).

To install the mod, follow the [steps in the main README](../../README.md#install-a-mod).

## Use it

Open **Notion Dev** in the left rail. The tasks are in groups:

- **To start**: the tasks with one of your ready statuses, each with its project. Another project is saved as soon as you choose it.
- **On a board**: the tasks linked to a card, which you can open from here.
- **Not to start**, **Closed in Notion**, **Removed or reassigned** and **Not sure yet**: the others, folded, each with its reason.

At the top of a project's board, a button such as **3 Notion tasks** opens the list of its tasks to start. Choosing one opens its Notion page. The same list is in the project's ••• menu, under **Notion tasks…**.

The mod checks Notion every 5 minutes, and when you press **Check now**.

## Settings

Create a file named `notion-dev-sync.json` in the mods folder, next to the mod's folder. It is not inside it, so that an update leaves it alone.

```json
{
  "me": "user://11111111-2222-3333-4444-555555555555",
  "defaultProject": "my-app",
  "databases": {
    "task": {
      "label": "Task",
      "url": "collection://66666666-7777-8888-9999-000000000000",
      "title": "Task name",
      "person": "Owner",
      "status": "Stage",
      "ready": ["To do"],
      "closed": ["Done", "Dropped"],
      "ignore": {"property": "Kind", "values": ["Time off"]}
    }
  },
  "startedElsewhere": {"name": "My other app", "file": "~/my-other-app/tasks.json"}
}
```

| Name | What to write |
| --- | --- |
| `me` | Your address in Notion. It tells a task given to someone else from one that was moved. |
| `defaultProject` | The name of the Werk project where new tasks go. |
| `databases` | One entry per database, under a name of your choice. Keep that name: the tasks already seen are stored with it. |
| `label` | The word shown before the status of a task. |
| `url` | The address of the database's data source. |
| `title`, `person`, `status` | The names of the properties that hold the title, the person in charge and the status. |
| `ready` | The statuses of a task you can start. |
| `closed` | The statuses of a finished task. |
| `ignore` | Optional. A task with one of these values is never to start. |
| `startedElsewhere` | Optional. Another app where you start tasks: a task is not to start when this file has the ID of its page, in a link or not. The file must be text, such as JSON: a database file does not work. |

To find the two addresses, ask an agent in n8n Werk, with a link to your database: "Give me the `collection://` address of this Notion database, and my own `user://` address."

The file is read at each check. When something is wrong in it, the page says what, and keeps the last list. After a restart, the list comes back once the file is right.

## Limits

- n8n Werk draws three buttons at most for a mod, and one is kept for the default project. The other projects have the ••• menu.
- The list of a board shows 50 tasks at most, and says so. The page has them all.
- Linking a task to a card has no button yet. An agent can do it with the mod's `attach` method, which takes the `id` of the Notion page and the `threadId` of the card.
- If you rename the default project in n8n Werk, change its name in the settings too. Until then, its tasks wait for a project.
- Use it on one computer. If it runs on two with the same n8n Werk account, a project chosen on one can go back to the default one after a restart.
- Tested on macOS with n8n Werk 0.1.112. Windows and Linux are untested.

## Permissions and data

- `ui.slots`: show the page, the buttons and the menu entry.
- `mcp.read`: read Notion, with `notion-query-data-sources` and `notion-fetch` only.
- `workspace.read`: list your projects and their threads.

The title, status and address of each task, the value that made it ignored, and your choices, are kept in the data of n8n Werk, closed and removed tasks included. If you are signed in to an n8n Werk account, its sync copies them there too. In the file of `startedElsewhere`, the mod only looks for page IDs.

## Tests

They load the TypeScript files as they are, so they need Node 22.18 or later.

```sh
node --test tasks.test.mjs
```
