# Store listing

Text for the Chrome Web Store. It describes version 0.2.0, which still needs the backend. When that changes, rewrite "What you need" before you submit.

## Name

RealiseRisk

## Summary

At most 132 characters. The store takes it from `description` in `extension/manifest.json`, so it has to be changed there.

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
> 2. Press "Check this story". You can also paste text or a link, add an image, or use the right-click menu.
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
> • The free, open-source RealiseRisk backend, running on your computer. Setting it up takes Python and a terminal. The steps are on the project page.
> • An API key from an AI provider, or a model on your own computer. Your provider may charge you for its use.
>
> YOUR PRIVACY
> RealiseRisk reads a page only after you click its icon or use its menu there. Before the first check, it says where things go and waits for your OK. What you check goes to the AI provider you choose, and search words go to the services that look claims up. There is no account, no ads and no tracking, and the makers of RealiseRisk never receive your key or what you check.
>
> GOOD TO KNOW
> AI makes mistakes, and so do sources. A claim without a source is not false, and a claim with sources is not proven. Open the quotes before you rely on them. This is not medical, legal or financial advice.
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

The article, the newspaper and the sources are invented, and the AI's answers were written for the pictures. The side panel and the backend are the real ones. Take new pictures when the panel changes. This takes about 15 seconds, opens no window and needs no API key:

```bash
npm install --no-save playwright && npx playwright install --no-shell chromium
PYTHON=.venv/bin/python node scripts/store_screenshots/shoot.mjs
```

Look at every picture before you commit it. The script stops if the look-ups don't find what they should, but it can't tell if something looks wrong.
