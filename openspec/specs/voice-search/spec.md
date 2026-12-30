# voice-search

Server-side speech-to-text for voice search is optional and reached only through Next.js `/api/speech/*` routes.

## Requirements

### Server STT availability

- **WHEN** `STT_URL` is configured on the web server
- **THEN** `/api/speech/status` MUST return `{ "sttAvailable": true }`
- **AND** the browser MUST NOT receive `STT_URL` or `STT_API_KEY`

### Language selection

- **WHEN** the user runs voice search
- **THEN** the client MUST send `language` matching the UI locale (`vi` or `en`)
- **AND** the STT service MUST reject unsupported language codes with HTTP 400

### Engine selection

- **WHEN** Web Speech is supported and the user has not opted into server STT
- **THEN** Web Speech MUST be the default engine
- **WHEN** Web Speech fails with `network`, `service-not-allowed`, or `audio-capture` and server STT is available
- **THEN** the client MAY fall back once to server recording and MUST ask the user to repeat