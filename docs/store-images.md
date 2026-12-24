# Images and files in the store: design note

Status: **built**, for images first and then for files of any kind and for videos in demos. Where this says image, a file
is treated the same unless [Files and videos](#files-and-videos) says otherwise. Replaces the media section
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
enough for the traffic not to matter. A video or a file is at most 50 MB, and goes the same way.

| Request                                           | Who                                  |
| ------------------------------------------------- | ------------------------------------ |
| `PUT`, `GET /v2/documents/:doc/images/:hash`      | may edit / may read the document     |
| `PUT`, `GET /v2/workspaces/:id/work/images/:hash` | may edit / may read the workspace    |
| `POST` to either collection, `{ from, hash }`     | may read the source, edit the target |

- **Access is checked on the document or workspace, never on the hash.** Knowing a hash gets nobody an image. An upload
  never answers "already have it" on the strength of a copy somewhere else, which would reveal that it exists.
- The store computes the hash itself and works out the type from the first bytes. PNG, JPEG, WebP and GIF only: SVG can
  hold script.
- A browser may keep an image but asks the store each time before showing it. The store checks access again and, if it
  still holds, answers that nothing changed without sending the bytes.

## Where they are kept

An image belongs to one document, or to the workspace's work. The object is `images/<owner>/<hash>`, with a row in
PostgreSQL for its size, type and uploader. The same picture in two documents is two objects: that costs some space,
and means deleting one document can never break another.

- **Lifecycle.** It follows its owner: kept while the document can be restored or is on legal hold, removed when it is
  purged. Copying a document, or moving a ticket to the workspace, copies its images (the `POST` above).
- **No longer used in the text.** Kept until the owner is purged. Undo, history and another person's offline edits can
  all bring a picture back, and the store does not read text to find out.
- **Two systems, no shared transaction.** Writing: the object first, then the row. Deleting: the row first, then the
  object. A failure leaves at worst an object with no row. The sweep that purges documents removes those once they are a
  day old, or at once if their document is gone.
- **Backups** now have two parts. The database should be backed up first, so every row in it has its object in the
  later copy of the bucket.

**A bucket is recommended and optional.** Without one configured, the store keeps the bytes in PostgreSQL, as it does
document content, so existing deployments get images with nothing new to run. A store given a bucket later goes on
serving the images it already had in PostgreSQL.

## Which storage

The store uses four calls (put, get, delete, list) with path-style addresses and version 4 signatures, so any
S3-compatible service will do. Settings: `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`,
`S3_SECRET_ACCESS_KEY`. Four calls are about a hundred lines to sign by hand, tested against AWS's published examples,
which is preferable to adding the AWS SDK to a service with very few dependencies.

**The example deployment uses SeaweedFS** (`docker/store/compose.yaml`). It is one container that takes its key and
bucket from environment variables, with no configuration file and nothing to run afterward, and its license is
Apache-2.0. It also starts an admin page and WebDAV without a password, so the compose file publishes none of its ports:
only the store can reach it.

MinIO was the first thought, but its repository was archived on April 25, 2026 and it no longer publishes images. An
existing MinIO server still works, as should Garage, AWS and anything else with an S3 API.

## In the document

The text holds `![name](image:<hash>)`, with nothing about which store or document, so it survives a copy or a move.
Descriptions, comments and demos draw it through one component, which fetches it with the person's session. One that
cannot be fetched shows its name and why, and is asked for again every 15 seconds while the store is out of reach.

- **Adding one.** Scaled down in the browser to at most 2560 pixels on the long side and saved as WebP when that is
  smaller. GIFs are left alone, since they may be animated. The upload finishes before the text is changed, so nobody
  sees a reference to something not there yet.
- **Limits.** 10 MB each in the store after scaling. Embedded: 1 MB each, and about 20 MB in all per document. The
  second figure is a guess, to be settled by measuring how the editor and a live session behave near it.
- **Joining a workspace.** A document's embedded images are uploaded and then taken out of it. The text stays as it is,
  since the hash is the same in both places. If that stops halfway the rest stay embedded, which still works, and are
  picked up next time.
- **Copying a workspace document into the browser** embeds its images in the copy, whatever they add up to.
- **Viewers** see images and cannot add one, in a comment either: adding one is writing to the document.
- **Offline, or the store is away.** An image is embedded if it fits the limits and moved when the store is back.
- **Images on other sites**, `![x](https://…)`, are not changed by any of this.

## Files and videos

A file is attached to a description or a comment as `[trace.zip](attachment:<hash> "2.3 MB")`: a link, with its size as the
title, so that someone knows what they are about to download without asking the store.

- **Kept with the images.** Same table, same bucket, same access, same lifecycle. The routes differ, `files` for `images`:
  they take anything, up to `MAX_FILE_BYTES` (50 MB), and send it unchanged.
- **Never opened.** The store works out the type itself: an image, a video, or `application/octet-stream`, which it sends as
  an attachment. What the file claimed to be is not repeated, so an HTML file cannot run as a page of the store's.
- **Held in memory** on its way through the store, and in the browser. That is what the limit is for. Streaming would lift
  it, and is not built.
- **Not in exports.** Only images are. An export has the file's name in its place. Nor are the files and videos a store
  keeps written into a saved file or a copy made in the browser, since they can be of any size: the reference stays,
  and **Save** says how many were left. The ones a document keeps itself are part of it, and go along.
- **Not on slides.** A slide is for an audience, who cannot download anything.

A **video** is what a demo's image segment holds when its media is a video. It is fetched whole before it plays, so
the connection does not matter while presenting. In an MP4 export the encoder decodes it and draws it over the still of
its beat, frame by frame. Their sound goes into one track, silent between videos: AAC, or Opus where the browser
cannot write AAC. The other formats show the still.

## Exports

| Export     | Images                                                                        |
| ---------- | ----------------------------------------------------------------------------- |
| PDF        | Drawn. WebP and GIF become JPEG first: the PDF library lacks both.            |
| Markdown   | The person chooses: a zip with an `images` folder, or one file with base64    |
| Demo       | Embedded. Videos play in an MP4 and are a still in the other formats          |
| Saved file | The person chooses: a zip with an `images` folder, or one `.json` with base64 |

A **saved file** is what **File > Save** writes and the editor opens again, unlike an export, which is only read. The
same choice applies. The zip holds the document's `.json`, whose list of images says which file in the folder
each one is, and opening the zip puts them back. An image whose bytes are not the ones its hash names is left out. Either way it opens anywhere, with no store and nobody signed in.

- With no images there is no question, and the file is the `.json` it is today.
- Saving continuously to a file on disk, and timed copies, always write one `.json` and ask nothing.
- Images are gathered before anything is written. If one cannot be fetched, an export says which, and the person
  chooses between going on without it and stopping. A saved file is never refused: it keeps the reference and says so.
- A file handed to someone carries its pictures, which they might not be allowed to fetch, just as it carries the text.

## Where it is

| Part                                           | Where                                                                                   |
| ---------------------------------------------- | --------------------------------------------------------------------------------------- |
| Routes, both kinds of storage, purge and sweep | `store/src/images/`, `store/src/v2/imageRoutes.ts`                                      |
| Text, limits, saved files                      | `src/domain/images/`, `src/domain/storage/savedFile.ts`                                 |
| Finding, keeping and moving them               | `src/collab/trusted/imageLibrary.ts`, `moveImages.ts`                                   |
| Adding, showing and gathering them for exports | `src/components/images/`                                                                |
| Tests                                          | `scripts/verify-store-images.ts`, `verify-images-browser.ts`, `verify-files-browser.ts` |

The store is tested against PostgreSQL and SeaweedFS.

Not built: the 20 MB for embedded images is still a guess, to be settled by measuring.
