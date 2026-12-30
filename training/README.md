# Training our own model

An experiment: can a small open model do the analysis well enough to run RealiseRisk for free, privately and faster than a
large one? This folder builds a pilot of 200 examples to find out whether the training data would be good enough.

Nobody needs this folder to use RealiseRisk.

## Steps

You need [Ollama](https://ollama.com) and the backend's requirements. Run these from the repository's root:

```bash
ollama pull gemma4:12b && ollama pull gemma4:26b
python -m training.collect    # 270 texts, a few minutes
python -m training.draft      # drafts an answer for each; continues where it stopped
python -m training.report     # automatic checks, and agreement with people's judgments
python -m training.review     # optional: look through 50 drafts in the browser
```

Drafts go through the app's own analysis, quote check and second check, so an example is exactly what the app expects.

**Go or no-go** depends on datasets that several people judged, not on one person's opinion. Fixed rules in `checked.py` turn
their judgments into what a draft should say:

| What people judged | What the draft should say | Enough |
| --- | --- | --- |
| A message is a scam | High risk | 80% |
| A message is normal | Low, or too little to assess | 80% |
| Health reviewers found that a story explains benefits, harms, evidence and sources well | Low risk | 80% |
| Health reviewers found that a story explains neither benefits, harms nor evidence well | Medium or high risk | 80% |
| Sentences in a debate that state a fact | The claims it lists are among them | 80% |
| Sentences in a debate that are worth checking | It lists them | 60% |

Every row has to pass. With 20 to 30 texts each, a score can be off by 15 points or more, so read a narrow pass or fail as
"not sure". The health reviewers scored reporting, not risk, so those two rows are our reading of their scores.

## Texts

| Group | Texts | Source | License |
| --- | --- | --- | --- |
| News articles with tagged propaganda phrases | 60 | [SemEval-2020 Task 11](https://zenodo.org/records/3952415) | CC BY 4.0 |
| Real scam, spam and normal messages | 60 | [Scam Shield SMS](https://huggingface.co/datasets/rasheq/scam-shield-sms) | CC BY 4.0, some MIT |
| News in English, Spanish and German | 50 | Wikinews, from [izumi-lab](https://huggingface.co/datasets/izumi-lab/wikinews-en-20230728) and [Fumika](https://huggingface.co/datasets/Fumika/Wikinews-multilingual) | CC BY 2.5 |
| News in Hebrew | 10 | [Hebrew Wikinews](https://he.wikinews.org) | CC BY 4.0 |
| Health posts, satire and opinion | 20 | Invented by `gemma4:12b` from ideas in `gaps.py` | Made for this project |

These 70 only check the drafts and are never trained on. The labels are open, but the health stories themselves still belong
to their publishers.

| Group | Texts | Source | License |
| --- | --- | --- | --- |
| Health news scored by two or three reviewers | 50 | [FakeHealth](https://zenodo.org/records/3862989), from HealthNewsReview.org | CC BY 4.0 |
| US presidential debates with marked sentences | 20 | [ClaimBuster](https://zenodo.org/records/3836810) | CC BY 4.0 |

## Rules

- **Clean texts only.** `collect.py` removes page notices and other leftovers, because a model would learn those too.
- **The texts stay in `training/data/`**, which Git ignores. They are other people's words, and some messages are real scams.
- **Answers come from open models and people.** Gemma 4 is Apache 2.0. Several commercial AI providers restrict training on
  their models' output.
- **The evaluation cases in `backend/evals` never go into the training data.** `collect.py` leaves out texts that share
  wording with them.
- **Labels made by people are never shown to the drafting model**, so they can be used to check it.
