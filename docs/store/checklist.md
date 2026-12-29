# Before you submit

Based on the Chrome Web Store documentation as of December 2026.

## First, in the app

The current version is not ready for the store. These changes need to be made first.

- [ ] **Work without a terminal.** Extensions with parts that don't function [are not allowed](https://developer.chrome.com/docs/webstore/program-policies/policies), and without the backend nothing works.
- [ ] **Ask for consent in the extension.** Before the first check, say what is sent and to whom, and let people agree with a click. The store [requires this inside the product](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq). A privacy policy or a listing is not enough.
- [ ] **Leave out video downloads.** The rules forbid helping people download copyrighted videos without permission, and the backend downloads their sound.
- [ ] **Put the typefaces in the package,** so opening the popup sends nothing to Google.
- [ ] **Add space around the icon.** `icon128.png` fills its whole square. The store [asks for](https://developer.chrome.com/docs/webstore/images) a 96 x 96 picture with 16 pixels of clear space on each side.
- [ ] **Use the new summary** from [listing.md](listing.md) as `description` in the manifest.

Afterwards, update PRIVACY.md, the listing, the privacy answers and the screenshots.

## When the side panel, the consent notice and the packed typefaces land

These lines describe the popup and Google Fonts, and stop being true then.

| File | What to change |
| --- | --- |
| `PRIVACY.md`, "When the extension looks at a page" | "When you open the popup" becomes the side panel. It stays open while you move between tabs, so say when it reads the address and title of a new tab. Say that nothing is sent before you agree to the notice. |
| `PRIVACY.md`, "What is stored, and where" | Change "The popup opens". Add rows for the agreement and for any results that are now kept, with how long they stay and how to delete them. |
| `PRIVACY.md`, "Google Fonts" and "The online demo" | Remove Google for each app that no longer loads its typefaces from there. |
| `listing.md` | Say in the description that it opens in the side panel. Change "popup" in the screenshot table. |
| `privacy-answers.md` | Add a reason for `sidePanel`: "Shows RealiseRisk next to the page, so a result stays open while the user reads." Change "popup" in the reasons for `activeTab` and `storage`. Remove Google Fonts from "Remote code". |
| `checklist.md` | Tick off consent and typefaces, and remove this section. |
| `scripts/store_screenshots/shoot.mjs` | It finds the side panel in the manifest by itself. Add a click on the consent notice before the first check, then run it again. |
| `SECURITY.md` | It says nothing about Google Fonts today. If the web app still uses them, mention it there. |

Before merging that change, press "Check this story" in the side panel after switching tabs. `activeTab` gives access to one tab after a click on the icon, so reading another tab may fail. Asking for access to all websites would fix it, but adds a warning at install.

## Only the owner can do these

- [ ] **Choose a Google account.** Google suggests a new one just for this. Its address [can't be changed later](https://developer.chrome.com/docs/webstore/register).
- [ ] **Turn on 2-Step Verification** for that account. You can't publish without it.
- [ ] **Register as a developer.** Accept the agreement and pay the one-time fee. It has been US$5, but check the amount on the page.
- [ ] **Choose a publisher name.** Everyone sees it under "Offered by".
- [ ] **Add and verify a contact email.** It is shown with the extension, so don't use a private address.
- [ ] **Say whether you are a trader** under EU law. A free hobby project usually isn't one, and a paid product usually is. For traders, Google checks and publishes the legal name and contact details.
- [ ] **If you sell anything, add a postal address.** The store requires one.
- [ ] **Read the listing, the privacy policy and the privacy answers.** You are the one who confirms they are true.

## Submit

- [ ] Zip what is inside `extension/`, with `manifest.json` at the top level.
- [ ] Upload it, then fill in the listing, the screenshots and the Privacy tab.
- [ ] Add test instructions: how a reviewer can run a check, with a key made for them and a low spending limit. Never put a key in this repository.
- [ ] Start with **Unlisted** or trusted testers. The review is the same as for a public listing.
- [ ] Try the store version on a computer that never had RealiseRisk, then make it public.

Most reviews take a few days, and some take a few weeks. Google can also ask about a published extension and usually gives 7 to 30 days to fix a problem, so read the account's email.

An optional 440 x 280 picture helps the store show the extension in more places. There isn't one yet.
