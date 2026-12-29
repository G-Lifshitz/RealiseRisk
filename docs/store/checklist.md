# Before you submit

Based on the Chrome Web Store documentation as of December 2026.

## First, in the app

These changes need to be made first.

- [x] **Work without a terminal.** Extensions with parts that don't function [are not allowed](https://developer.chrome.com/docs/webstore/program-policies/policies). Pages, text, images and look-ups work without the backend.
- [x] **Ask for consent in the extension.** Before the first check, it says what is sent and to whom, and waits for a click. The store [requires this inside the product](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq). A privacy policy or a listing is not enough.
- [ ] **Leave out video downloads.** The rules forbid helping people download copyrighted videos without permission, and the backend downloads their sound. The extension alone can't, but its settings still offer the backend.
- [x] **Put the typefaces in the package,** so opening the extension contacts no other site.
- [ ] **Add space around the icon.** `icon128.png` fills its whole square. The store [asks for](https://developer.chrome.com/docs/webstore/images) a 96 x 96 picture with 16 pixels of clear space on each side.
- [ ] **Use the new summary** from [listing.md](listing.md) as `description` in the manifest.

Afterwards, update PRIVACY.md, the listing, the privacy answers and the screenshots.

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
