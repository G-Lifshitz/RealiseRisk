# Training our own model

An experiment: can a small open model do the analysis well enough to run RealiseRisk for free, privately and faster than a
large one? This folder builds a pilot of 200 examples to find out whether the training data would be good enough.

Nobody needs this folder to use RealiseRisk.

## Steps

You need [Ollama](https://ollama.com) and the backend's requirements. Run these from the repository's root:

```bash
ollama pull gemma4:12b && ollama pull gemma4:26b
python -m training.collect    # 200 texts, a few minutes
python -m training.draft      # drafts an answer for each; continues where it stopped
python -m training.report     # automatic checks, and agreement with labels made by people
python -m training.review     # review 50 drafts in the browser, then run the report again
```

Drafts go through the app's own analysis, quote check and second check, so an example is exactly what the app expects.
The review asks for your rating before it shows the model's.

**Go or no-go:** at least 80% of the reviewed drafts must be usable, and at least 80% must have the risk level you chose.
Otherwise the drafts need to get better before there are more of them.

## Texts

| Group | Texts | Source | License |
| --- | --- | --- | --- |
| News articles with tagged propaganda phrases | 60 | [SemEval-2020 Task 11](https://zenodo.org/records/3952415) | CC BY 4.0 |
| Real scam, spam and normal messages | 60 | [Scam Shield SMS](https://huggingface.co/datasets/rasheq/scam-shield-sms) | CC BY 4.0, some MIT |
| News in English, Spanish and German | 50 | Wikinews, from [izumi-lab](https://huggingface.co/datasets/izumi-lab/wikinews-en-20230728) and [Fumika](https://huggingface.co/datasets/Fumika/Wikinews-multilingual) | CC BY 2.5 |
| News in Hebrew | 10 | [Hebrew Wikinews](https://he.wikinews.org) | CC BY 4.0 |
| Health posts, satire and opinion | 20 | Invented by `gemma4:12b` from ideas in `gaps.py` | Made for this project |

## Rules

- **Clean texts only.** `collect.py` removes page notices and other leftovers, because a model would learn those too.
- **The texts stay in `training/data/`**, which Git ignores. They are other people's words, and some messages are real scams.
- **Answers come from open models and people.** Gemma 4 is Apache 2.0. Several commercial AI providers restrict training on
  their models' output.
- **The evaluation cases in `backend/evals` never go into the training data.** `collect.py` leaves out texts that share
  wording with them.
- **Labels made by people are never shown to the drafting model**, so they can be used to check it.
