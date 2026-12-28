# Who should speak next?

A person can want an exacting interviewer at work and a patient tutor at night. Make one suggestion for the chosen mode before the microphone opens. Let them hear the difference, change the voice, or dismiss the suggestion. Do not interrupt a conversation to solicit feedback.

## Evidence and limits

| Question | Finding | Product decision |
| --- | --- | --- |
| Should the speaker sound like me? | In a preregistered experiment with 401 participants, [Snyder and colleagues](https://www.sciencedirect.com/science/article/pii/S1071581923001350) found an asymmetric response to personality matching. Perceived similarity also affected credibility. The experiment used a misinformation scenario. | Choose a speaking style explicitly. Never infer personality, identity, mood or persuasibility from vocal traits. Separate source inspection from delivery. |
| How often should we ask? | [Zuo and colleagues](https://arxiv.org/pdf/2209.06129) describe the tradeoff between asking about attributes and recommending an item. Their evaluation concerns recommendation, not voice calls. | Start from the task. Use a small local ranking model, direct ratings and a reversible selection. Do not prompt for a rating after every reply. |
| When is a turn complete? | [Threlkeld and de Ruiter](https://aclanthology.org/2022.sigdial-1.35.pdf) found elapsed duration, word count and syllable count poor predictors of turn endings. [Raux and Eskenazi](https://aclanthology.org/W08-0101.pdf) reduced latency in a dialogue system with contextual end-of-speech thresholds. | Learn from within-turn pauses, keep the threshold bounded, and provide manual turn completion. A clock alone cannot tell whether the user has finished thinking. |
| Can we start a reply earlier? | [Chiba and Higashinaka](https://aclanthology.org/2025.coling-main.249.pdf) study incremental processing alongside voice activity projection. [Response-conditioned prediction](https://aclanthology.org/2023.findings-acl.776/) reports gains in ambiguous turns such as a statement followed by a question. | Keep transcription outside the reply path. Measure false interruptions alongside speed. Do not buy a speculative second generation. |
| Do we need a voiceprint? | [Desplanques and colleagues](https://arxiv.org/abs/2005.07143) describe speaker verification with learned embeddings, a separate task from transcription. | Use an explicitly selected local profile. Recognize words with an optional local worker. Matching a speaker would require separate enrollment, deletion, spoofing and error-rate tests. A volume threshold cannot verify identity. |

The papers motivate the following design. They do not establish accuracy, latency or user preference in voice2voice.

## A recommendation without another API call

1. Choose a mode, such as Pitch room. Show a suggested voice and the reason. A manual choice always wins.
2. Keep voice, coaching style, response length, interruption behavior and end-of-turn delay independently adjustable. A different delivery should never force a different provider, model, group size or plan.
3. Treat a deliberate positive or negative rating as evidence for that voice **in that mode**. Start each voice with one prior success and one prior failure. Rank by the posterior mean `(1 + likes) / (2 + likes + dislikes)`. Break ties with the mode's starting order. This small Beta-Bernoulli model needs no network request. A short call, accent or interruption carries no preference label.
4. Estimate microphone background and voiced levels locally. Adjust the pause estimate when speech resumes after a gap. Keep the user's baseline and a manual override. Update between turns, never change speakers automatically while someone talks.
5. Default to off. Session learning disappears at the end. Device learning persists only bounded aggregates. A paused profile can still inform suggestions. Offer inspection, export and deletion. Keep credentials, source passages, transcripts and microphone recordings out of the learning file.

For example, a speaker may favor Sol while rehearsing a pitch, then choose Mira for free talk. If the speaker asks for a slower delivery, reuse the current voice session settings at the next start. Do not create a second room. The number of model calls is unchanged for equal turns and participants. Real costs can vary with audio length. Each extra bot is an explicit extra audio session.

## Local audio checks and mood labels

**My last turn** reports estimated active speech, mean frame level and the longest
pause between active frames. Each frame covers 20 ms. A frame with 1% or more
samples at a PCM limit is flagged as clipped. Flat or clipped frames never
train the loudness estimates. A warning does not discard a conversation.

Mood is off by default. **Self-report only** keeps a label until the next turn
or room close. **Match my own labeled examples** needs a separate choice of
session or device learning. Paused profiles can match without adding examples.
Use a different local profile for each speaker. The app cannot verify who spoke.

The [local implementation](../../site/src/voice/acoustics.js) uses a
[nearest-centroid classifier](https://scikit-learn.org/stable/modules/generated/sklearn.neighbors.NearestCentroid.html).
Each confirmed example updates a label count and three running averages per mode
for level, variation in level and the fraction of internal pauses. It keeps no
recording, transcript or per-turn feature history. Someone with access to the
browser profile or CLI file can read saved labels and averages.

Clipped turns and turns with under 600 ms of estimated speech cannot train or
match. At least two labels need three clean examples each. The closest mean
must be within 0.25 in the normalized feature space and beat the next by 0.08.
These are experimental rejection thresholds. Microphone gain, noise and subject
matter can change a match. [Gat et al.](https://arxiv.org/abs/2202.01252)
study speaker variation in speech emotion recognition. This app only compares
the current speaker's own examples. Never use a match to score an interview,
change a reply, assess health or authenticate a person.

For the headless agent, set the options before an approved room and label a
completed turn using its current number. Only send `own: true` for your own
voice. The final command below runs after stopping and removes mood examples
while keeping ratings and pause estimates.

```jsonl
{"op":"set","config":{"mood":"personal","learning":"session"}}
{"op":"mood","turn":1,"label":"calm","own":true}
{"op":"stop"}
{"op":"forget","section":"mood","confirm":true}
```

Local matching makes no API requests. Joining a live room still sends microphone
audio to the selected provider under the ordinary consent prompt.

## How to evaluate it

Replay the same consented, separately annotated utterances under fixed and adaptive settings. Include thinking pauses, soft voices, background conversation, overlap, a headset and a speakerphone. Split by person and device before tuning. Report false starts per minute, clipped starts, premature replies per 100 turns, missed turns, median and p95 time from annotated end to first audible sample, CPU time and peak memory. Confirm that pressing mute, cancel, or leave stops the corresponding data flow.

For recommendations compare task defaults and personalized ordering at the same provider, model, group size and turn budget. Measure voluntary acceptance, immediate overrides, unwanted prompts and explicit satisfaction. Report the cold-start subgroup separately. Never optimize for longer calls or more paid turns. Keep manual controls available even if the adaptive version wins.
