# TV shells

Tizen and Android TV are thin launchers. They open `/tv` on a host you already run. The page, the room socket, and search come from that host. The shell does not bundle the player.

Self-host the host with `docker compose up --build` (see [containers/README.md](../containers/README.md)). The site is on port 3000. Redis stays inside the compose network.

The client is a Vite build aimed at Chrome 76, with `tv-polyfills.js` and `Cache-Control: no-store` on the HTML. Tizen 6.0 is the floor.

## Samsung Tizen

Source keeps the placeholder `__VKARA_TV_URL__`. The stage step bakes `VKARA_TV_URL`, or the fallback in `apps/tizen/package.json` (`vkara.defaultTvUrl`).

```sh
VKARA_TV_URL=https://your-host.example.com/tv pnpm run build:tizen
```

| Output | Path | Use |
|--------|------|-----|
| Unsigned WGT | `apps/tizen/dist/vKara.wgt` | Sideload |
| TizenBrew pack | `apps/tizen/dist/tizenbrew/` | Install through Module Manager |

Setup notes live in [apps/tizen/README.md](../apps/tizen/README.md). Supported models are Tizen 6.0 and newer.

## Android TV

The same bake order applies. `VKARA_TV_URL` wins, otherwise `apps/android-tv/package.json` `vkara.defaultTvUrl`.

```sh
VKARA_TV_URL=https://your-host.example.com/tv pnpm run build:android-tv
```

A LAN host over HTTP needs `VKARA_ALLOW_CLEARTEXT=1`. Details are in [apps/android-tv/README.md](../apps/android-tv/README.md).
