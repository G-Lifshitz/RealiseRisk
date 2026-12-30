# Security

## Report a problem

Please open an issue that says you found a security problem, but leave out the details, and ask for a private way to share them. Never include a real API key.

If you posted a key by accident, delete it at the provider first. Removing it from a page or a commit is not enough.

## How API keys are handled

- **In the apps:** each provider's key is stored separately and can be removed in Settings.
  - Web app: in the browser tab, or in `localStorage` if you choose "Remember on this device". Other pages served from the same address and port could read it.
  - Chrome extension: in extension storage that websites and content scripts can't read. You can choose to have it forgotten when Chrome closes. Chrome does not encrypt this storage.
  - Mobile app: in the iOS Keychain or Android's encrypted storage.
- **Without the backend:** the extension sends the key over HTTPS to the provider it belongs to, in a request header, and nowhere else. It never follows a redirect with it. The key is not in a URL, a log, a saved result or anything a web page can see. A program that happens to run where the backend would be doesn't get it either, because the extension only goes there after you turn the backend on in Settings and allow it when Chrome asks.
- **Connecting OpenRouter:** the extension uses [OpenRouter's sign-in with PKCE](https://openrouter.ai/docs/guides/overview/auth/oauth), in a window that Chrome opens for it.
  - Every attempt has a new random verifier and state. OpenRouter gets only the SHA-256 of the verifier (S256), and what comes back counts only with the state of that attempt.
  - The address that comes back holds a code, which Chrome gives to the extension without loading a page. Nobody can turn the code into a key without the verifier. That stays in memory and is sent once, over HTTPS, to swap the code for the key.
  - The key is saved in one step at the end. If you cancel or something fails, the settings stay as they were. If the panel is closed at the very last moment, OpenRouter may have made a key that RealiseRisk doesn't have. You can delete it there.
  - OpenRouter advises web apps not to keep keys in the browser, because every script of their site can read them. Extension storage is closed to websites, but it isn't encrypted. A spending limit on the key keeps the damage small if it ever leaks, so we suggest one.
- **On the way to the backend:** apps send the key in the `X-AI-Key` header, never in a URL or a request body. This is plain HTTP, meant for a backend on the same computer. Put HTTPS in front of it for anything else.
- **In the backend:** a key is used for that one request. It is not stored, logged or cached. Error messages are written by RealiseRisk, because providers sometimes repeat part of a key in theirs.
- **Hosted demo:** it has no backend and does not accept keys.

## Who can use the backend

The backend has no login. By default it refuses requests from any website other than `localhost`, `127.0.0.1` and Chrome extensions, so a site you visit can't spend your credit. It checks this itself instead of relying on CORS, which does not stop form uploads. Use `ALLOWED_ORIGINS` to change the list, for example to allow only your own extension's ID.

Programs that aren't browsers don't send an origin and are let through. Anyone who can reach the port can use keys set on the server, so don't expose it to the internet as it is.

## Custom base URLs

A base URL makes the backend call an address that someone else chose, so there are limits:

- The server's own keys are never sent to a base URL from an app.
- An address on the public internet needs `https` and the user's own key.
- `localhost` addresses work only when the request comes from the same computer.
- Other private network addresses are refused. The server's owner can set one with `OLLAMA_BASE_URL` or `CUSTOM_BASE_URL`.
- Redirects are not followed, so a key can't be passed on to another host.

## Opening web pages

To look claims up, the backend opens pages that a search found, so there are limits:

- Every address is checked first, and again after each redirect. Private and local network addresses are refused.
- No keys or cookies are sent. Only HTML up to 3 MB is read, with a time limit, and no scripts run.
- Text from a page goes to the AI model as marked data that it is told never to obey. It reaches the apps as plain text, never as HTML.

The address is looked up once for the check and once for the connection, so a hostile DNS server could still give two different answers.

When you check a link, the backend opens that link too, in the same way and up to 5 MB. The only private address it opens is one you typed yourself, on the computer the backend runs on. A public link that leads to a private address is refused.

When you check the page you are on, the Chrome extension reads that page itself, or sends it to the backend if you use one, so pages behind a login work too. It does this only after you press "Check this story" or "Get the receipts", or "Check this link" with the address of that page. It leaves out anything typed into form fields, and scripts, except for data about the author and date. No script of a page runs in the extension. The page's text then goes to the AI provider you chose, so don't check pages with private information you wouldn't paste there yourself.

Before the first check, the apps name the AI provider and what it will get, and send nothing until you agree. They ask again if you change the provider, and in the extension also if you start using OpenRouter's free models or turn on the backend.

Images from the right-click menu can be on a site that keeps extensions out. The backend, if you use one, then opens the image with the same limits as other pages, up to 20 MB, and returns it as a download that a browser won't run.

## What the extension can see and keep

- It can read a tab only after you click RealiseRisk there, and until that tab goes to another site. It has no fixed permission for any website. The only address it can ask for is the backend on your computer, `http://127.0.0.1:8000`. Chrome asks you when you turn the backend on, and turning it off gives the permission back.
- The last check of each window stays in Chrome's memory, so it is still there after you close and reopen the side panel. Only the extension's own pages can read it. "New check" deletes it, and so does closing the window or Chrome. Without the backend, the last 20 answers of the AI stay there too, until Chrome closes.
- Checks run in a hidden page of the extension. It opens for a check and closes itself about 30 seconds after the last one.

## Checks

Every push and pull request is scanned for secrets with [gitleaks](https://github.com/gitleaks/gitleaks), including the full history.
