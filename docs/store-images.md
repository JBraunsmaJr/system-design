# Images in the store: design note

Status: **proposed, nothing built.** Images only; video and other files come later, if at all. Replaces the media section
of [demos.md](demos.md) where the two differ, which is on what a saved file carries.

## What it has to do

- Someone pastes, drops or picks an image in a description, comment or demo, and it shows for everyone who can read it.
- With a store, the bytes are kept in S3-compatible storage. The store decides who may fetch one.
- Every export (PDF, Markdown, demo, saved file) contains the images themselves.
- Without a store it still works: images are embedded in the document, at most 1 MB each.

## Serving them

**The browser only ever talks to the store.** The store checks access, reads the object and passes it on. The bucket is
private and needs no public address.

The alternative is a signed bucket URL. It saves the store the traffic, but the link works for anyone who has it until it
expires, whatever has happened to their access since, and the bucket has to be reachable by browsers. Images are small
enough for the traffic not to matter. Video would reopen this.

| Request                                           | Who                                  |
| ------------------------------------------------- | ------------------------------------ |
| `PUT`, `GET /v2/documents/:doc/images/:hash`      | may edit / may read the document     |
| `PUT`, `GET /v2/workspaces/:id/work/images/:hash` | may edit / may read the workspace    |
| `POST` to either collection, `{ from, hash }`     | may read the source, edit the target |

- **Access is checked on the document or workspace, never on the hash.** Knowing a hash gets nobody an image. An upload
  never answers "already have it" on the strength of a copy somewhere else, which would reveal that it exists.
- The store computes the hash itself and works out the type from the first bytes. PNG, JPEG, WebP and GIF only: SVG can
  hold script.
- Answers carry `nosniff`, the detected type and `Cache-Control: private`. Someone who loses access can keep what their
  browser already has, as they could with a screenshot.

## Where they are kept

An image belongs to one document, or to the workspace's work. The object is `images/<owner>/<hash>`, with a row in
PostgreSQL for its size, type and uploader. The same picture in two documents is two objects: that costs some space,
and means deleting one document can never break another.

- **Lifecycle.** It follows its owner: kept while the document can be restored or is on legal hold, removed when it is
  purged. Copying a document, or moving a ticket to the workspace, copies its images (the `POST` above).
- **No longer used in the text.** Kept until the owner is purged. Undo, history and another person's offline edits can
  all bring a picture back, and the store does not read text to find out.
- **Two systems, no shared transaction.** Writing: the object first, then the row. Deleting: the row first, then the
  object. A failure leaves at worst an object with no row, which a daily sweep removes once it is a day old.
- **Backups** now have two parts. The database should be backed up first, so every row in it has its object in the
  later copy of the bucket.

**The bucket is optional.** Without one configured, the store keeps the bytes in PostgreSQL, as it does document
content, so existing deployments get images with nothing new to run.

## Which storage

The store uses four calls (put, get, delete, list) with path-style addresses and version 4 signatures, so any
S3-compatible service will do. Settings: `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`,
`S3_SECRET_ACCESS_KEY`. Four calls are about a hundred lines to sign by hand, tested against AWS's published examples,
which is preferable to adding the AWS SDK to a service with very few dependencies.

**Not MinIO for the example deployment.** Its repository was archived on April 25, 2026, says it is no longer maintained,
and offers the community edition as source only, with no published image. An existing MinIO server will still work.

| Checked December 2026                               | License    | One container                                |
| --------------------------------------------------- | ---------- | -------------------------------------------- |
| [Garage](https://garagehq.deuxfleurs.fr/)           | AGPL-3.0   | `--single-node --default-bucket`, and a file |
| [SeaweedFS](https://github.com/seaweedfs/seaweedfs) | Apache-2.0 | Environment variables only                   |

**Proposed: Garage** in `docker/store/compose.yaml`. Its documentation lists every call needed as supported, and it does
only this job. SeaweedFS also starts an admin page and WebDAV, which its README warns are open without a password. Garage
runs as a separate, unmodified service, so its license does not reach this project, but an organization that does not
allow AGPL software would choose SeaweedFS.

## In the document

The text holds `![name](image:<hash>)`, with nothing about which store or document, so it survives a copy or a move.
Descriptions, comments and demos draw it through one component, which fetches it with the person's session. One that
cannot be fetched shows its name and why, in the space it would have taken.

- **Adding one.** Scaled down in the browser to at most 2560 pixels on the long side and saved as WebP when that is
  smaller. GIFs are left alone, since they may be animated. The upload finishes before the text is changed, so nobody
  sees a reference to something not there yet.
- **Limits.** 10 MB each in the store after scaling. Embedded: 1 MB each, and about 20 MB in all per document. The
  second figure is a guess, to be settled by measuring how the editor and a live session behave near it.
- **Joining a workspace.** A document's embedded images are uploaded and its text pointed at them. If that stops halfway
  the rest stay embedded, which still works, and are picked up next time.
- **Offline, or the store is away.** An image is embedded if it fits the limits and moved when the store is back.
- **Images on other sites**, `![x](https://…)`, are not changed by any of this.

## Exports

| Export     | Images                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------- |
| PDF        | Drawn. Today it prints `[name]`. WebP and GIF become PNG first: the PDF library lacks both. |
| Markdown   | Files in the zip's `images` folder, which exists already                                    |
| Demo       | Embedded                                                                                    |
| Saved file | Embedded, so that it opens anywhere                                                         |

Images are gathered before anything is written. If one cannot be fetched the person is told which, and chooses between
exporting without it and stopping. A saved file is never refused: it keeps the reference and says so.

Embedding makes saved files larger, and it means a file handed to someone carries pictures they might not be allowed to
fetch, just as it carries the text. `demos.md` had saved files keep references instead.

## Order of work

1. The store: routes, both kinds of storage, purge and sweep, tests against a real Garage.
2. Adding and showing images in descriptions, comments and demos, embedded and stored.
3. Exports.
4. Joining a workspace, copying, promoting.
5. Compose file, deployment guide, user guide.

## To decide

1. **Garage or SeaweedFS** in the example deployment. Proposed: Garage.
2. **PostgreSQL when there is no bucket**, or no images without one. Proposed: PostgreSQL.
3. **Saved files embed images**, rather than keeping references. Proposed: embed.
