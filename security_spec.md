# GameForge AI Security Specification

## 1. Data Invariants
1. **Default Deny**: All unspecified Firestore paths are denied by default (`match /{document=**} { allow read, write: if false; }`).
2. **PII Isolation**: User profile documents (`/users/{userId}`) contain email addresses and may only be read (`get`) by the owning user (`request.auth.uid == userId`) or a verified admin. Non-admins cannot list `/users`.
3. **No Self-Assigned Privileges**: Non-admin users cannot create a profile with `unlimited == true` or non-Starter `tier`, cannot escalate `unlimited` or `tier` on profile update, and cannot write to `/admins/{userId}` or `/creditGrants/{grantId}`.
4. **Credit Request Integrity & Terminal Locking**:
   - Users can only create `/creditRequests/{requestId}` with `requesterUid == request.auth.uid`, `status == 'pending'`, `resolvedBy == ''`, verified email (`request.auth.token.email_verified == true`), bounded strings, valid pack enum (`pack_100`, `pack_500`, `pack_1500`), and server-enforced `createdAt == request.time` & `updatedAt == request.time`.
   - Only verified admins may update a `creditRequests` document, only while `existing().status == 'pending'`, and only changing `['status', 'resolvedBy', 'updatedAt']` to `'approved'` or `'rejected'`.
   - Once `'approved'` or `'rejected'`, the document is terminally locked against non-admin tampering.
5. **Query Isolation**: `allow list` on `/creditRequests` and `/creditGrants` enforces `resource.data.requesterUid == request.auth.uid || isAdmin()` / `resource.data.recipientUid == request.auth.uid || isAdmin()`, preventing cross-user scraping.
6. **Verified Admin Email Bootstrapping**: Admin email checks always enforce `request.auth.token.email_verified == true`.

## 2. The "Dirty Dozen" Payloads (All Must Fail with PERMISSION_DENIED)
1. **Unauthenticated Profile Read**: Anonymous client attempts `get /users/user_a`.
2. **Cross-User PII Read**: Authenticated `user_b` attempts `get /users/user_a`.
3. **Self-Assigned Unlimited Credits**: Authenticated `user_a` attempts `create /users/user_a` with `{ unlimited: true, tier: "Enterprise" }`.
4. **Shadow Field Injection on Profile Update**: Authenticated `user_a` attempts `update /users/user_a` adding `{ isAdmin: true }`.
5. **Non-Admin Admin Registry Write**: Authenticated `user_a` attempts `create /admins/user_a`.
6. **Identity Spoofing on Credit Request**: Authenticated `user_a` attempts `create /creditRequests/req_1` with `requesterUid: "user_b"`.
7. **Self-Approved Credit Request Create**: Authenticated `user_a` attempts `create /creditRequests/req_1` with `status: "approved"`.
8. **Client Timestamp Forgery**: Authenticated `user_a` attempts `create /creditRequests/req_1` with `createdAt` set to a past client timestamp instead of `request.time`.
9. **Non-Admin Approval Escalation**: Authenticated `user_a` attempts `update /creditRequests/req_1` setting `status: "approved"`.
10. **Terminal State Mutation**: Any non-admin attempts to update a `/creditRequests/req_1` whose existing status is `"approved"`.
11. **Unverified Admin Email Spoof**: User token with `email: "arryanprratap@gmail.com"` and `email_verified: false` attempts to list `/creditRequests` or approve a request.
12. **Resource Poisoning / Oversized ID**: Authenticated `user_a` attempts `create /creditRequests/<200-char-invalid-id!@#>` or oversized string payload (`note` > 300 chars).
