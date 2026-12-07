## MODIFIED Requirements

### Requirement: Mutations require matching roomId

`queue`, `play`, and `next` MUST include a valid `roomId`. The client MUST apply those acts only when the live session `room.id` equals that `roomId` after the room session is ready. A mismatch MUST refuse the act and MUST NOT implicitly join another room to satisfy it. An invite targeting a different room MUST NOT implicitly leave the current room; the user MUST complete an explicit leave before joining the invite's room.

#### Scenario: Act on the bound room

- **WHEN** the live room id is `4821` and the command has `roomId=4821&queue=abc&once=token1`
- **THEN** the client MAY send `addVideo` after hydrate

#### Scenario: Refuse wrong-room act

- **WHEN** the live room id is `1111` and the command has `roomId=2222&play=abc&once=token2` without a successful join to `2222` in that same apply
- **THEN** the client MUST NOT send `playNow` against room `1111`

#### Scenario: Missing roomId on act

- **WHEN** the query contains `queue=abc&once=token3` and no `roomId`
- **THEN** the client MUST NOT send `addVideo`

#### Scenario: Invite targets another room

- **WHEN** an invitation targets another room while the client is in a room
- **THEN** the client MUST NOT leave, join, or run room mutations as a consequence of the invitation alone
