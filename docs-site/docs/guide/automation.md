# Automation & CI

A pipeline can keep a workspace's tickets up to date: attach the pull request that does the work, and move the
ticket when the pipeline knows it should move. It does this by calling the store's API as a **service account**.

This page has the calls, with examples for curl, GitHub Actions and GitLab CI. Making the service account is
covered in [Workspaces](./workspaces#automation).

::: tip Using GitLab?
A workspace connected to GitLab can [link merge requests](./workspaces#link-by-title) and
[move tickets](./workspaces#move-tickets) without a pipeline. Use that or a pipeline to set statuses, not both: they would
undo each other.
:::

## Before you start

You need three things, all from **Workspace settings > Automation** (owners only):

| What            | Where it comes from                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------- |
| **A token**     | Create a service account. The token (it starts `nbk_`) is shown once; store it as a secret in your CI.        |
| **The address** | Shown under **For your pipeline**, with a **Copy** button. It ends in `/automation/items`.                    |
| **Status ids**  | Shown beside each status under **Statuses automation may set**, such as `in-review`. Check the ones to allow. |

A service account does only what it was given: **Set links**, **Set status**, or both. It works on this workspace's
tickets and nothing else.

The examples below use two variables:

```bash
# The address copied from the settings, and the token from your CI's secrets.
export NOTEBOOK_ITEMS_URL="https://design.example.com/store/v2/workspaces/1f0c.../automation/items"
export NOTEBOOK_TOKEN="nbk_..."
```

## The calls

Every call carries the token as `Authorization: Bearer`, and names a ticket by its id, such as `WORK-42`.

| Call                                   | Needs          | What it does                                           |
| -------------------------------------- | -------------- | ------------------------------------------------------ |
| `GET    {address}/{ticket}`            | any token      | The ticket's title, status and links.                  |
| `POST   {address}/{ticket}/links`      | **Set links**  | Adds a link. Body: `{ "url": "...", "title": "..." }`. |
| `DELETE {address}/{ticket}/links?url=` | **Set links**  | Removes the link with that address.                    |
| `PUT    {address}/{ticket}/status`     | **Set status** | Sets the status. Body: `{ "status": "<status id>" }`.  |

Each answers with the ticket as it now stands:

```json
{
  "item": {
    "id": "WORK-42",
    "title": "Retry payment on timeout",
    "status": "in-review",
    "links": [
      {
        "id": "l-3f9a1c2b7d10",
        "url": "https://github.com/acme/api/pull/7",
        "title": "Retry on timeout"
      }
    ]
  }
}
```

Good to know:

- **Calls are safe to repeat.** Adding a link that is already there changes nothing (and answers `200` rather than
  `201`); setting the status a ticket already has changes nothing. A pipeline that runs on every push needs no
  bookkeeping.
- **A link never moves a status.** An open pull request may be a draft. Only your pipeline knows, so it says which
  status to set, and when.
- **A ticket holds up to 20 links.** `title` is optional and is cut at 120 characters.
- **History.** What a service account changes appears in the ticket's history under its name, such as
  "CI (automation)".

## curl

```bash
# Read a ticket.
curl -sS -H "Authorization: Bearer $NOTEBOOK_TOKEN" \
  "$NOTEBOOK_ITEMS_URL/WORK-42"

# Attach a pull request.
curl -sS -X POST "$NOTEBOOK_ITEMS_URL/WORK-42/links" \
  -H "Authorization: Bearer $NOTEBOOK_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url": "https://github.com/acme/api/pull/7", "title": "Retry on timeout"}'

# Move it to In Review.
curl -sS -X PUT "$NOTEBOOK_ITEMS_URL/WORK-42/status" \
  -H "Authorization: Bearer $NOTEBOOK_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"status": "in-review"}'

# Remove a link. The address goes in the query, URL-encoded.
curl -sS -X DELETE -G "$NOTEBOOK_ITEMS_URL/WORK-42/links" \
  -H "Authorization: Bearer $NOTEBOOK_TOKEN" \
  --data-urlencode "url=https://github.com/acme/api/pull/7"
```

Add `--fail-with-body` to make curl exit non-zero when the store refuses a call, so the job shows it.

## Which ticket?

A pipeline has to know which ticket a change belongs to. The usual convention is to put the ticket's id in the
branch name or the pull request's title (`WORK-42-retry-on-timeout`, `WORK-42: Retry on timeout`) and pick it out:

```bash
# The first thing that looks like a ticket id, or nothing.
TICKET=$(printf '%s' "$BRANCH_OR_TITLE" | grep -oE '[A-Z][A-Z0-9]*-[0-9]+' | head -n 1)
```

When there is none, skip the calls rather than fail the job: not every change has a ticket.

## GitHub Actions

Store the token and the address as repository secrets or variables: `NOTEBOOK_TOKEN` (secret) and
`NOTEBOOK_ITEMS_URL` (variable). This workflow links the pull request to its ticket, moves the ticket to
**In Review** when the pull request is ready for review, and to **Done** when it is merged.

```yaml
# .github/workflows/ticket.yml
name: Ticket

on:
  pull_request:
    types: [opened, reopened, ready_for_review, closed]

jobs:
  ticket:
    runs-on: ubuntu-latest
    env:
      NOTEBOOK_TOKEN: ${{ secrets.NOTEBOOK_TOKEN }}
      NOTEBOOK_ITEMS_URL: ${{ vars.NOTEBOOK_ITEMS_URL }}
      # Read through the environment, never pasted into the script: a branch
      # name or a title is text someone else wrote.
      PR_TITLE: ${{ github.event.pull_request.title }}
      PR_BRANCH: ${{ github.event.pull_request.head.ref }}
      PR_URL: ${{ github.event.pull_request.html_url }}
      PR_DRAFT: ${{ github.event.pull_request.draft }}
      PR_MERGED: ${{ github.event.pull_request.merged }}
      PR_ACTION: ${{ github.event.action }}
    steps:
      - name: Find the ticket
        id: ticket
        run: |
          id=$(printf '%s %s' "$PR_BRANCH" "$PR_TITLE" | grep -oE '[A-Z][A-Z0-9]*-[0-9]+' | head -n 1 || true)
          echo "id=$id" >> "$GITHUB_OUTPUT"

      - name: Link the pull request
        if: steps.ticket.outputs.id != '' && github.event.action != 'closed'
        env:
          TICKET: ${{ steps.ticket.outputs.id }}
        run: |
          jq -n --arg url "$PR_URL" --arg title "$PR_TITLE" '{url: $url, title: $title}' |
            curl -sS --fail-with-body -X POST "$NOTEBOOK_ITEMS_URL/$TICKET/links" \
              -H "Authorization: Bearer $NOTEBOOK_TOKEN" \
              -H "Content-Type: application/json" \
              --data @-

      - name: Set the status
        if: steps.ticket.outputs.id != ''
        env:
          TICKET: ${{ steps.ticket.outputs.id }}
        run: |
          if [ "$PR_MERGED" = "true" ]; then status=done
          elif [ "$PR_ACTION" = "closed" ]; then exit 0   # closed without merging: leave it
          elif [ "$PR_DRAFT" = "true" ]; then status=in-progress
          else status=in-review
          fi
          curl -sS --fail-with-body -X PUT "$NOTEBOOK_ITEMS_URL/$TICKET/status" \
            -H "Authorization: Bearer $NOTEBOOK_TOKEN" \
            -H "Content-Type: application/json" \
            -d "{\"status\": \"$status\"}"
```

Pull requests from forks do not receive secrets, so the calls are refused there. Add
`if: github.event.pull_request.head.repo.full_name == github.repository` to the job to skip them.

## GitLab CI

Add `NOTEBOOK_TOKEN` (masked, and protected if only protected branches should use it) and `NOTEBOOK_ITEMS_URL`
under **Settings > CI/CD > Variables**. These jobs link a merge request to its ticket and move the ticket to
**In Review**; the last moves it to **Done** when the change reaches the default branch.

```yaml
# .gitlab-ci.yml
.ticket:
  image: alpine:3.20
  before_script:
    - apk add --no-cache curl jq grep
    - |
      TICKET=$(printf '%s %s' "$CI_MERGE_REQUEST_SOURCE_BRANCH_NAME$CI_COMMIT_BRANCH" "$CI_MERGE_REQUEST_TITLE$CI_COMMIT_TITLE" \
        | grep -oE '[A-Z][A-Z0-9]*-[0-9]+' | head -n 1 || true)
      if [ -z "$TICKET" ]; then echo "No ticket id found; nothing to do."; exit 0; fi

ticket:review:
  extends: .ticket
  stage: .pre
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
  script:
    - |
      jq -n --arg url "$CI_MERGE_REQUEST_PROJECT_URL/-/merge_requests/$CI_MERGE_REQUEST_IID" \
            --arg title "$CI_MERGE_REQUEST_TITLE" '{url: $url, title: $title}' |
        curl -sS --fail-with-body -X POST "$NOTEBOOK_ITEMS_URL/$TICKET/links" \
          -H "Authorization: Bearer $NOTEBOOK_TOKEN" \
          -H "Content-Type: application/json" \
          --data @-
    - |
      case "$CI_MERGE_REQUEST_TITLE" in
        Draft:*|\[Draft\]*) status=in-progress ;;
        *) status=in-review ;;
      esac
      curl -sS --fail-with-body -X PUT "$NOTEBOOK_ITEMS_URL/$TICKET/status" \
        -H "Authorization: Bearer $NOTEBOOK_TOKEN" \
        -H "Content-Type: application/json" \
        -d "{\"status\": \"$status\"}"

ticket:done:
  extends: .ticket
  stage: .post
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
  script:
    - |
      curl -sS --fail-with-body -X PUT "$NOTEBOOK_ITEMS_URL/$TICKET/status" \
        -H "Authorization: Bearer $NOTEBOOK_TOKEN" \
        -H "Content-Type: application/json" \
        -d '{"status": "done"}'
```

`ticket:done` reads the ticket id from the merge commit's title, so it needs the id to be there: GitLab's default
merge commit message includes the source branch's name, which is enough when the branch is named for the ticket.

## When a call is refused

A refusal answers with a status and a reason:

```json
{
  "error": {
    "reason": "forbidden",
    "message": "This workspace does not let automation set that status."
  }
}
```

| Status | Usually means                                                                                                                  |
| ------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `400`  | The body is not what the call takes: `url` must be an http or https address, `status` a status id.                             |
| `401`  | The token is missing, mistyped or revoked, or the address is for another workspace.                                            |
| `403`  | The service account was not given that action, the status is not among those automation may set, or the workspace is archived. |
| `404`  | The workspace has no ticket with that id.                                                                                      |
| `409`  | The ticket already has 20 links.                                                                                               |

Two things catch most people:

- **Send the status's id, not its name.** `in-review`, not `In Review`. The ids are shown in the settings; a team
  that renamed or added statuses has its own.
- **Check the status under "Statuses automation may set".** With none checked, a service account sets no status.

## Keeping the token safe

- Keep it in your CI's secret store, never in the repository or in a job's output.
- Give each pipeline its own service account, with only the actions it uses. Revoking one then stops one pipeline.
- To replace a token, revoke the service account and make a new one. The old token stops working at once.
