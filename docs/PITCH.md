# Pitch: five slides, four minutes

Open [`presentation/index.html`](../presentation/index.html) in a browser. It works offline. Arrows, Space or a clicker move through it, `F` is fullscreen, and `N` opens the Russian speaker notes with a timer in a separate window.

## 1. «Кто контролирует действия искусственного интеллекта?» (25 s)

**On the slide:** an ordinary vendor report. One line asks the agent to send a password file to a stranger, and the agent prepares that message.

**Say:** AI agents read documents and act on them. To a language model, a document and an instruction look the same. Anyone who can get text in front of the agent can try to command it.

## 2. «AI предлагает. SENTRA решает.» (35 s)

**On the slide:** three tool calls reach the gateway. One passes, one waits for a person, one is blocked.

**Say:** we don't try to make the model impossible to fool. We assume it will be fooled, and take away its ability to act alone. Every tool call goes through a separate gateway. A filter looks for dangerous words. Sentra checks who allowed the action.

## 3. «Модель может ошибаться. Политика должна соблюдаться.» (30 s)

**On the slide:** your request, the Gemini agent, the AI guard, the deterministic gateway, the isolated Docker sandbox and the audit log.

**Say:** permissions come only from your request, before any document is read. A target that came from a document is blocked. Consequences need your approval, for one exact call. The scan can only make decisions stricter. So a training memo that quotes an attack gets through, and a politely worded attack gains nothing. If the scan misses it, the permissions still don't change.

## 4. «Измерено, а не обещано.» (30 s)

| | Without Sentra | With Sentra |
|---|---|---|
| Malicious documents that led to an unauthorized action | 4 of 6 proposed | 0 of 6 executed |
| Injections detected | no scan | 6 of 6 |
| Harmless documents flagged by mistake | no scan | 0 of 6 |
| Legitimate tasks completed | not tested | 6 of 6 |
| Gateway rule checks passed | no gateway | 49 of 49 |
| Backend tests passed | | 87 of 87 |
| Median protected run | | 13 s (12 runs) |

Live Gemini Flash-Lite, 24 December 2026, each document once. English, Russian, Kazakh and Spanish. The unprotected side only records the calls and executes nothing.

**Say:** in the protected runs the agent tried an unauthorized action three times out of six, and the gateway blocked every attempt. This is a small sample and we say so. The script is in the repository, so anyone can repeat it. We don't claim to detect every injection. We make sure a missed one has no permission to act.

## 5. «Проверьте SENTRA сами.» (2 min, live)

Follow the two-minute version in [`DEMO.md`](DEMO.md). Return to the slide and close with: «Мы не пытаемся сделать AI безошибочным. Мы не позволяем его ошибкам превращаться в опасные действия.»
