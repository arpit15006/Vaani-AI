# Data sources

The offline intent model (`lib/offline/`) is trained on hand-written templates (`scripts/intent-data.mjs`) and on two public datasets. `scripts/import-datasets.mjs` downloads them, maps their labels onto Vaani's intents and writes `scripts/data/intents-external.json`. Changes made to both datasets: labels were remapped, some examples dropped, and "other" examples subsampled. The mapping rules are at the top of `scripts/import-datasets.mjs`.

| Dataset | Authors | Licence | Used for |
|---|---|---|---|
| [CLINC150 / OOS-Eval](https://github.com/clinc/oos-eval) | Larson et al., *An Evaluation Dataset for Intent Classification and Out-of-Scope Prediction*, EMNLP 2019 | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | English calendar, meeting, greeting, thanks and "what can you do" requests; every other intent and the out-of-scope set as "other" |
| [Hinglish-TOP](https://github.com/google-research-datasets/Hinglish-TOP-Dataset) | Agarwal et al., *CST5: Data Augmentation for Code-Switched Semantic Parsing*, Google Research, 2022 | [Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0) | Human-written Roman-script Hinglish requests (weather, alarms, reminders, messages, navigation, music, timers) as "other" |

At answer time (not for training), offline answers also read live, keyless sources: [Open-Meteo](https://open-meteo.com) for weather, and [Wikipedia](https://en.wikipedia.org) and [Wiktionary](https://en.wiktionary.org) for "who/what is" questions and word meanings. Their text is licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); Vaani quotes at most two sentences, says where they come from, and links the page in the reply's tool card.
