# Videos

Short screen recordings of the tool. Each one follows a chapter of the [user guide](../guide/README.md), which has the
full detail of every field and button. The videos play on this page.

| # | Video | Length | What it shows | Guide chapter |
|---|---|---|---|---|
| 1 | [Demo of the tool](#demo-of-the-tool) | 5:49 | What the tool is for, then a wave: Access Management from Discover to Report, follow-ups and session logs | [Overview](../guide/02-overview.md) |
| 2 | [Create a Connected App](#create-a-connected-app) | 2:32 | Creating the Connected App each org needs: redirect URIs, grant type and scopes | [Connect](../guide/01-connect.md) |
| 3 | [Getting started](#getting-started) | 3:54 | The Connect screen: control plane, Connected App and sign-in for each org, then a first look at the workspace | [Connect](../guide/01-connect.md) |
| 4 | [Access Management](#access-management) | 10:36 | Migrating business groups, environments, teams, role groups, users and Connected Apps, and linking identity providers, from Discover to Report | [Access Management](../guide/10-access-management.md) |
| 5 | [Exchange](#exchange) | 2:33 | Migrating Exchange assets: Discover, Plan and Execute | [Exchange](../guide/11-exchange.md) |
| 6 | [API Manager](#api-manager) | 3:52 | Migrating API instances, their policies, tiers and contracts | [API Manager](../guide/12-api-manager.md) |
| 7 | [Checking the logs](#checking-the-logs) | 3:17 | Finding a session's log, reading it, and the API call log | [Overview](../guide/02-overview.md), *Session logs* |

## Demo of the tool

*Video to follow.*

## Create a Connected App

*Video to follow.*

## Getting started

*Video to follow.*

## Access Management

*Video to follow.*

## Exchange

*Video to follow.*

## API Manager

*Video to follow.*

## Checking the logs

*Video to follow.*

## Adding a video

The videos are GitHub attachments, not files in the repo, so they play in the browser and don't grow the repo's
history.

1. Record against orgs you can show in public. Before you upload, check every frame for host names, org and user
   names, email addresses, IDs, tokens and secrets ([CONTRIBUTING.md](../../CONTRIBUTING.md)). The repo is public, and
   anyone with an attachment's link can open it without signing in, so treat an upload as published.
2. Re-encode it. This keeps the text sharp at a fifth of the size or less, well under GitHub's 100 MB limit for
   videos. It also drops the cover images and tags that iMovie embeds: the cover is a full screenshot, so check it too
   if you skip this step.

   ```sh
   ffmpeg -i in.mp4 -map 0:v:0 -map 0:a:0 -map_metadata -1 -c:v libx264 -preset slow -crf 28 -tune stillimage \
     -pix_fmt yuv420p -c:a aac -b:a 96k -movflags +faststart NN-<name>.mp4
   ```

3. Upload it to a comment on the pull request that adds it. Either drag the file into the comment box in the browser,
   or use the GitHub CLI (a version whose `gh pr comment --help` lists `--attach`) with a body file that holds only
   `![](NN-<name>.mp4)`:

   ```sh
   gh pr comment <number> --body-file body.md --attach NN-<name>.mp4
   ```

   Either way the comment gets a `https://github.com/user-attachments/assets/...` link.
4. Add a section here with that link on a line of its own (it only plays when it is alone in its paragraph), and a row
   in the table. To replace a video, upload the new one and swap the link.
