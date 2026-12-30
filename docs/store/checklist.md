# Before you submit

Based on the Chrome Web Store documentation as of 30 December 2026.

## First, in the app

One decision is left.

- [x] **Work without a terminal.** Extensions with parts that don't function [are not allowed](https://developer.chrome.com/docs/webstore/program-policies/policies). Pages, text, images and look-ups work without the backend.
- [x] **Ask for consent in the extension.** Before the first check, it says what is sent and to whom, and waits for a click. The store [requires this inside the product](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq). A privacy policy or a listing is not enough.
- [ ] **Decide about videos.** The extension alone can't download them, but its settings offer the backend, which downloads their sound. The store forbids extensions that ["encourage, facilitate, or enable"](https://developer.chrome.com/docs/webstore/program-policies/policies) downloading copyrighted media without permission, and [names YouTube](https://developer.chrome.com/docs/webstore/troubleshooting) as an example. Don't submit before the extension refuses videos with the backend too, and the listing, the settings and the privacy answers no longer offer them. The web app and the mobile app aren't in the store and can keep them.
- [x] **Put the typefaces in the package,** so opening the extension contacts no other site.
- [x] **Ask before using the backend.** Its address is an optional permission. Chrome asks for it when someone turns the backend on, and turning it off gives it back.
- [x] **Add space around the icon.** The store [asks for](https://developer.chrome.com/docs/webstore/images) a 96 x 96 picture with 16 pixels of clear space on each side.
- [x] **Use the new summary** from [listing.md](listing.md) as `description` in the manifest.
- [x] **Take new pictures** without the backend.

One thing a reviewer could ask about: the FAQ [says](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq) that stored user data has to be encrypted, and Chrome doesn't encrypt the storage that the API key is in. The policy itself only asks for encryption on the way. PRIVACY.md says this openly, and people can turn off "Remember on this device", so that the key is only kept in memory.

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

- [ ] Run `python scripts/pack_extension.py`. It makes `realiserisk-0.3.0.zip`, which stays out of Git, and stops if something is wrong. A higher version is needed for every later upload.
- [ ] Upload it, then fill in the listing, the screenshots, the small picture and the Privacy tab.
- [ ] Add test instructions: how a reviewer can run a check, with a key made for them and a low spending limit. Never put a key in this repository.
- [ ] Start with **Unlisted** or trusted testers. The review is the same as for a public listing.
- [ ] Try the store version on a computer that never had RealiseRisk. Turn the backend on once, and answer Chrome's question with no and with yes, because the tests can't click there. Then make it public.

Most reviews take a few days, and some take a few weeks. Google can also ask about a published extension and usually gives 7 to 30 days to fix a problem, so read the account's email.
