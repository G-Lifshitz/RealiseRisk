# Privacy policy

Last updated: 30 December 2026

RealiseRisk checks an article, a text or an image when you ask it to. This page covers the Chrome extension, the web app, the mobile app, and the backend that you can run on your own computer. The extension works without the backend. The other two need it.

**In short**

- The extension talks to the AI provider you choose directly. If you run the backend, the apps talk to it, and it talks to the provider. We have no server in between.
- We, the people who make RealiseRisk, never receive your API keys, the pages you check or your results.
- There are no accounts, no ads and no tracking. The apps send us no usage data.
- To check something, RealiseRisk has to send it to the AI provider you choose. To compare claims, it also searches other sources. Both are described below.
- Before the first check, the apps say where things go. Nothing is sent to an AI provider until you agree. They ask again if you change the provider or start using OpenRouter's free models, and in the extension also if you turn on the backend.

## When the extension looks at a page

- **When you click the RealiseRisk button or use its right-click menu,** the side panel opens. It reads the address and title of the tab you are on, to show you what it would check. The panel stays open while you browse, and Chrome lets it see that tab until the tab goes to another site.
- **When you switch to another tab,** it can't read anything there, not even the address, until you click RealiseRisk on that tab too.
- **When you press "Check this story" or "Get the receipts", or "Check this link" with the address of that same tab,** it reads the page as you see it, including on sites where you are signed in. It leaves out embedded frames, anything typed into form fields, and scripts, except for the data in which a page names its author and date. The extension finds the article in it, and only that text goes to the AI provider. If you use the backend, the page goes there first. If the page is over 5 million characters, the backend gets only the address, and without a backend it can't be checked.
- **When you press "Use selected text" or use the right-click menu,** it takes the text, image or page you picked.

It does not run on pages by itself, does not read tabs you didn't click it on and does not keep a list of the pages you visit.

## What is stored, and where

| Where | What | Until |
| --- | --- | --- |
| Chrome extension | The provider you chose, whether you use the backend, and for each provider your API key, model and base URL | You remove the key in Settings or remove the extension. If you turn off "Remember on this device", Chrome forgets all of it when it closes |
| Chrome extension | What you picked in the right-click menu | The side panel opens, or Chrome closes |
| Chrome extension, in memory only | The last check of each window: what was checked, with the page's text or the image, the result and what the look-ups found. It is there so that closing the panel loses nothing | You press "New check" or "Stop", start another check, close the window or close Chrome |
| Chrome extension without the backend, in memory only | The last 20 answers, so the same check is not paid for twice: analyses, descriptions of images, and what look-ups found, with the quotes in them | Newer ones take their place, or you close Chrome |
| Web app | The same provider settings | You close the tab. If you turn on "Remember on this device", they stay until you remove them |
| Mobile app | The same provider settings, in the iOS Keychain or Android's encrypted storage | You remove the key in Settings. iOS can keep the other settings after you delete the app |
| All apps | The AI provider you agreed to send things to | You agree to another one, clear the app's data or remove the extension |
| All apps | The look you chose, and whether claims are looked up | You clear the app's data or remove the extension |
| Backend on your computer, in memory only | The last 512 results, which include the text that was checked, the last 32 pages it read, and recent Wikipedia articles and searches | Newer ones take their place, or you stop the backend |
| Backend on your computer, in memory only | The network addresses of the apps that called it, to limit how often they can | You stop the backend |

"Remove key" deletes the key and keeps the model and base URL you set. Chrome does not encrypt the extension's storage, so someone with access to your computer account could read a key there.

The backend keeps nothing on disk. It uses temporary files in two cases and deletes them afterwards: for the sound of a video, and for an uploaded image over 1 MB. Its terminal shows the address of each app that calls it, which function was called, the AI model and the number of tokens. It does not show keys, page addresses or content.

## What is sent, and to whom

**The backend on your computer,** if you use it. The extension contacts it only after you turn it on in Settings and allow it when Chrome asks. Turning it off gives that permission back. The apps send it what you want to check, and your key in a request header. It uses the key for that one request and does not store it.

**The AI provider you choose.** Over HTTPS, unless you set up a model or server of your own without it. It receives:

- your API key, in a request header
- the text you check, or the text of the page, up to about 24,000 characters. It is usually sent twice, because a second request reviews the first answer
- the address and title of the page, if there is one, and which app you use
- an image you check, with its file name
- in the web app and the mobile app, the sound of a video you check
- for each claim that is looked up: the claim, search words, and passages from the pages that were found

If you choose OpenRouter's free models, each request goes to a company that OpenRouter picks. OpenRouter allows such companies to keep what they get and to train their models on it. The extension never uses free models unless you turn them on.

If you choose OpenRouter, it passes requests on to the company that runs the model, and web searches go to a search company called Exa.

What a provider does with this, and how long it keeps it, is set by its own terms and your account settings. Some use what you send to train their models, most often on free plans. Read your provider's terms before you check anything private.

**OpenRouter, when you press "Connect with OpenRouter".** Chrome opens a window with OpenRouter's own site, where you sign in or make an account. We don't see your password or what you do there. OpenRouter learns the name RealiseRisk, the address of the extension and the spending limit we suggest. If you approve, the extension gets an API key and keeps it like one that you pasted. If you don't, nothing changes. You can delete the key in Settings and, to end it for good, on [OpenRouter's site](https://openrouter.ai/settings/keys).

**Search services and websites.** Up to three claims per check are looked up. You can turn this off in Settings, and still look up a claim yourself by pressing its button. Then these are sent, by the backend or, without it, by the extension:

- search words taken from the claim to Wikipedia
- the same words to Europe PMC, for claims about health, science or climate
- with the backend, the same words to SerpApi, only if you set a SerpApi key there
- with the backend, requests to the pages that were found, up to 12 per claim, plus the sources that Wikipedia cites when no wider web search is available

These services see your IP address, as with any visit. They do not receive your API key or cookies, and we do not send them your page's address.

**The site you check.** Without the backend, the extension only reads the page you have open, and doesn't open links. With it, if you paste a link, or the extension could not read the page, the backend opens the link itself. That site then sees your IP address. For links to posts on X, the backend asks X's public embed service for the post. If you check a video in the web app or the mobile app, a tool called yt-dlp downloads the sound from the video's site. The extension refuses links to video sites, and tells the backend to read only the text of any other page. If you check an image from the right-click menu, the extension loads it from the site it is on. If that site doesn't allow it, the backend loads it if you use one, without your cookies.

**Nobody else.** All apps have their typefaces and scripts built in, so opening them contacts no other site.

## The website

The [website](https://g-lifshitz.github.io/RealiseRisk/) describes RealiseRisk and has [prewritten samples](https://g-lifshitz.github.io/RealiseRisk/app.html). It has no backend and no fields to type in, and does not accept API keys. It is hosted on GitHub Pages, so [GitHub's privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) applies to your visit.

## What we do not do

We do not sell data, use it for ads, or use it to judge anyone's credit. No person on our side reads what you check, because it never reaches us.

RealiseRisk's use of information from Chrome follows the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the Limited Use requirements.

## Running the backend for other people

The backend is made for one person on their own computer. Someone who runs it for others can see what those people send through it, and this policy does not cover them.

## Changes and questions

Changes to this page are listed in its [history](https://github.com/G-Lifshitz/RealiseRisk/commits/main/PRIVACY.md). Ask questions on the [issues page](https://github.com/G-Lifshitz/RealiseRisk/issues). It is public, so leave out keys and private details. [SECURITY.md](SECURITY.md) explains how keys are protected.
