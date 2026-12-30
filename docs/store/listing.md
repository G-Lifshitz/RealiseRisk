# Store listing

Text for the Chrome Web Store. It describes version 0.3.0, which works without the backend. Checked against the store's [policies](https://developer.chrome.com/docs/webstore/program-policies/policies) on 30 December 2026.

## Name

RealiseRisk

## Summary

[At most 132 characters](https://developer.chrome.com/docs/extensions/reference/manifest/description). The store takes it from `description` in `extension/manifest.json`. A test checks that both are the same.

> Marks the claims on the page you're reading and shows what other sources say, with quotes and links. You decide what to believe.

## Category and language

- Category: News & Weather, or Tools if that is not offered
- Language: English

## Description

> RealiseRisk marks the claims in an article, a text or an image, the way an editor marks a proof. Then it looks up the ones that matter most and shows you what other sources say, in their own words.
>
> It does not tell you what is true or false. It gives a risk rating, the reasons for it, and quotes for and against. You decide.
>
> HOW IT WORKS
> 1. Open a page and click the RealiseRisk icon. It opens in Chrome's side panel, so your result stays next to the page while you read its sources.
> 2. Press "Check this story". You can also paste text, add an image, or use the right-click menu.
> 3. Read the marks. Wavy, double and single lines show how much harm a claim could do. Circles show wording that pushes you to react.
> 4. Open a claim to see quotes from other sources, each with a link to its page.
>
> WHAT YOU GET
> • A risk rating with reasons
> • Up to three claims looked up per check, and more if you ask
> • Only quotes that were found, word for word, on the page they come from
> • Hints that a text or image may be made with AI
> • Steps to check a claim yourself
> • Two looks: a tabloid front page or a printed receipt
>
> WHAT YOU NEED
> • An account at OpenRouter, which you connect by approving RealiseRisk on its site, or an API key from OpenAI or Anthropic (Claude). They charge you for its use, and every result shows what it used.
> • Or OpenRouter's free models, if you turn them on. They allow about 10 checks a day at most, are slower and make more mistakes. The companies that run them may keep what you check and train their AI on it, so don't use them for anything private.
> • Nothing else. If you run the free, open-source RealiseRisk backend on your computer, you can also check links to other pages, search the whole web and use other AI providers. The extension doesn't check videos, only the project's web app and mobile app do. The steps are on the project page.
>
> YOUR PRIVACY
> RealiseRisk reads a page only after you click its icon or use its menu there. Before the first check, it says where things go and waits for your OK. What you check goes to the AI provider you choose, and search words go to the services that look claims up. There is no account, no ads and no tracking, and the makers of RealiseRisk never receive your key or what you check.
>
> GOOD TO KNOW
> AI makes mistakes, and so do sources. A claim without a source is not false, and a claim with sources is not proven. Open the quotes before you rely on them. This is not medical, legal or financial advice.
>
> The article, the sources and the AI's answers in the pictures are made up.
>
> RealiseRisk is open source under the MIT license.

## Links

| Field | Address |
| --- | --- |
| Homepage | https://github.com/G-Lifshitz/RealiseRisk |
| Support | https://github.com/G-Lifshitz/RealiseRisk/issues |
| Privacy policy | https://github.com/G-Lifshitz/RealiseRisk/blob/main/PRIVACY.md |

## Screenshots

Upload them in this order. All are 1280 x 800, the size the store prefers, and five is the most it takes.

| File | Shows |
| --- | --- |
| `screenshots/1-tabloid-start.png` | The side panel next to an article, before the check |
| `screenshots/2-tabloid-result.png` | The rating and what the look-ups found |
| `screenshots/3-tabloid-sources.png` | One claim, with quotes from two sources |
| `screenshots/4-receipts-result.png` | The same result in the Receipts look |
| `screenshots/5-receipts-marks.png` | The marks on the text |

The article, the newspaper and the sources are invented, and the AI's answers were written for the pictures. The side panel is the real one, without the backend. On its own it looks claims up in Wikipedia and in Europe PMC, so the invented sources are an encyclopedia and a site with medical reviews.

Take new pictures when the panel changes. This takes about 20 seconds, opens no window and needs no API key:

```bash
(cd tests/browser && npm install && npm run setup)
node scripts/store_screenshots/shoot.mjs
```

Look at every picture before you commit it. The script stops if the look-ups don't find what they should, but it can't tell if something looks wrong.

## Icon and small picture

| File | Where it goes |
| --- | --- |
| `extension/icons/icon128.png` | In the zip, for the store and for installing. It is `docs/brand/icon.svg` at 96 x 96 with 16 clear pixels on each side, as the store [asks](https://developer.chrome.com/docs/webstore/images) |
| `extension/icons/icon16.png`, `icon32.png` and `icon48.png` | In the zip, for Chrome's toolbar and menus. They fill their square, and the two smallest are the simpler `web/icon.svg` |
| `promo-440x280.png` | Upload it as the small promo tile. It is `docs/brand/promo.svg`. It is optional, but the store shows extensions without one after the others |
