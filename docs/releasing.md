# Releasing

Releases are cut from [`CHANGELOG.md`](../CHANGELOG.md) by the **Release** workflow (`.github/workflows/release.yml`).

## While developing

Add a line item under `## [Unreleased]` for each change. Prefix it with a marker when
it should move the version:

```markdown
## [Unreleased]

- [MINOR] Timeline supports sprint markers
- [PATCH] Fix PDF font fallback
- Tidy the deployment docs
```

| Highest marker present | 0.97.3 becomes |
| ---------------------- | -------------- |
| `[MAJOR]`              | 1.0.0          |
| `[MINOR]`              | 0.98.0         |
| `[PATCH]`              | 0.97.4         |

Markers can also go on a subheading (`###` or deeper) to cover the items grouped under it:

```markdown
## [Unreleased]

### [MAJOR] Breaking changes

- Remove the v1 store API

### [PATCH]

- Fix PDF font fallback
```

When released, the marker is removed and the heading keeps its text (`### Breaking changes`).
A heading that was only a marker is named after it instead (`### [PATCH]` becomes `### Patch`).

A line with no bullet or subheading can carry a marker too (`[PATCH] Tweak to the release pipeline`).

Markers must be upper case and start the line, or come right after the list bullet or the `###`.
Unmarked lines are still published. A release is refused only when nothing in `[Unreleased]` (its
lines, list items or subheadings) has a marker.

## Cutting a release

Run **Actions → Release → Run workflow** on `main`. Check **dry_run** first to see the
version and notes in the run summary without changing anything.

A real run does everything that can fail before it publishes anything:

1. **Prepare.** Sets the new version in every `package.json` and lockfile, renames
   `[Unreleased]` to `[x.y.z] - date` (UTC) with the markers removed, and commits that to a
   branch, `release-candidate/vx.y.z`. `main` is not touched and nothing is tagged.
2. **Checks.** Runs the test suite (`test.yml`) and the performance gate (`perf.yml`) against
   that commit. The suite runs once, here.
3. **Build.** Only when both have passed: builds all three images (editor, relay, store),
   starts each one to see that it serves, and pushes them under a candidate tag that nobody
   pulls. Builds the Pages site alongside.
4. **Publish.** Only when all three images and the site are built:
   1. moves `main` to the release commit and tags it `vx.y.z`, in one push;
   2. gives all three images the release tag (`v1.2.3`), the date (`yyyy-mm-dd`) and `latest`;
   3. publishes the GitHub release, with the changelog section as its notes.
5. Deploys the site, and commits a new, empty `[Unreleased]` section to `main`.

A failure in steps 1 to 3 - a failing test, an image that does not build or start - leaves
`main`, the tags, the published images and the site exactly as they were. Fix it and run the
workflow again.

Step 4 only moves pointers (a push, and three image tags that are already uploaded), so it
takes seconds. If it or step 5 does fail part-way, for a registry outage say, choose **Re-run
failed jobs** on the same run: each step skips what is already done and carries on. Do not
start a new run for that; it would refuse the tag that now exists.

If someone pushes to `main` while a release is being checked, the publish step refuses: what
was tested is no longer what is on `main`. Nothing has been published; run the workflow
again.

Nothing listens for a published release any more, so publishing a release by hand on GitHub
builds and deploys nothing. `npm test` fails if a workflow is given a `release` trigger, if
one pushes an image outside `build-images.yml`, or if the build no longer waits for the
checks.

### Rebuilding images without a release

**Actions → Rebuild images → Run workflow**, on a release tag, rebuilds that version's three
images - to pick up operating-system package fixes, for instance. It runs the suite once,
builds and starts all three, and only then moves the date tag, `latest` and the release tag,
for the three together. Run on a branch it sets the date tag and `latest` only.

The site alone can be redeployed with **Actions → Deploy to GitHub Pages**.

To preview locally: `npx tsx scripts/release.ts prepare --notes-file notes.md --dry-run`.
