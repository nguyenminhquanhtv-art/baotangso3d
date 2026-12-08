# Firestore Security Specification — HTV Vintage Equipment Museum

## Data Invariants
1. Only verified museum administrators (`isAdmin()`) may create, update, or delete `settings/museum` and `exhibits/{exhibitId}`.
2. Public visitors (including mobile browsers without sign-in) may read `settings/museum` and `exhibits` where `resource.data.visibility == 'public'`.
3. Every document write enforces exact required and allowed keys (`hasAll` + `hasOnly`), strict string size bounds, bounded array sizes (`<= 15` custom fields, `<= 8` paintings), and server timestamps (`request.time`).
4. `ownerUid` and `createdAt` on `exhibits` are immutable once created.
5. No unauthenticated or non-admin user can enumerate `admins` or `settings` collections or read `draft` exhibits.

## Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. Unauthenticated `create` on `/exhibits/fake-1`
2. Unverified-email user `create` on `/exhibits/fake-2`
3. Non-admin authenticated user `update` on `/settings/museum`
4. Admin `create` on `/exhibits/bad-id!@#` (ID poisoning)
5. Admin `create` on `/exhibits/shadow-1` with extra ghost field `isVerified: true`
6. Admin `create` on `/exhibits/spoof-owner` with `ownerUid != request.auth.uid`
7. Admin `create` on `/exhibits/bad-time` with forged client `createdAt` instead of `request.time`
8. Admin `create` on `/exhibits/huge-desc` with `description.size() > 4000`
9. Admin `create` on `/exhibits/huge-paintings` with `paintings.size() > 8`
10. Admin `update` on `/exhibits/ex-1` changing immutable `createdAt` or `ownerUid`
11. Unauthenticated `get` on `/exhibits/draft-1` where `visibility == 'draft'`
12. Unauthenticated `list` on `/admins` or `/settings`
13. Unauthenticated `create` on `/guestbook/entry-1` with invalid `photoDataUrl` (> 240KB or non-image data URL) or `update` on `/guestbook/entry-1`, or unbounded `list` on `/guestbook` without `limit <= 50` and `createdAt` filter
