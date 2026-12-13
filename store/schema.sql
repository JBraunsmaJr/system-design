-- The store's schema.
--
-- Everything the service reasons about is relational: workspaces and who is
-- in them, which document is where, document versions, retention state, and
-- audit. Blob bytes live in `blob_data` for now; an object-store
-- implementation would replace that one table with a pointer column and
-- leave the rest untouched.
--
-- Document content is stored as the editor sends it. Anyone with this
-- database, or a dump of it, can read every document: protect it as you
-- would the documents themselves.
--
-- Applied in full at every startup, so every statement must be safe to
-- repeat. Tables that an earlier version created for the encrypted
-- workspace (devices, workspace_keys, workspace_index, user_recovery,
-- workspace_access_rules, join_requests, workspace_memberships) are neither
-- created nor touched here. An existing database keeps them until they are
-- dropped by hand; see docs/trusted-store.md.

CREATE TABLE IF NOT EXISTS documents (
    doc_id                  TEXT PRIMARY KEY,
    -- WS8-R15: increases on every accepted write, and on delete and restore.
    -- Clients refuse a response older than the newest they have seen.
    version                 BIGINT      NOT NULL DEFAULT 1,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- WS10-R4: soft deletion. Rows and blobs stay until purge.
    deleted_at              TIMESTAMPTZ,
    purge_after             TIMESTAMPTZ,
    -- WS10-R8: a hold prevents purge in every retention mode.
    legal_hold              BOOLEAN     NOT NULL DEFAULT FALSE,
    legal_hold_reason       TEXT
);

-- Purge sweeps and the deleted-items view (WS9-R6) both read this.
CREATE INDEX IF NOT EXISTS documents_purge_idx
    ON documents (purge_after)
    WHERE deleted_at IS NOT NULL AND legal_hold = FALSE;

CREATE INDEX IF NOT EXISTS documents_live_idx
    ON documents (updated_at DESC)
    WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS blobs (
    doc_id      TEXT        NOT NULL REFERENCES documents (doc_id) ON DELETE CASCADE,
    blob_id     TEXT        NOT NULL,
    kind        TEXT        NOT NULL,
    -- The document version this blob was written at; bound into its envelope
    -- (WS6-R4), so a blob cannot be replayed at another version.
    version     BIGINT      NOT NULL,
    byte_length INTEGER     NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    superseded  BOOLEAN     NOT NULL DEFAULT FALSE,
    PRIMARY KEY (doc_id, blob_id)
);

CREATE INDEX IF NOT EXISTS blobs_doc_idx ON blobs (doc_id, created_at);

-- Separate from `blobs` so an object-store implementation can drop this table
-- and add a pointer column, without touching metadata or its indexes.
CREATE TABLE IF NOT EXISTS blob_data (
    doc_id  TEXT  NOT NULL,
    blob_id TEXT  NOT NULL,
    bytes   BYTEA NOT NULL,
    PRIMARY KEY (doc_id, blob_id),
    FOREIGN KEY (doc_id, blob_id) REFERENCES blobs (doc_id, blob_id) ON DELETE CASCADE
);

-- Everyone who has signed in. A person is (issuer, subject), never an
-- email address.
CREATE TABLE IF NOT EXISTS users (
    user_id      TEXT PRIMARY KEY,
    issuer       TEXT        NOT NULL,
    subject      TEXT        NOT NULL,
    display_name TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    disabled_at  TIMESTAMPTZ,
    UNIQUE (issuer, subject)
);

-- WS10-R1: sessions, so a restart does not sign everyone out and a second
-- instance behind a load balancer sees the same ones. The cookie is an
-- opaque id; nothing here is a credential a browser holds.
CREATE TABLE IF NOT EXISTS sessions (
    session_id   TEXT PRIMARY KEY,
    issuer       TEXT        NOT NULL,
    subject      TEXT        NOT NULL,
    display_name TEXT,
    user_id      TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at   TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions (expires_at);

-- Sign-ins that have started and not come back yet. Single use, and swept
-- once they expire: a state that returns twice is a replay.
CREATE TABLE IF NOT EXISTS pending_logins (
    state         TEXT PRIMARY KEY,
    provider      TEXT        NOT NULL,
    nonce         TEXT        NOT NULL,
    code_verifier TEXT        NOT NULL,
    redirect_uri  TEXT        NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- WS10-R3: every request, for forwarding to a SIEM. Append-only by
-- convention; a deployment that needs it enforced can revoke UPDATE/DELETE.
CREATE TABLE IF NOT EXISTS audit_log (
    id         BIGSERIAL PRIMARY KEY,
    at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    issuer     TEXT,
    subject    TEXT,
    user_id    TEXT,
    device_id  TEXT,
    doc_id     TEXT,
    operation  TEXT        NOT NULL,
    outcome    TEXT        NOT NULL,
    detail     JSONB
);

CREATE INDEX IF NOT EXISTS audit_at_idx ON audit_log (at DESC);
CREATE INDEX IF NOT EXISTS audit_doc_idx ON audit_log (doc_id, at DESC);

-- Changes for a database that an earlier version created. Applied at every
-- startup, so an existing database catches up without a separate migration
-- step; every statement is safe to repeat and does nothing to a new one.

-- The groups a sign-in carried, for workspace roles.
ALTER TABLE sessions       ADD COLUMN IF NOT EXISTS groups         TEXT[];
ALTER TABLE sessions       ADD COLUMN IF NOT EXISTS groups_overage BOOLEAN NOT NULL DEFAULT FALSE;

-- A database from the encrypted workspace required every document to carry
-- a wrapped key. Documents no longer have one, so the column - where it
-- exists - must accept nothing. It is otherwise left alone, with the other
-- columns of that time (documents.wrapped_for_recovery and sealed_meta,
-- sessions.id_token, commitment and evidence_iat, and
-- pending_logins.has_commitment): nothing reads or writes them.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = current_schema()
       AND table_name = 'documents'
       AND column_name = 'wrapped_for_workspace'
       AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE documents ALTER COLUMN wrapped_for_workspace DROP NOT NULL;
  END IF;
END
$$;

-- Where the editor asked to be sent after signing in, when it is not the
-- configured address. Checked against the trusted origins before it is kept.
ALTER TABLE pending_logins ADD COLUMN IF NOT EXISTS return_to TEXT;

-- ---------------------------------------------------------------------------
-- Workspaces, members and group mappings.
--
-- The server decides access (store/src/permissions.ts). A person's role in
-- a workspace is the highest of their individual role here, the role of any
-- identity-provider group of theirs mapped here, and owner if they are a
-- store administrator. Group membership itself is never stored: it is read
-- from each sign-in.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS workspaces (
    workspace_id TEXT PRIMARY KEY,
    name         TEXT        NOT NULL,
    -- Kept when the creator's account is removed; the workspace outlives them.
    created_by   TEXT        REFERENCES users (user_id) ON DELETE SET NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Hidden from members and read-only while set.
    archived_at  TIMESTAMPTZ
);

-- Two workspaces must not look the same in a list.
CREATE UNIQUE INDEX IF NOT EXISTS workspaces_name_idx ON workspaces (lower(name));

-- People added individually. Someone who is in only through a group has no
-- row here.
CREATE TABLE IF NOT EXISTS workspace_members (
    workspace_id TEXT        NOT NULL REFERENCES workspaces (workspace_id) ON DELETE CASCADE,
    user_id      TEXT        NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
    role         TEXT        NOT NULL CHECK (role IN ('viewer', 'editor', 'owner')),
    -- NULL when the store added them itself (the creator of a workspace).
    added_by     TEXT        REFERENCES users (user_id) ON DELETE SET NULL,
    added_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, user_id)
);

CREATE INDEX IF NOT EXISTS workspace_members_user_idx ON workspace_members (user_id);

-- Identity-provider group -> role. The group is stored exactly as the
-- provider issues it and matched exactly, case included.
CREATE TABLE IF NOT EXISTS workspace_group_roles (
    workspace_id TEXT        NOT NULL REFERENCES workspaces (workspace_id) ON DELETE CASCADE,
    group_name   TEXT        NOT NULL,
    role         TEXT        NOT NULL CHECK (role IN ('viewer', 'editor', 'owner')),
    added_by     TEXT        REFERENCES users (user_id) ON DELETE SET NULL,
    added_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, group_name)
);

-- Which workspace each document is in, and its title (documentCatalog.ts).
-- The workspace decides who may touch the document; the title is plain text
-- so a workspace's documents can be listed without opening them. A document
-- with no row here is not reachable through the workspace API.
CREATE TABLE IF NOT EXISTS workspace_documents (
    -- Purging a document removes its catalog row with it.
    doc_id       TEXT PRIMARY KEY REFERENCES documents (doc_id) ON DELETE CASCADE,
    -- Workspaces are archived, never deleted, so a document cannot lose its
    -- workspace from under it.
    workspace_id TEXT        NOT NULL REFERENCES workspaces (workspace_id) ON DELETE RESTRICT,
    title        TEXT        NOT NULL,
    created_by   TEXT        REFERENCES users (user_id) ON DELETE SET NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- What a document's live session (its relay room and the key that encrypts
-- it between browsers) is derived from. Made the first time an editor asks.
ALTER TABLE workspace_documents ADD COLUMN IF NOT EXISTS session_secret TEXT;

CREATE INDEX IF NOT EXISTS workspace_documents_workspace_idx
    ON workspace_documents (workspace_id);

-- ---------------------------------------------------------------------------
-- A workspace's cadence (workspacePlan.ts; docs/workspace-plan.md): its
-- program increments, their sprints and capacity reservations, and its
-- milestones. One per workspace, shared by every document in it.
--
-- Dates are kept as the text the editor writes (YYYY-MM-DD): they are
-- calendar days, not moments, and are never compared in SQL.
-- ---------------------------------------------------------------------------

-- Raised by every change to the workspace's plan, in the transaction that
-- makes it. Readers compare it to know whether they are behind, and taking
-- it locks the workspace's row, so two writers to one plan take turns.
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS plan_seq BIGINT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS plan_increments (
    workspace_id TEXT   NOT NULL REFERENCES workspaces (workspace_id) ON DELETE CASCADE,
    pi_id        TEXT   NOT NULL,
    name         TEXT   NOT NULL,
    start_date   TEXT   NOT NULL,
    goal         TEXT,
    notes        TEXT,
    -- The plan sequence it was first written at: the order it is listed in.
    position     BIGINT NOT NULL,
    PRIMARY KEY (workspace_id, pi_id)
);

-- A sprint id is unique in its workspace, not only in its increment: work
-- items name a sprint by its id alone.
CREATE TABLE IF NOT EXISTS plan_sprints (
    workspace_id  TEXT    NOT NULL,
    sprint_id     TEXT    NOT NULL,
    pi_id         TEXT    NOT NULL,
    name          TEXT    NOT NULL,
    duration_days INTEGER NOT NULL CHECK (duration_days >= 1),
    goal          TEXT,
    notes         TEXT,
    -- Its place among its increment's sprints.
    position      INTEGER NOT NULL,
    PRIMARY KEY (workspace_id, sprint_id),
    FOREIGN KEY (workspace_id, pi_id)
        REFERENCES plan_increments (workspace_id, pi_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS plan_sprints_increment_idx
    ON plan_sprints (workspace_id, pi_id, position);

CREATE TABLE IF NOT EXISTS plan_reservations (
    workspace_id   TEXT             NOT NULL,
    pi_id          TEXT             NOT NULL,
    reservation_id TEXT             NOT NULL,
    name           TEXT             NOT NULL,
    unit           TEXT             NOT NULL CHECK (unit IN ('percentage', 'points')),
    value          DOUBLE PRECISION NOT NULL,
    -- The one sprint it applies to; NULL for every sprint of the increment.
    sprint_id      TEXT,
    category       TEXT,
    note           TEXT,
    position       INTEGER          NOT NULL,
    PRIMARY KEY (workspace_id, pi_id, reservation_id),
    FOREIGN KEY (workspace_id, pi_id)
        REFERENCES plan_increments (workspace_id, pi_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS plan_milestones (
    workspace_id TEXT        NOT NULL REFERENCES workspaces (workspace_id) ON DELETE CASCADE,
    milestone_id TEXT        NOT NULL,
    type         TEXT        NOT NULL,
    name         TEXT        NOT NULL,
    scheduled_at TEXT        NOT NULL,
    version      TEXT,
    description  TEXT,
    color        TEXT,
    icon         TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- The plan sequence it was first written at: the order it is listed in.
    position     BIGINT      NOT NULL,
    PRIMARY KEY (workspace_id, milestone_id)
);

-- A workspace's official work items (docs/workspace-plan.md,
-- store/src/workItems.ts).
--
-- item_key is the KEY of an id like ENG-412; next_item_number is the next
-- number to give out, taken in the transaction that inserts the item and
-- never reused; item_seq rises with every change to the workspace's items,
-- and each item records the value it last changed at.
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS item_key         TEXT;
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS next_item_number BIGINT NOT NULL DEFAULT 1;
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS item_seq         BIGINT NOT NULL DEFAULT 0;

-- A key names one workspace.
CREATE UNIQUE INDEX IF NOT EXISTS workspaces_item_key_idx ON workspaces (item_key);

CREATE TABLE IF NOT EXISTS work_item_types (
    workspace_id TEXT    NOT NULL REFERENCES workspaces (workspace_id) ON DELETE CASCADE,
    type_id      TEXT    NOT NULL,
    name         TEXT    NOT NULL,
    color        TEXT    NOT NULL,
    is_epic      BOOLEAN NOT NULL DEFAULT false,
    -- The item sequence it was added at: the order it is listed in.
    position     BIGINT  NOT NULL,
    PRIMARY KEY (workspace_id, type_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS work_item_types_name_idx
    ON work_item_types (workspace_id, lower(name));

CREATE TABLE IF NOT EXISTS work_items (
    workspace_id    TEXT        NOT NULL REFERENCES workspaces (workspace_id) ON DELETE CASCADE,
    number          BIGINT      NOT NULL,
    type_id         TEXT        NOT NULL,
    title           TEXT        NOT NULL,
    body            TEXT        NOT NULL DEFAULT '',
    status          TEXT        NOT NULL
        CHECK (status IN ('todo', 'in-progress', 'done', 'canceled')),
    -- NULL is the backlog. Not a foreign key: the cadence is written an
    -- increment at a time, and the store clears what a write leaves behind.
    sprint_id       TEXT,
    -- A member of the workspace's team, which the store does not parse.
    assignee_id     TEXT,
    milestone_id    TEXT,
    -- The fields nothing here is looked up by: points, priorityId,
    -- championIds, tags, featureStatus and its note and date, refs.
    fields          JSONB       NOT NULL DEFAULT '{}'::jsonb,
    -- The document it was promoted from and its key there; both NULL for
    -- an item made in the workspace. No foreign key: the item outlives the
    -- document.
    origin_doc_id   TEXT,
    origin_item_key TEXT,
    seq             BIGINT      NOT NULL,
    created_by      TEXT        REFERENCES users (user_id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by      TEXT        REFERENCES users (user_id) ON DELETE SET NULL,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, number),
    FOREIGN KEY (workspace_id, type_id) REFERENCES work_item_types (workspace_id, type_id)
);

-- What changed after a sequence, which is what a reader asks.
CREATE INDEX IF NOT EXISTS work_items_seq_idx ON work_items (workspace_id, seq);

-- A document's item is promoted once.
CREATE UNIQUE INDEX IF NOT EXISTS work_items_origin_idx
    ON work_items (origin_doc_id, origin_item_key)
    WHERE origin_doc_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS work_items_sprint_idx ON work_items (workspace_id, sprint_id);

CREATE TABLE IF NOT EXISTS work_item_links (
    workspace_id TEXT   NOT NULL,
    from_number  BIGINT NOT NULL,
    to_number    BIGINT NOT NULL,
    relationship TEXT   NOT NULL CHECK (relationship IN ('parent-of', 'blocks')),
    PRIMARY KEY (workspace_id, relationship, from_number, to_number),
    FOREIGN KEY (workspace_id, from_number)
        REFERENCES work_items (workspace_id, number) ON DELETE CASCADE,
    FOREIGN KEY (workspace_id, to_number)
        REFERENCES work_items (workspace_id, number) ON DELETE CASCADE
);

-- Every change to an item, never compacted. Separate from audit_log, which
-- records requests.
CREATE TABLE IF NOT EXISTS work_item_history (
    id           BIGSERIAL PRIMARY KEY,
    workspace_id TEXT        NOT NULL,
    number       BIGINT      NOT NULL,
    at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    user_id      TEXT        REFERENCES users (user_id) ON DELETE SET NULL,
    field        TEXT        NOT NULL,
    old_value    JSONB,
    new_value    JSONB,
    FOREIGN KEY (workspace_id, number)
        REFERENCES work_items (workspace_id, number) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS work_item_history_item_idx
    ON work_item_history (workspace_id, number, id);

-- The numbers of items that were removed, so a reader that is behind can
-- drop them. The number is not given out again.
CREATE TABLE IF NOT EXISTS work_item_removals (
    workspace_id TEXT   NOT NULL REFERENCES workspaces (workspace_id) ON DELETE CASCADE,
    number       BIGINT NOT NULL,
    seq          BIGINT NOT NULL,
    PRIMARY KEY (workspace_id, number)
);

-- What people said about official items: threads, and replies to them.
-- Beside the items, not in any document, so the same discussion is read
-- from the workspace plan and from the document an item came from.
-- comment_seq changes whenever any comment of the workspace does. ord keeps
-- comments of the same instant in the order they were written. The author
-- is not a foreign key: a comment outlives the account that wrote it, with
-- the name it was written under.
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS comment_seq BIGINT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS work_item_comments (
    id           TEXT        PRIMARY KEY,
    ord          BIGSERIAL,
    workspace_id TEXT        NOT NULL,
    number       BIGINT      NOT NULL,
    parent_id    TEXT        REFERENCES work_item_comments (id) ON DELETE CASCADE,
    body         TEXT        NOT NULL,
    author_id    TEXT        NOT NULL,
    author_name  TEXT,
    created_at   TIMESTAMPTZ NOT NULL,
    kind         TEXT        CHECK (kind IN ('comment', 'needs-resolution')),
    status       TEXT        CHECK (status IN ('open', 'resolved')),
    mentions     JSONB       NOT NULL DEFAULT '[]'::jsonb,
    FOREIGN KEY (workspace_id, number)
        REFERENCES work_items (workspace_id, number) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS work_item_comments_workspace_idx
    ON work_item_comments (workspace_id, created_at, ord);
