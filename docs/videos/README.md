# Videos

Short screen recordings of the tool. Each one follows a chapter of the [user guide](../guide/README.md), which has the
full detail of every field and button.

| # | Video | Length | What it shows | Guide chapter |
|---|---|---|---|---|
| 1 | [Demo of the tool](01-demo.mp4) | 5:49 | What the tool is for, then a wave: Access Management from Discover to Report, follow-ups and session logs | [Overview](../guide/02-overview.md) |
| 2 | [Create a Connected App](02-create-connected-app.mp4) | 2:32 | Creating the Connected App each org needs: redirect URIs, grant type and scopes | [Connect](../guide/01-connect.md) |
| 3 | [Getting started](03-user-guide.mp4) | 3:54 | The Connect screen: control plane, Connected App and sign-in for each org, then a first look at the workspace | [Connect](../guide/01-connect.md) |
| 4 | [Access Management](04-access-management.mp4) | 10:36 | Migrating business groups, environments, teams, role groups, users and Connected Apps, and linking identity providers, from Discover to Report | [Access Management](../guide/10-access-management.md) |
| 5 | [Exchange](05-exchange.mp4) | 2:33 | Migrating Exchange assets: Discover, Plan and Execute | [Exchange](../guide/11-exchange.md) |
| 6 | [API Manager](06-api-manager.mp4) | 3:52 | Migrating API instances, their policies, tiers and contracts | [API Manager](../guide/12-api-manager.md) |
| 7 | [Checking the logs](07-checking-logs.mp4) | 3:17 | Finding a session's log, reading it, and the API call log | [Overview](../guide/02-overview.md), *Session logs* |

The videos are MP4 (H.264 and AAC), so they play in any browser or media player. On GitHub, open a video and choose
**View raw** to play or download it.

## Adding a video

1. Record against orgs you can show in public. Before you add the video, check every frame for host names, org and
   user names, email addresses, IDs, tokens and secrets: the repo is public ([CONTRIBUTING.md](../../CONTRIBUTING.md)).
   The open source check (`openSourceHygiene.test.ts`) skips files over 1 MB, so it doesn't look inside videos.
2. Keep it small. GitHub refuses files over 100 MB, and every version stays in the history for good. This keeps the
   text sharp at a fifth of the size or less. It also drops the cover images and tags that iMovie embeds: the
   cover is a full screenshot, so check it too if you skip this step.

   ```sh
   ffmpeg -i in.mp4 -map 0:v:0 -map 0:a:0 -map_metadata -1 -c:v libx264 -preset slow -crf 28 -tune stillimage \
     -pix_fmt yuv420p -c:a aac -b:a 96k -movflags +faststart NN-<name>.mp4
   ```

3. Name it `NN-<name>.mp4`, add a row to the table above, and link it from the guide chapter it follows if that helps.
