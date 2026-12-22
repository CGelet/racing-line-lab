# Racing Line Lab on a homelab

The game is one static HTML file (`site/index.html`; from this repo, copy `dist/index.html` there after `npm run build`). It needs no database or server-side code. Each player's plans and best times are saved in their own browser.

## Run it

```sh
docker compose up -d
```

Then open `http://<server-ip>:8080` from any device on your network.

To update the game, replace `site/index.html` with the new file. No restart is needed.

## Letting friends and family in

Pick one. None of them needs a port opened on your router.

- **Tailscale (private).** Invite family to your tailnet, or share just this machine with them, and run `tailscale serve --bg 8080` on the server. Only people you've let in can reach it, and it gets HTTPS on your tailnet name.
- **Tailscale Funnel or Cloudflare Tunnel (public link).** Either gives you an HTTPS address anyone can open, with your home IP hidden behind the provider. Use this if you want to text a link to people who won't install anything.

Avoid forwarding a router port straight to the server: it exposes your home IP and puts a server you maintain directly on the internet.

## Notes

- The page loads its fonts from Google Fonts. Without internet access it falls back to system fonts and works the same.
- The Share button in the header only appears inside Claude, so on your server it simply isn't shown.
- `Caddyfile` sets a strict content security policy: the page can't load or send anything except its own code and those fonts.
