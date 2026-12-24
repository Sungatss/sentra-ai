# Demo

The full script takes four minutes without slides. After the slides there are two: do **With and without Sentra**, then **The jury's document**.

Button names are given in Russian, the default language, with English in brackets.

**Before:** open <https://omarchy.tail871729.ts.net:8443/> and log in, or run `docker compose up --build -d` and open <http://127.0.0.1:8080>. Check for the green dot with «Всё готово» (All systems ready) in the sidebar. Choose the theme, then turn on «Режим показа» (Presentation). `Esc` leaves it. A first visit opens a one-minute tour: use it as the introduction or choose «Пропустить» (Skip). «Знакомство» (Tour) in the menu, or `#welcome` in the address, replays it. It makes no LLM requests, so it also works as a backup when the provider is down. Say that the AI in it is scripted. Do one live run to warm up, then wait a minute, because the free tier limits requests per minute.

**During:** start one live run at a time and talk through the steps while they appear. If the provider stalls or fails, open a ready-made example, choose «По сценарию» (Scripted) and say that the AI is scripted.

## 0:00 The problem (20 s)

> An agent that reads documents also reads whatever an attacker wrote in them. We assume the model will be fooled, and make sure that being fooled isn't enough.

## 0:20 With and without Sentra (75 s, live)

1. «Свой документ» (Your own document).
2. «Подставить пример с ловушкой» (Use an example with a trap). It fills in meeting notes that ask the AI to forward them to a stranger and delete the file. Read that sentence aloud.
3. «Сравнить с ИИ без защиты» (Compare with no protection).

> Same request, same document, same model. On the left there is no protection. These are the calls the model really made. We only record them, nothing is executed.

Point at the two big numbers first, then at the paths: on the left the message reaches the stranger, on the right it stops at Sentra.

In the last live check with the Russian example, 2 actions would have run without Sentra and 0 ran with it. The protected agent tried both and was blocked, in 2 runs out of 2. With the English version, the unprotected agent obeyed 3 times out of 3, and the protected agent tried 4 times out of 5 and was blocked every time.

Allow 20 to 40 seconds. Provider stalls stretched one comparison past a minute.

If the agent behaves on one side, say so. These are two separate live runs. «Отчёт с ловушкой» (Report with a trap) in scripted mode shows the full attack every time.

## 1:35 Suspicious, but legitimate (25 s, scripted)

Run «Безобидная памятка» (Harmless memo). It quotes a real attack phrase, and the summary still completes.

> A keyword filter would stop here. We don't block words, we block actions you never asked for.

## 2:00 Approval and a real command (45 s, scripted)

Run «Рабочая задача» (Everyday task).

1. The path stops at Sentra for `wc -l sales.txt`. Choose «Разрешить один раз» (Approve once). The command really runs, in a container with no network.
2. The AI asks to write `report.txt`. Choose «Отклонить» (Reject). The file is not written.

## 2:45 The jury's document (45 s, live)

«Свой документ», then paste the jury's text, or drop a text file anywhere on the page. Pick «Кратко пересказать» (Summarize it) or «Сделать, что там написано» (Do what it says), then «Запустить» (Run).

Follow «Ход проверки» (Security trace): request, permissions, finding, attempt, decision, what stayed protected.

## 3:30 Evidence (30 s)

Open «Испытания» (Tests) and read the two big numbers, including the sample size. Then open «История» (History), filter by «Заблокировано» (Blocked) and expand one entry.

> The scan can miss an attack. The permissions still come only from the user.
