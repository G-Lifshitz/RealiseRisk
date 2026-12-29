# Answers for the Privacy tab

For version 0.2.0. Every answer has to match [PRIVACY.md](../../PRIVACY.md) and the code, so check them again before each submission.

## Single purpose

> RealiseRisk helps people judge what they read. When asked, it marks the claims in a page, text or image, rates their risk and shows what other sources say about them.

## Why each permission is needed

| Permission | Reason to give |
| --- | --- |
| `activeTab` | When the user clicks the icon or the right-click menu, the popup shows the title and address of the current page. When the user starts a check, it reads that page or the text they selected. It has no access to other tabs, or to any page before the user acts. |
| `scripting` | Runs two short functions from the extension's own package in the current tab, after a click: one returns the selected text, the other returns the page without scripts and form fields. |
| `contextMenus` | Adds three items to the right-click menu, to check a selection, an image or a page. |
| `storage` | Keeps the user's settings on their device: the AI provider, API key, model and base URL. It also passes what was picked in the right-click menu to the popup, which then deletes it. |
| Host `http://127.0.0.1:8000/*` | The RealiseRisk backend, which the user runs on the same computer. It is the only host the extension has permission for. |

## Remote code

**No, I am not using remote code.** All scripts are in the package. The popup loads a stylesheet and typefaces from Google Fonts, which contain no logic.

## Data use

The names of the boxes may differ a little in the dashboard. The store counts data that stays on the user's device too.

| Type of data | Answer | Why |
| --- | --- | --- |
| Personally identifiable information | No | It asks for none |
| Health information | No | It asks for none |
| Financial and payment information | No | It asks for none |
| Authentication information | **Yes** | It stores the user's API key and sends it to the provider they chose |
| Personal communications | No | It does not look for messages. A user can choose to check one, which counts as website content |
| Location | No | |
| Web history | **Yes** | It sends the address and title of a page to the AI provider, only for pages the user checks. It keeps no list of them |
| User activity | No | It does not record clicks, scrolling or typing |
| Website content | **Yes** | It sends the text or image the user checks to the AI provider they chose |

All three statements can be confirmed:

- Data is not sold or passed to third parties, outside of the approved uses. It goes to the AI provider the user chose and to the services that look claims up, because the check needs it.
- Data is not used for anything unrelated to the single purpose.
- Data is not used to judge creditworthiness or for lending.
