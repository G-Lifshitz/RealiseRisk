# Answers for the Privacy tab

For version 0.3.0, checked against the store's [policies](https://developer.chrome.com/docs/webstore/program-policies/policies) and [user data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq) on 30 December 2026. Every answer has to match [PRIVACY.md](../../PRIVACY.md) and the code, so check them again before each submission.

## Single purpose

> RealiseRisk helps people judge what they read. When asked, it marks the claims in a page, text or image, rates their risk and shows what other sources say about them.

## Why each permission is needed

| Permission | Reason to give |
| --- | --- |
| `activeTab` | When the user clicks the icon or the right-click menu, the side panel shows the title and address of the current page. When the user starts a check, it reads that page or the text they selected. It has no access to other tabs until the user clicks there too, or to any page before the user acts. |
| `sidePanel` | Shows RealiseRisk next to the page, so a result stays open while the user reads. |
| `scripting` | Runs two short functions from the extension's own package in the current tab, after a click: one returns the selected text, the other returns the page without form fields and scripts, except for data about its author and date. |
| `offscreen` | Opens a hidden page of the extension that finds the article in the page the user checks, which needs a DOM, and waits for the AI's answer about it. That can take minutes, longer than Chrome lets a service worker wait. It closes itself afterwards. |
| `contextMenus` | Adds three items to the right-click menu, to check a selection, an image or a page. |
| `identity` | For "Connect with OpenRouter": when the user clicks it, Chrome opens OpenRouter's own site in a window and hands the extension the address it ends at, so the user gets an API key without copying one. Only `launchWebAuthFlow` and `getRedirectURL` are used. The extension does not ask for the user's Google account, name or email address. |
| `storage` | Keeps the user's settings on their device: the AI provider, API key, model and base URL. It remembers which provider the user agreed to send things to, and keeps the last check until the user starts a new one or closes Chrome, so closing the side panel loses nothing. The last 20 answers stay in memory until Chrome closes, so the same check is not paid for twice. It also passes what was picked in the right-click menu to the side panel, which then deletes it. |
| Optional host `http://127.0.0.1:8000/*` | The optional RealiseRisk backend, which the user can run on the same computer to check links to other pages, search the whole web and use more AI providers. The extension refuses links to video sites, and tells the backend with every link to read only the page's text and download no video. Chrome asks for this only when the user turns the backend on in Settings, and turning it off gives it back. The extension has no other host permission: the AI providers and the look-up services allow calls from a browser. |

## Remote code

**No, I am not using remote code.** All scripts, styles and typefaces are in the package.

## Data use

The names of the boxes may differ a little in the dashboard. The store counts data that stays on the user's device too.

| Type of data | Answer | Why |
| --- | --- | --- |
| Personally identifiable information | No | It asks for none |
| Health information | No | It asks for none |
| Financial and payment information | No | It asks for none |
| Authentication information | **Yes** | It stores the user's API key, which they paste or get from OpenRouter by approving it there, and sends it to the provider they chose |
| Personal communications | No | It does not look for messages. A user can choose to check one, which counts as website content |
| Location | No | |
| Web history | **Yes** | It sends the address and title of a page to the AI provider, only for pages the user checks. It keeps no list of them |
| User activity | No | It does not record clicks, scrolling or typing |
| Website content | **Yes** | It sends the text or image the user checks to the AI provider they chose |

All three statements can be confirmed:

- Data is not sold or passed to third parties, outside of the approved uses. It goes to the AI provider the user chose and to the services that look claims up, because the check needs it. OpenRouter's free models are off until the user turns them on. The companies that run those may keep what they get and train their AI on it, which the extension says next to the switch and again before the first check with them.
- Data is not used for anything unrelated to the single purpose.
- Data is not used to judge creditworthiness or for lending.
