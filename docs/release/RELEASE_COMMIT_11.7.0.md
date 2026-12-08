# v11.7.0 release commit

v11.7.0 is this commit on `main`:

```
1abb054494acb140b8b855951d56705e49d2ef69
```

(the merge of PR 73, 2026-12-08). Work merged after it (the Studio Store,
the remaining roadmap items, the UX pass) belongs to the next release, so
tag this exact commit, not the tip of `main`:

```
git fetch origin
git tag -a v11.7.0 1abb054494acb140b8b855951d56705e49d2ef69 -m "Lights Out v11.7.0"
git push origin v11.7.0
```

Only after the owner hardware check
([OWNER_HARDWARE_CHECK_11.7.0.md](OWNER_HARDWARE_CHECK_11.7.0.md)) passes
and the release key is pinned. The key is pinned by a commit after this
one, so `release-signature.js` verification on the tagged tree needs the
pinned `allowed_signers` from `main` (or the copy on the Proof Foundry
site).

**When to push the tag.** At this commit, three School Night tests read the
real clock and fail between about 06:59 and 15:00 in the CI runner's time
zone (UTC), that is about 23:59 to 08:00 Mountain time. The app is fine; the
tests were fixed after this commit. Push the tag outside that window, or if
the tag build fails on those tests, re-run it later. A failed build publishes
nothing.
