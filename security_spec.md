# Security Specification — 墨枢工坊 (Firestore Rules TDD)

## 1. Data Invariants
1. Every top-level resource (`novels`, `fusionCards`, `promptTemplates`, `referenceBooks`, `writingSkills`) MUST have `ownerId == request.auth.uid` and `request.auth.token.email_verified == true`.
2. User profiles under `/users/{userId}` are strictly private to `userId == request.auth.uid` (no blanket `list`, no cross-user `get`).
3. Every subcollection document (`chapters`, `bible`, `notes`) under `/novels/{novelId}` MUST verify parent ownership via `get(/databases/$(database)/documents/novels/$(novelId)).data.ownerId == request.auth.uid` on single-doc operations, AND `resource.data.ownerId == request.auth.uid` on `list`.
4. Path IDs (`novelId`, `chapterId`, `entryId`, `noteId`, `cardId`, `templateId`, `refId`, `skillId`, `userId`) MUST match `^[a-zA-Z0-9_-]+$` and be `<= 128` chars.
5. `ownerId`, `novelId`, and `createdAt` are immutable after creation; `createdAt` and `updatedAt` MUST equal `request.time`.
6. No arbitrary shadow fields are accepted (`hasAll` + `hasOnly` on create; `affectedKeys().hasOnly(...)` on update).
7. Every string and array field enforces explicit `.size()` bounds, and `writingSkills.stage` enforces the 8-stage enum (`worldview`, `outline`, `opening`, `character`, `plot`, `dialogue`, `polish`, `script`).

## 2. The "Dirty Dozen" Attack Payloads
1. Unauthenticated read or write on `/novels/n1`.
2. Unverified email user (`email_verified == false`) attempting to create `/novels/n1`.
3. Cross-user spoofing: User B tries creating `/novels/n2` with `ownerId: userA`.
4. Cross-user update: User B tries updating User A's chapter under `/novels/nA/chapters/c1`.
5. Shadow field injection: User A creates a novel with extra field `isAdmin: true`.
6. Client-forged timestamp: User A creates a novel with `createdAt: "2020-01-01"` instead of `serverTimestamp()`.
7. Immutable owner hijack: User A updates `/novels/nA` attempting to change `ownerId` or `createdAt`.
8. Oversized ID poisoning: Creating `/novels/${'a'.repeat(300)}`.
9. Invalid ID characters: Creating `/novels/bad$id!`.
10. Blanket list scraping: User B runs `list` on `/novels` without `where('ownerId', '==', userB)`.
11. Value poisoning: Updating `channel` to `"invalid_channel"`, `workMode` to `"invalid_mode"`, `writingSkills.stage` to `"invalid_stage"`, or `title` to a 500-char string.
12. Orphaned subcollection write: Creating `/novels/nonexistent/chapters/c1` without an owned parent novel.
13. Invalid `agentRouting` map poisoning on `/users/{userId}`: injecting extra role keys, invalid `model`, or invalid `thinkingLevel`.
