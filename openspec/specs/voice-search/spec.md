# voice-search

Server-side speech-to-text for voice search is optional and reached only through Next.js `/api/speech/*` routes.

## Requirements

### Server STT availability

- **WHEN** `STT_URL` is configured on the web server
- **THEN** `/api/speech/status` MUST return `{ "sttAvailable": true }`
- **AND** the browser MUST NOT receive `STT_URL` or `STT_API_KEY`

### Language selection

- **WHEN** the user runs voice search with server STT
- **THEN** the client MUST send `language` as a UI locale hint (`vi`, `en`, or other app locale codes mapped to a base language; omit or `auto` for automatic detection)
- **AND** the web `/api/speech/transcribe` route MUST forward that hint to the STT service unchanged
- **WHEN** the hint base language is `vi`
- **THEN** the STT service MUST transcribe with the Vietnamese pack and MUST NOT run spoken-language identification (`lidProb` is null)
- **WHEN** the hint is any other value or `auto`
- **THEN** the STT service MUST run tinylid over the languages available from loaded packs (`STT_PACKS`, default `vi,en-es-it-pt`)
- **AND** when the detected probability is below `STT_LID_MIN_PROB` (default `0.5`), it MUST fall back to the hint language pack when loaded, otherwise English
- **AND** the transcription response MUST include `language` (language used) and `lidProb` (probability when LID ran, otherwise null)

### Engine selection

- **WHEN** Web Speech is supported and the user has not opted into server STT
- **THEN** Web Speech MUST be the default engine
- **WHEN** Web Speech fails with `network`, `service-not-allowed`, or `audio-capture` and server STT is available
- **THEN** the client MAY fall back once to server recording and MUST ask the user to repeat