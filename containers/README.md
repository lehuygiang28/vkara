# Self-host

One Node 26 process serves the site and the room socket. Redis stays on the compose network and is not published.

```bash
docker compose up --build
```

Open http://localhost:3000

The image is `lehuygiang28/vkara`. Port `3000` is the only host port. `REDIS_PASSWORD` and `PUBLIC_ORIGIN` are optional.

Local development uses Node 26.14.0 and pnpm 10.34.9. The patched Node floor is 26.12.1.
