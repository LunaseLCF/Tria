## What changed

<!-- One concern per PR. Link an issue if there is one. -->

## Why

<!-- What job-seeker problem does this solve? -->

## How I checked it

<!-- Paste concrete command output. `node --check` on touched JS files is the minimum. -->

- [ ] `node --check` passes on touched JS files
- [ ] New UI strings added to EN / TH / ZH dictionaries
- [ ] Docs or article updated if behaviour changed

## Safety checklist

- [ ] No user data, `.env`, API keys, cookies or release snapshots included
- [ ] Posting text still goes through `server/posting-guard.js`
- [ ] AI paths still respect `canSeeLLMModel()`
- [ ] Generated CV facts still come only from the user's profile
