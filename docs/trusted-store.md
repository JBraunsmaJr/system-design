# Trusted store: design and progress

This is the working design for the store's next access model. It records what was decided and why, what is built, and what is left, so the work can be picked up from the repository alone.

## Why

The store was built so the server could not read documents: every document was encrypted in the browser, and access meant holding a wrapped key. That protected against the server itself. It also meant:

- a new member waited until an existing member's browser was online to hand them the key,
- an administrator could not see or manage what the store held,
- every person on a store shared one workspace and one key, so teams could not be separated,
- each person had device enrollment and a recovery code to manage.

The teams using the store run it themselves, inside their own network, for one organization. For them the threat is traffic being read in transit, which TLS covers. The server is theirs, and they want it to behave like one.

## The model

The server is trusted. It stores documents as they are and decides every request from the signed-in person's role. Protection comes from TLS, the network boundary, disk and database encryption, and the audit trail.

- **Workspaces** hold documents. A store has as many as it needs.
- **Roles** are per workspace: `viewer`, `editor`, `owner`. Each may do everything the one before it may.
- **People get a role two ways:** individually, or because an identity-provider group they are in is mapped to a role in that workspace. Group membership is read from each sign-in and never stored, so access through a group needs nobody's approval and ends when the group membership does.
- **A person's role is the highest** of their individual role, their groups' roles, and `owner` if they are a store administrator. A role is a grant, never a restriction.
- **Store administrators** can do everything in every workspace, and are the only ones who can archive workspaces, purge documents, and place legal holds.

| Action                                          | Viewer | Editor | Owner | Administrator |
| ----------------------------------------------- | :----: | :----: | :---: | :-----------: |
| See the workspace, its members, its documents   |   ✓    |   ✓    |   ✓   |       ✓       |
| Create and edit documents                       |        |   ✓    |   ✓   |       ✓       |
| Delete documents, restore retained ones         |        |   ✓    |   ✓   |       ✓       |
| Rename the workspace, manage members and groups |        |        |   ✓   |       ✓       |
| Archive or restore a workspace                  |        |        |       |       ✓       |
| Purge documents, place legal holds              |        |        |       |       ✓       |

An archived workspace is hidden from its members and cannot be changed. Administrators can still read it, to decide whether to restore it.

Moving a document between workspaces needs the right to delete in the source and to write in the destination.

Access is per workspace only. There is no per-document sharing; if two groups need different documents, they need different workspaces.

## What this gives up

- A stolen database backup is readable unless disk or database encryption covers it.
- Store administrators can read documents.
- Tampering with stored documents is not detected by the client; the database's access controls and the audit trail are what guard against it.

## Where the rules live

| File                                    | What it is                                                                        |
| --------------------------------------- | --------------------------------------------------------------------------------- |
| `store/src/permissions.ts`              | The rules above. Pure: no I/O, no dependencies.                                   |
| `store/src/permissions.verify.ts`       | Every role against every action, with the expected answers written out.           |
| `store/src/workspaces.ts`               | The storage contract, and the in-memory implementation.                           |
| `store/src/postgresWorkspaces.ts`       | The PostgreSQL implementation.                                                    |
| `scripts/verify-workspaces-contract.ts` | One suite run against both implementations.                                       |
| `store/schema.sql`                      | `workspaces`, `workspace_members`, `workspace_group_roles`, `workspace_visitors`. |

Route handlers must not decide access themselves. They load the grants with `grantsFor` and ask `canInWorkspace`.

## The API

Served under `/v2`, beside the existing API, which is unchanged. Sign-in still goes through `/v1/auth/...`; both APIs share one session.

| Route                                                                                                                          | Needs                               | What it does                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /v2/health`                                                                                                               | nothing                             | Says the store is in trusted mode. No sign-in needed.                                                                                                                                                                                                                                                                                                        |
| `GET /v2/me`                                                                                                                   | signed in                           | The caller, their groups, and what they may do store-wide                                                                                                                                                                                                                                                                                                    |
| `GET /v2/workspaces`                                                                                                           | signed in                           | The caller's workspaces, each with their role                                                                                                                                                                                                                                                                                                                |
| `POST /v2/workspaces`                                                                                                          | administrator                       | Create one. The creator becomes its first owner.                                                                                                                                                                                                                                                                                                             |
| `GET /v2/workspaces/:id`                                                                                                       | viewer                              | One workspace                                                                                                                                                                                                                                                                                                                                                |
| `PATCH /v2/workspaces/:id`                                                                                                     | owner                               | Rename it                                                                                                                                                                                                                                                                                                                                                    |
| `POST /v2/workspaces/:id/archive`, `/restore`                                                                                  | administrator                       | Hide it from its members, or bring it back                                                                                                                                                                                                                                                                                                                   |
| `GET /v2/workspaces/:id/members`                                                                                               | viewer                              | Members and group mappings                                                                                                                                                                                                                                                                                                                                   |
| `PUT`, `DELETE /v2/workspaces/:id/members/:user`                                                                               | owner                               | Add someone, change their role, remove them                                                                                                                                                                                                                                                                                                                  |
| `PUT /v2/workspaces/:id/groups`, `DELETE …?group=`                                                                             | owner                               | Map a group to a role, change it, remove it. The group is named in the body or the query, never the path: a proxy serving the store under a prefix would rewrite a name that contains a slash                                                                                                                                                                |
| `GET /v2/workspaces/:id/people?query=`                                                                                         | owner                               | Find people to add, by name                                                                                                                                                                                                                                                                                                                                  |
| `GET /v2/workspaces/:id/documents`                                                                                             | viewer                              | List documents (`?deleted=true` needs editor)                                                                                                                                                                                                                                                                                                                |
| `POST /v2/workspaces/:id/documents`                                                                                            | editor                              | Create a document                                                                                                                                                                                                                                                                                                                                            |
| `GET /v2/documents/:doc`                                                                                                       | viewer                              | The document and every update                                                                                                                                                                                                                                                                                                                                |
| `PATCH /v2/documents/:doc`                                                                                                     | editor                              | Retitle it, or move it to another workspace                                                                                                                                                                                                                                                                                                                  |
| `DELETE /v2/documents/:doc`, `POST .../restore`                                                                                | editor                              | Soft-delete it; restore it while it is retained                                                                                                                                                                                                                                                                                                              |
| `GET /v2/documents/:doc/updates?since=`                                                                                        | viewer                              | Updates after a version                                                                                                                                                                                                                                                                                                                                      |
| `POST /v2/documents/:doc/updates`, `.../compact`                                                                               | editor                              | Append an update; replace the log with a snapshot                                                                                                                                                                                                                                                                                                            |
| `PUT`, `DELETE /v2/documents/:doc/hold`                                                                                        | administrator                       | Place or release a legal hold                                                                                                                                                                                                                                                                                                                                |
| `POST /v2/documents/:doc/purge`                                                                                                | administrator                       | Remove a document for good                                                                                                                                                                                                                                                                                                                                   |
| `GET /v2/workspaces/:id/team`, `.../updates?since=`                                                                            | viewer                              | The team the workspace's documents share, and its updates after a version                                                                                                                                                                                                                                                                                    |
| `GET /v2/documents/:doc/presentation`                                                                                          | viewer                              | Who is presenting one of the document's demos, and which beat they are on (`wait=` holds the reply until it changes)                                                                                                                                                                                                                                         |
| `PUT`, `DELETE /v2/documents/:doc/presentation`                                                                                | editor                              | Present or move to a beat; stop presenting                                                                                                                                                                                                                                                                                                                   |
| `GET /v2/documents/:doc/poker`                                                                                                 | viewer                              | The document's planning poker session: who is in it, which item is being estimated and who has voted. Nobody else's vote is included until the round is revealed (`wait=` holds the reply until it changes)                                                                                                                                                  |
| `PUT`, `DELETE /v2/documents/:doc/poker`                                                                                       | editor                              | Join, choose an item, vote, record the agreed number, leave; end the session for everyone. Revealing the votes and calling another round are for the session's host: whoever started it, or whoever has been in it longest once they leave                                                                                                                   |
| `GET`, `PUT`, `DELETE /v2/workspaces/:id/poker`                                                                                | viewer to read, editor to take part | The same for the workspace's own session, held from its board for the work that belongs to it                                                                                                                                                                                                                                                                |
| `GET`, `POST /v2/documents/:doc/feedback`                                                                                      | viewer                              | Read the feedback left on the document's demos; leave some (kept beside the document, capped per document and per person)                                                                                                                                                                                                                                    |
| `PATCH /v2/documents/:doc/feedback/:item`                                                                                      | editor                              | Resolve or reopen an item, or record the requirement made from it                                                                                                                                                                                                                                                                                            |
| `DELETE /v2/documents/:doc/feedback/:item`                                                                                     | viewer                              | Remove an item: a viewer only their own, an editor any                                                                                                                                                                                                                                                                                                       |
| `GET`, `POST /v2/documents/:doc/comments`                                                                                      | viewer                              | Read the comments on the document's requirement items (`?since=&wait=` holds the read until something changes); comment or reply (kept beside the document, capped per document, person and thread)                                                                                                                                                          |
| `PATCH /v2/documents/:doc/comments/:comment`                                                                                   | viewer                              | Resolve or reopen a thread that needs resolution, or change its kind: an editor, or whoever started the thread                                                                                                                                                                                                                                               |
| `DELETE /v2/documents/:doc/comments/:comment`, `DELETE /v2/documents/:doc/comments?itemId=`                                    | editor                              | Remove a comment (a thread goes with its replies), or everything said about one item; `PUT /v2/documents/:doc/comments?itemId=` points what was said about an item at its new id                                                                                                                                                                             |
| `GET /v2/documents/:doc/people`                                                                                                | viewer                              | Who a comment can mention: the people added to the workspace by name, whoever has opened it in the last 90 days, and whoever has commented on the document. A `POST` to comments takes their ids as `mentions`                                                                                                                                               |
| `GET`, `PATCH`, `DELETE /v2/me/notifications`, `PATCH`, `DELETE /v2/me/notifications/:id`                                      | signed in                           | The comments that mention the caller, the workspace tickets given to them, the ones no longer blocked and the GitLab tokens running out in workspaces they own, with whether each was read: mark one or all read, dismiss one or all. Kept in a log of the caller's own; only notifications whose document or workspace the caller may still read are listed |
| `POST /v2/workspaces/:id/team/updates`, `.../compact`                                                                          | editor                              | Append a team update; replace the team's log with a snapshot                                                                                                                                                                                                                                                                                                 |
| `GET /v2/workspaces/:id/demos`, `.../updates?since=`                                                                           | viewer                              | The workspace's own demos, and their updates after a version                                                                                                                                                                                                                                                                                                 |
| `POST /v2/workspaces/:id/demos/updates`, `.../compact`                                                                         | editor                              | Append a demos update; replace the demos' log with a snapshot                                                                                                                                                                                                                                                                                                |
| `GET /v2/workspaces/:id/security`, `.../updates?since=`                                                                        | viewer                              | The workspace's security record (services, scans, decisions), and its updates after a version                                                                                                                                                                                                                                                                |
| `POST /v2/workspaces/:id/security/updates`, `.../compact`                                                                      | editor                              | Append a security update; replace the record's log with a snapshot                                                                                                                                                                                                                                                                                           |
| `GET /v2/workspaces/:id/security/scans/:scan`                                                                                  | viewer                              | What one scan found, compressed. A log of its own for each scan, since a log is compacted into one blob and those have a size limit                                                                                                                                                                                                                          |
| `PUT /v2/workspaces/:id/security/scans/:scan`                                                                                  | editor                              | Keep what a scan found, once: a second write is a `409`. Removing a scan from the record leaves this, so that it can be undone                                                                                                                                                                                                                               |
| `GET /v2/workspaces/:id/work`, `.../updates?since=`, `GET .../work/ids`                                                        | viewer                              | The work that belongs to the workspace (tickets, epics, schedule) and its updates after a version; the prefix of its ids and the next number                                                                                                                                                                                                                 |
| `POST /v2/workspaces/:id/work/updates`, `.../compact`, `POST .../work/ids`                                                     | editor                              | Append a work update; replace the work's log with a snapshot; take the next ids                                                                                                                                                                                                                                                                              |
| `PUT /v2/workspaces/:id/work/ids`                                                                                              | owner                               | Set the prefix the workspace's ids start with                                                                                                                                                                                                                                                                                                                |
| `GET /v2/workspaces/:id/work/history?since=&wait=`                                                                             | viewer                              | What happened to the workspace's items, as the store recorded it: each change of status, sprint or estimate, when, and who sent it                                                                                                                                                                                                                           |
| `PATCH /v2/workspaces/:id/work/history/:entryId`                                                                               | editor                              | Say why an item joined a sprint late; nothing else in the record can be changed                                                                                                                                                                                                                                                                              |
| `GET /v2/workspaces/:id/automation`                                                                                            | owner                               | The workspace's service accounts, and the statuses they may set                                                                                                                                                                                                                                                                                              |
| `POST /v2/workspaces/:id/automation/accounts`                                                                                  | owner                               | Create a service account; its token is in this answer only                                                                                                                                                                                                                                                                                                   |
| `PATCH /v2/workspaces/:id/automation/accounts/:accountId`                                                                      | owner                               | Rename it, or change what it may do                                                                                                                                                                                                                                                                                                                          |
| `DELETE /v2/workspaces/:id/automation/accounts/:accountId`                                                                     | owner                               | Revoke it: its token stops working at once                                                                                                                                                                                                                                                                                                                   |
| `PUT /v2/workspaces/:id/automation/statuses`                                                                                   | owner                               | Choose the statuses automation may set                                                                                                                                                                                                                                                                                                                       |
| `GET /v2/workspaces/:id/automation/items/:itemId`                                                                              | service account                     | An item: its title, status and links                                                                                                                                                                                                                                                                                                                         |
| `POST /v2/workspaces/:id/automation/items/:itemId/links`                                                                       | service account, `links`            | Add a link to an item, such as a pull request                                                                                                                                                                                                                                                                                                                |
| `DELETE /v2/workspaces/:id/automation/items/:itemId/links?url=`                                                                | service account, `links`            | Remove a link by its address                                                                                                                                                                                                                                                                                                                                 |
| `PUT /v2/workspaces/:id/automation/items/:itemId/status`                                                                       | service account, `status`           | Set an item's status to one the workspace allows                                                                                                                                                                                                                                                                                                             |
| `GET /v2/workspaces/:id/gitlab`                                                                                                | viewer                              | Whether the workspace is connected to the store's GitLab; for an owner, also when the token was saved, by whom and when it expires                                                                                                                                                                                                                           |
| `PUT`, `DELETE /v2/workspaces/:id/gitlab/token`, `POST /v2/workspaces/:id/gitlab/test`                                         | owner                               | Save the token GitLab is asked with, once GitLab accepts it; remove it; try it again                                                                                                                                                                                                                                                                         |
| `GET`, `POST /v2/workspaces/:id/gitlab/merge-requests`                                                                         | viewer                              | What GitLab last said about the workspace's merge requests, without asking it; ask it about those linked to the named tickets, where that is too old                                                                                                                                                                                                         |
| `PUT /v2/workspaces/:id/gitlab/settings`                                                                                       | owner                               | Link merge requests by title, move tickets with them, and to which statuses; with `preview`, only say what would move                                                                                                                                                                                                                                        |
| `PUT`, `DELETE /v2/workspaces/:id/gitlab/webhook`                                                                              | owner                               | Save or remove the token GitLab signs its calls with                                                                                                                                                                                                                                                                                                         |
| `POST /v2/workspaces/:id/gitlab/webhook`                                                                                       | GitLab, by that token               | Take word that a merge request changed                                                                                                                                                                                                                                                                                                                       |
| `GET /v2/workspaces/:id/scrum`                                                                                                 | viewer                              | Who is presenting the workspace's scrum, whose turn it is and which ticket is open (`wait=` holds the reply until it changes)                                                                                                                                                                                                                                |
| `PUT`, `DELETE /v2/workspaces/:id/scrum`                                                                                       | editor                              | Present the scrum or move; stop presenting                                                                                                                                                                                                                                                                                                                   |
| `GET /v2/workspaces/:id/work/people`                                                                                           | viewer                              | Who a comment on the workspace's items can mention                                                                                                                                                                                                                                                                                                           |
| `GET`, `POST /v2/workspaces/:id/work/comments`, `PATCH .../comments/:commentId`                                                | viewer                              | Read what is said about the workspace's own items; comment or reply; resolve, reopen or change the kind of a thread you started (or any, as an editor)                                                                                                                                                                                                       |
| `DELETE .../work/comments/:commentId`, `DELETE`, `PUT .../work/comments?itemId=`, `POST /v2/workspaces/:id/work/comment-moves` | editor                              | Remove a comment or everything said about an item; point comments at an item's new id; move a promoted item's comments from a document of the workspace into the workspace's                                                                                                                                                                                 |

With `WORKSPACE_CREATION=anyone`, any signed-in person may create a workspace.

**Refusals.** Someone with no role in a workspace gets 404 for it and for its documents, the same reply as for something that does not exist. Someone in the workspace whose role is not enough gets 403 with the reason. Store-wide actions are 403 for everyone but administrators.

**Where a request comes from.** A request that changes something must carry no `Origin`, the store's own origin, or one of `ALLOWED_ORIGINS`, and any body must be `application/json`. A page on another site therefore cannot spend a signed-in person's session.

**Administrators** are the people listed in `ADMIN_SUBJECTS` and the members of any group in `ADMIN_GROUPS`.

**Without sign-in** (development only) every request is the same local administrator.

A document's workspace comes from the store's catalog (`store/src/documentCatalog.ts`), never from the request. Document ids are chosen by the editor and are unique across the whole store.

**A workspace's team** (`store/src/v2/teamRoutes.ts`) is the roster, time off and working-day settings that every document in the workspace shares. It is kept as an update log like a document's, under the id `workspace-team:<workspace id>`, with no row in the catalog: it is never listed, opened, moved or deleted as a document, and that prefix is refused as a document id. The log is created the first time an editor reads or writes it; until then a viewer is told the team is empty. There is no schema change. In the editor, `src/collab/trusted/workspaceTeam.ts` follows it with the same sync a document uses, and `useWorkspaceTeam.ts` decides whether the open document uses it or its own team. The editor also puts the workspace's editors and owners on the team, once each (`enrollWorkspacePeople`): whoever is signed in, and the members the store lists by name. People who have their role through a group are not listed by the store, so each joins when they first open a document. `GET .../team/updates` takes `wait=<seconds>` (at most 25): the store then holds the request until the team has a version after `since`, so a change reaches other browsers as it is made; the editor asks this way while its tab is visible and falls back to asking every few seconds otherwise, or against a store that answers at once. Undo for the team is a second undo history beside the document's (`combineUndo` in `src/collab/stores/undoManager.ts`). A store that answers 404 for the team (one that predates it) leaves each document with its own.

**A workspace's work** (`store/src/v2/workRoutes.ts`) is the tickets and epics that belong to the workspace and not to one document, with the workspace's schedule. It is kept exactly as the team is: an update log under `workspace-work:<workspace id>`, with no row in the catalog, created the first time an editor reads or writes it. Beside it, under `workspace-work-ids:<workspace id>`, is how the workspace's items are numbered. An id is `PREFIX-number`. The store hands the numbers out, one writer at a time (each write is refused if another landed first, and tried again), so two browsers never give two items the same id; a number is never given twice, not after an item is deleted and not after the prefix changes. The prefix is `WORK` until an owner sets one. Neither prefix can be used as a document id. There is no schema change. See [Workspace ticketing](./workspace-ticketing.md).

| File                              | What it is                                                          |
| --------------------------------- | ------------------------------------------------------------------- |
| `store/src/v2/api.ts`             | Entry point: origin check, who is asking, routing                   |
| `store/src/v2/context.ts`         | `workspaceFor` and `documentFor`: the only places access is decided |
| `store/src/v2/workspaceRoutes.ts` | Workspaces, members, group mappings                                 |
| `store/src/v2/documentRoutes.ts`  | Documents                                                           |
| `store/src/documentCatalog.ts`    | Which workspace a document is in, and its title                     |
| `scripts/verify-store-v2.ts`      | Every route refused to everyone below its minimum, then exercised   |

`store/openapi.json` describes every route, with its request and reply. `scripts/verify-openapi.ts` holds it to the store: it must list exactly the routes the source files list in their headers, and every operation is called against a running store and its reply compared with the description.

### Service accounts

A pipeline acts on a workspace's items as a **service account**
(`store/src/v2/automationRoutes.ts`). It is not a person and has no role.

- An owner of the workspace creates it, with the actions it may use: `links`,
  `status`, or both. The answer carries its token, once. The store keeps a
  SHA-256 hash of the token and nothing it could be recovered from.
- The token is sent as `Authorization: Bearer <token>`. It opens only the
  routes under `/v2/workspaces/:id/automation/items`, and only for the
  workspace the account belongs to. Every other route still needs a signed-in
  person. A missing, wrong, revoked or other workspace's token gets the same 401.
- `links` adds and removes links on an item. A link never moves a status.
- `status` sets an item's status to the one the request names, and only if the
  workspace's owners have listed it. The store infers nothing from a pull
  request: a draft is not a review, and the pipeline knows the difference.
- Revoking the account ends the token at once. The account stays listed as
  revoked so that history naming it still reads correctly.
- What an account changes is stored as a change to the workspace's work like
  anyone's, reaches open editors the same way, and is recorded in the item's
  history and the audit trail under the account's name.

```sh
# On opening a pull request
curl -X POST "$STORE/v2/workspaces/$WORKSPACE/automation/items/PLAT-12/links" \
  -H "Authorization: Bearer $NOTEBOOK_TOKEN" -H "Content-Type: application/json" \
  -d '{"url": "https://github.com/acme/api/pull/7", "title": "Cart endpoints"}'

# When the pipeline knows it is ready for review
curl -X PUT "$STORE/v2/workspaces/$WORKSPACE/automation/items/PLAT-12/status" \
  -H "Authorization: Bearer $NOTEBOOK_TOKEN" -H "Content-Type: application/json" \
  -d '{"status": "in-review"}'
```

### GitLab

`store/src/v2/gitlabRoutes.ts` asks GitLab (`store/src/gitlab.ts`) what merge requests are waiting for.

- The caller names tickets, never addresses. The links are read from the workspace's own items, and those not under
  `GITLAB_URL` are left out, so the store can't be used to reach anything else.
- Redirects are followed by hand and only within `GITLAB_URL`: GitLab redirects renamed projects, and the token must not
  follow one to another host.
- The token is encrypted (`store/src/secrets.ts`, AES-256-GCM under a key derived from `SECRETS_KEY`) and bound to its
  workspace's id, so one copied to another workspace does not open. It is kept under `workspace-gitlab:<workspace id>`,
  as the last entry only: replacing or removing it leaves no older copy in the log.
- No route returns it, and owners are told only who saved it and when.
- Owners are warned 14 and 3 days before it expires and once it has (`gitlabToken.ts`). Nothing runs on a schedule: this
  is worked out when an owner's notifications are read. An administrator who isn't an owner of the workspace is not told.
- Answers are held in memory for a minute (five seconds for **Refresh**), per workspace. They are never written down.
- At most six requests to GitLab run at once, each for up to ten seconds. After one goes unanswered or the token is
  refused, the rest are not sent.
- Why GitLab could not be asked goes to the store's log, once until it changes. A certificate the store does not accept is
  its own answer (`CertificateRefused`), with what to do about it, and not "GitLab didn't answer".

- What GitLab said is kept per workspace (`gitlabState.ts`), so browsers poll the store and not GitLab. Titles are not kept.
- `gitlabSync.ts` does all the asking, linking and moving, one sync per workspace at a time. Whoever asks while one runs
  gets its answers. The rules for titles and statuses are in `gitlabRules.ts`, without any I/O.
- A webhook call (`gitlabWebhook.ts`) is only a hint: the store asks GitLab itself, and events within two seconds are one
  question. Those waiting are in memory, so a restart loses them; the next Refresh or scrum catches up.
- A ticket moves when the stage of its merge requests changes, not whenever it differs, so a move by hand stands. Closed
  work is never moved.
- Ticket prefixes are claimed store-wide (`workIds.ts`) and stay claimed after a change, since old ids keep them.

`scripts/verify-store-gitlab.ts` checks all of this against a stand-in for GitLab.

## Progress

1. **Done: rules and storage.** Permissions, workspaces, members, group mappings, with both storage implementations.
2. **Done: the API.** The routes above, with a refusal test for every one, against memory and PostgreSQL. Administrators can come from an identity-provider group. Documents have a workspace and a plain title. Not yet done: tokens for live sessions through the relay, and an OpenAPI description.
3. **In progress: the editor.**
   - **Done: opening and saving.** The editor asks the store which API it serves (`/v2/health`) before it first renders, and remembers the answer. Against a trusted store it shows a workspace panel in the document manager: sign in, choose a workspace, create one, add a copy of the open document, open and delete documents. A workspace document saves to the store as it is edited and picks up other people's changes; a viewer's copy follows along and sends nothing. Against a store without `/v2` the editor behaves as before.
   - **Done: managing a workspace.** In the same panel, everyone in a workspace can see its members and mapped groups. Owners add people by name, map groups, change roles, remove either, and rename the workspace. Administrators archive and restore, and see archived workspaces in the list. A change that would cost the person making it their own access, or leave the workspace with no owner, is confirmed first (`src/collab/trusted/accessChanges.ts`).
   - **Done: choosing a store.** File > Storage and local documents shows which store the browser uses and lets someone point the editor at one. The address is checked before it is remembered, and the choice made in a browser wins over the one a deployment built in. Signing in returns to the page it started from.
   - **Done: deleted documents.** Editors and owners see what a workspace has deleted and how long it is kept, and can restore it. Administrators can place and release a hold, and remove a document for good.
   - **Done: live sessions.** Opening a workspace document puts everyone who may edit it in one session through the relay, so they see each other's cursors and changes as they happen. Viewers are not in it and follow through the store.
   - **Done: the rest of the editor.** A viewer cannot change a workspace document; the toolbar has one save status and **Share** in place of Collaborate, which for a workspace document says who it is shared with instead of offering a session link.
4. **In progress: removal.**
   - **Done: the editor.** The encrypted mode is gone from the editor: `src/crypto` (except what the store still imports until the next step), device enrollment, the comparison code, recovery, key rotation, automatic access, the key-based store client, and their panels and tests. An editor pointed at a store without `/v2` works on its own and says the store needs upgrading.
   - **Done: the store's API.** The `/v1` document, index, key, device, recovery, join-request, access-rule and administration routes are gone, with the modules behind them. What `/v1` still serves is about the person, not their documents: health, sign-in, and relay tokens for sessions started by link. `CRYPTO_MODE`, `RECOVERY_PUBLIC_KEY`, `RECOVERY_PUBLIC_KEY_FILE`, `AUTO_ACCESS` and `JOIN_EVIDENCE_RETENTION` are no longer read; a store that still sets them starts, and names them at startup.
   - **Done: the store's storage.** Documents carry no keys or sealed metadata, and sign-in keeps no evidence. A database from the encrypted workspace required a wrapped key on every document; the schema lifts that requirement where it finds it, and `scripts/verify-store-upgrade.ts` upgrades such a database and checks the old data is untouched.

The removal is complete. Nothing in the editor, the store or the documentation refers to the encrypted workspace except to say that it existed and how to move on from it.

- **Done: the documentation and the example deployments.** The guides under `docs-site/` describe workspaces as they are now; the example deployments no longer create a recovery key and name administrators by group, so the first person in can create a workspace. `scripts/verify-deployment-example.ts` checks both examples.

## An editor hosted somewhere else

An editor does not have to be served by the organization that runs the store: the public build can be pointed at a store from File > Storage and local documents. Three things must be true, and the store's startup checks already enforce the last two:

- The editor's origin is in the store's `ALLOWED_ORIGINS`. Without it the browser blocks every request, and the editor can only report that no store answered, naming the origin to add.
- The store is served over HTTPS, because a session cookie sent from another site must be `SameSite=None; Secure`.
- The browser allows that cookie. Browsers that block third-party cookies will sign in and then appear signed out. Serving the editor and the store under one site avoids this, and is the arrangement to prefer.

After signing in, the store sends the browser back to the page that started the sign-in (`returnTo`), if that page is on the store's own origin or an allowed one. Anything else is refused before the sign-in begins.

## Live sessions

A session needs two things: the name of a room on the relay, and a key that encrypts what passes through it. `GET /v2/documents/:id/session` gives both to someone who may edit the document, and refuses anyone else. A peer in a session can send changes straight to the others, so being able to read a document is not enough to be in its session.

- Both are derived from a random secret kept with the document (`workspace_documents.session_secret`), made the first time anyone asks. Everyone is given the same room, and the store keeps no record of who is in it.
- Where the relay requires tokens (`RELAY_TOKEN_SECRET` on the store and the relay), the reply includes one for that room and that person. The general route for room tokens refuses a document's room, so remembering a room's name is not a way back in.
- **Set `RELAY_TOKEN_SECRET` in a trusted deployment.** Without it the relay admits anyone who knows a room and its key, and someone removed from a workspace who kept both could rejoin the live session. They could not read or change what the store holds, but they would see edits as they were made. With it, they are refused at the relay. The secret is not rotated when membership changes: doing so would split people already in the session.
- A relay token lasts ten minutes and is used when the connection is made. A browser that loses its connection for longer reconnects with the token it had, and is refused until the document is reopened. The encrypted mode behaves the same way.

## Things the editor relies on

- **A browser's first document is never a workspace document.** Its id is `local` in every browser, so the store refuses that id and the editor never looks it up. Adding the open document to a workspace makes a copy under a new id and opens the copy.
- **Compaction names the version it read.** Replacing a document's update log with one snapshot is refused with a conflict if anything was appended since, so a concurrent edit is never erased. The encrypted API's compaction does not have this check.
- **No reply is cacheable.** Every response carries `Cache-Control: no-store`. Browsers may otherwise reuse an error such as "that document is deleted" after it stops being true, which is how this was found.
- **A tab that is not syncing looks again when someone returns to it.** Whether a document is in a workspace can change elsewhere (restored by a colleague, or access granted), and nothing pushes that to the browser.
- **Viewers cannot edit, in the store or the editor.** The store refuses a viewer's writes. The editor refuses them earlier: every local edit passes through the document's undo controller (`undoableStore`, `UndoController.setReadOnly`), which runs nothing while the document is read-only, so nothing is written and a viewer's copy is exactly what the workspace holds. Taking a change back after the fact was tried and is unsound: the reversal is itself a change by that browser, and when it touches a value someone else then changes, the two are concurrent and either can win. The role is known a moment after a document opens, so an edit made in that moment stays on the viewer's screen until the page is reloaded; it is never sent.

## Upgrading a database that held an encrypted workspace

The schema is applied at every startup and only ever adds. It no longer creates the encrypted workspace's tables, and it does not drop them from a database that has them: dropping is not something a service should do to data on its own, and until every team has exported what it needs, those tables and the old documents are the only copy.

Left in place they cost nothing but space. The documents of the encrypted workspace stay in `documents` and `blobs`, unreachable through the API because no workspace lists them, and are not swept by retention unless they had already been deleted.

When nothing in the old workspace is needed any more, an administrator of the database can remove what is left:

```sql
BEGIN;
-- Documents that are in no workspace: everything the encrypted workspace held.
DELETE FROM documents d
 WHERE NOT EXISTS (SELECT 1 FROM workspace_documents w WHERE w.doc_id = d.doc_id);
DROP TABLE IF EXISTS join_requests, workspace_memberships, workspace_access_rules,
                     workspace_index, workspace_keys, user_recovery, devices;
ALTER TABLE users DROP COLUMN IF EXISTS user_public_key,
                  DROP COLUMN IF EXISTS last_groups,
                  DROP COLUMN IF EXISTS last_groups_at;
ALTER TABLE documents DROP COLUMN IF EXISTS wrapped_for_workspace,
                      DROP COLUMN IF EXISTS wrapped_for_recovery,
                      DROP COLUMN IF EXISTS sealed_meta;
ALTER TABLE sessions DROP COLUMN IF EXISTS id_token,
                     DROP COLUMN IF EXISTS commitment,
                     DROP COLUMN IF EXISTS evidence_iat;
ALTER TABLE pending_logins DROP COLUMN IF EXISTS has_commitment;
COMMIT;
```

Take a backup first. The `DELETE` cannot be undone, and it removes legal holds on those documents with them.

## Moving from an encrypted store

There is no migration tool. Before upgrading, each team opens its documents in the current editor and saves them to files, then imports them into a workspace on the new store. Once the editor no longer speaks the encrypted protocol, the only way back into an old store is to run the old release.

## Open questions

- **Group changes during a session.** Groups are read at sign-in, so a change takes effect at the next sign-in. The session lifetime (eight hours by default) is therefore the longest someone keeps access after being removed from a group.
- **The last owner.** The store does not stop a workspace's only owner being removed, because an administrator can always manage it. The editor warns before it happens. If deployments run without administrators, the store needs a guard too.
