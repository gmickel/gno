---
title: Several Machines
description: Run GNO on more than one machine over the same notes and let one of them do the embedding work for all.
keywords: gno multiple machines, share embeddings, gno embed --from, embedSources, gnovec, sync embeddings, laptop desktop gpu, team embeddings
---

# Several Machines

Each machine keeps its own GNO index. The slow part of building one is embedding,
and machines with the same notes compute the same vectors. A laptop can therefore
take the finished vectors from a desktop instead of computing them again. In our
test, a machine without a dedicated GPU fetched the vectors of 25,000 chunks in 28
seconds. Its own CPU would have needed about five hours.

Only vectors are copied, and only for text the asking machine already has. Notes,
titles, links and the index database stay where they are.

## What you need

- The same notes on both machines, synced however you like: Git, Syncthing,
  iCloud, a shared drive.
- The same embedding model on both. The default preset is fine.
- GNO 2.23 or later on both.
- SSH access from the asking machine to the other one, without a password prompt.
  If `ssh desktop` works from a script, it works here. Without SSH, use
  [a file](#without-ssh-use-a-file).

## Take vectors from another machine

```bash
gno update                 # index your notes here
gno embed --from desktop   # fetch vectors, then embed what the desktop did not have
```

```text
desktop: 25,040 of 25,200 vectors received
Fetched 25,276 chunks and embedded 160 here in 2m 27s
```

`desktop` is anything `ssh` accepts: a host name, `me@desktop`, or an alias from
`~/.ssh/config`. Name several to ask them in order:

```bash
gno embed --from desktop,server
```

Each source is asked only for what the ones before it did not have. `gno index
--from desktop` does the same after updating the index.

Add `--fetch-only` to store what the sources have and compute nothing else here.
Chunks nobody had stay pending. The first fetch still computes eight chunks to
check the source.

## Make it the default

List your sources once in `index.yml`:

```yaml
embedSources:
  - desktop
  - server
```

`gno embed`, `gno index`, `gno serve` and `gno daemon` then ask them before
embedding anything here. GNO connects only when chunks are pending. If a source
is switched off, the work continues here, and the background embedder tries that
source again after 15 minutes.

`gno embed --from none` ignores the list for one run.

If GNO is not found on the other machine, or you use another index there, say so:

```yaml
embedSources:
  - host: server
    command: /opt/gno/bin/gno # how to start GNO there
    index: work # index name there
```

## Without SSH: use a file

Export the vectors on one machine and import the file on the other. This also
works on Windows, and for a team that indexes the same repository.

```bash
gno vec export --collection docs --output docs.gnovec   # on the machine that has them
gno embed --from ./docs.gnovec                          # on the other one
```

The collection can have another name on each machine. Notes that changed since the
export are embedded as usual. A file in `embedSources` needs an absolute path or
one that starts with `~/`.

## When vectors are accepted

GNO uses a source only when both machines embed identically: the same model file,
dimensions, context size and text format. Otherwise it says what differs and
embeds here.

The first time you use a machine, for every file, and whenever more than 1,000
vectors are needed, GNO computes eight of them itself and compares. If one does not match, it rejects
the source and stores nothing from it.

An interrupted transfer keeps what already arrived. The next run asks only for the
rest.

Vectors from HTTP embedding endpoints are not shared, because GNO cannot tell
which model file produced them.

## Privacy

- GNO contacts only the sources you name. It opens no port and uses your own SSH
  setup.
- This works for every collection, whatever its
  [egress policy](../CONFIGURATION.md#collection-egress-policy), because a source
  can only return vectors for text you already have.
- A source sees SHA-256 hashes of the text you ask about. It can recognise text it
  already has, and nothing else.
- Vectors can partly reveal the text they were made from. Treat a `.gnovec` file
  like the notes themselves. It contains no text, titles, paths or collection
  names.

## If it does not work

| Message                                 | What to do                                                         |
| --------------------------------------- | ------------------------------------------------------------------ |
| `not reachable (…)`                     | Check that `ssh <host> true` works without asking for anything     |
| `GNO could not be started there`        | Set `command` for the source to the full path of `gno`             |
| `its GNO is too old to share vectors`   | Update GNO on the other machine                                    |
| `has no embeddings yet`                 | Run `gno embed` on the other machine                               |
| `has a different model file`            | Run `gno models verify` on both. A damaged file is the usual cause |
| `uses another embedding model`          | Use the same preset on both                                        |
| `embeds with other settings`            | Update GNO on both and compare the embedding context size          |
| `its vectors do not match this machine` | Run `gno models verify` on both                                    |

The index itself is not meant to be copied between machines. It belongs to one
machine and holds the full text of every collection.
