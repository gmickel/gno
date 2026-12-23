---
id: native-gno-build
title: Offer GNO as a native build with Bun 1.5
---

## Goal

Make short commands and MCP servers start faster and use less memory by offering a build of GNO that Bun 1.5 has compiled to native code. It would be an optional download. The npm package and the SDK stay as source.

Parked on 23 Dec 2026: the gain is real, but the build cannot stand alone yet. Decide after `support-bun-1-5`.

## What was measured

GNO 2.23.0 on Linux x64, 345 files, medians. All variants returned the same documents, order and scores.

| | Source, Bun 1.4.2 | Native, Bun 1.5.0 |
| --- | --- | --- |
| `gno search` | 122 ms | 36 ms |
| MCP server start | 172 ms | 41 ms |
| MCP server memory after 150 calls | 204 MiB | 126 MiB |
| Web server start | 272 ms | 107 ms |
| Cold index without embedding | 2.7 s | 2.1 s |
| `gno query --fast`, model not loaded | 1.64 s | 1.53 s |

- On macOS arm64, `gno search` went from 72 to 26 ms.
- About two thirds of a short command on source is spent loading modules. That is where the gain comes from.
- Model loading dominates a cold query, so a native build barely helps there. A running server answers the same query in about 12 ms.
- The program is 654 MiB with the llama libraries for all GPU types and 336 MiB without them (141 MiB compressed).
- A plain JavaScript bundle, without compiling, made `gno search` about 15% faster. That is the cheaper step if a native build is rejected.

## What has to be solved

- **Model worker:** `node-llama-cpp` tests its library by forking its own file. In a compiled program that starts all of GNO again. It worked only with the worker run by Bun from the installed package.
- **SQLite extensions:** SQLite cannot load the Snowball and sqlite-vec libraries from inside the program. They worked as files next to it.
- **`gno serve --detach`:** reports success, but the child exits with an unknown command, because the entry script path is passed along.
- **`gno mcp install`:** writes a start command that points inside the program.
- **PDF files:** pdf.js does not find its worker. Importing the worker explicitly fixed it in a small test.
- **Configuration:** a native build ignores `.env` and `bunfig.toml` in the working folder. The source version reads both.

## Not tested

Windows, Linux arm64, musl, Intel Macs, the desktop app, signing and notarisation, updating and rolling back, session import, and runs over several days. Bun calls this mode experimental and builds only for the system it runs on, so every platform needs its own runner and its own proof.

## Open Questions

- **Is an optional download per platform worth its release, signing and support work for faster starts and less memory per MCP server?** *(owner: maintainer)*
- **Should the model worker keep running from an installed package, or must the build stand alone?** *(owner: maintainer)*
