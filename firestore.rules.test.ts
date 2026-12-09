import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');

describe('Firestore Security Rules & Dirty Dozen Invariants', () => {
  const rules = fs.readFileSync(rulesPath, 'utf-8');
  const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf-8')) as {
    firestore: Record<string, unknown>;
  };

  it('starts with rules_version = 2 and global default-deny catch-all', () => {
    assert.match(rules, /^rules_version = '2';/);
    assert.ok(rules.includes('match /{document=**} {\n      allow read, write: if false;\n    }'));
  });

  it('defines match blocks for every collection in firebase-blueprint.json', () => {
    const paths = Object.keys(blueprint.firestore);
    for (const p of paths) {
      const collectionName = p.split('/')[1];
      assert.ok(
        rules.includes(`match /${collectionName}/`),
        `Missing Firestore rules block for collection /${collectionName}`
      );
    }
  });

  it('enforces email_verified == true, strict field allowlists, request.time, and terminal state locking', () => {
    // Verified email gate for bootstrapped admin and user writes
    assert.ok(rules.includes('request.auth.token.email_verified == true'));
    assert.ok(rules.includes("request.auth.token.email == 'arryanprratap@gmail.com'"));

    // Dirty Dozen guards:
    // 1 & 2: PII isolation on /users (no blanket isSignedIn read/list)
    assert.match(rules, /match \/users\/\{userId\}[\s\S]*?allow get: if isValidId\(userId\) && \(isOwner\(userId\) \|\| isAdmin\(\)\);/);
    assert.match(rules, /match \/users\/\{userId\}[\s\S]*?allow list: if isAdmin\(\);/);

    // 3 & 4: Self-assigned unlimited/tier/suspended escalation & shadow fields blocked
    assert.ok(rules.includes("incoming().unlimited == false && incoming().tier == 'Starter'"));
    assert.ok(rules.includes("!('suspended' in incoming()) || incoming().suspended == false"));
    assert.match(
      rules,
      /affectedKeys\(\)\.hasOnly\(\[\s*'displayName',\s*'email',\s*'photoURL',\s*'phone',\s*'upiOrPaymentName',\s*'bio',\s*'updatedAt'\s*\]\)/
    );

    // 5: Admin registry restricted to admins
    assert.match(rules, /match \/admins\/\{userId\}[\s\S]*?allow create: if isValidId\(userId\)[\s\S]*?isAdmin\(\)/);

    // 6, 7, 8, 9, 10: Credit request ownership, pending-only create, server timestamps, admin-only terminal transition
    assert.ok(rules.includes("incoming().requesterUid == request.auth.uid"));
    assert.ok(rules.includes("incoming().status == 'pending'"));
    assert.ok(rules.includes('incoming().createdAt == request.time'));
    assert.ok(rules.includes('incoming().updatedAt == request.time'));
    assert.ok(rules.includes("existing().status == 'pending'"));
    assert.ok(rules.includes("incoming().status in ['approved', 'rejected']"));
    assert.ok(rules.includes('incoming().requesterPhone == existing().requesterPhone'));
    assert.ok(rules.includes('incoming().paymentRef == existing().paymentRef'));
    assert.ok(rules.includes("data.packId in ['pack_100', 'pack_500', 'pack_1500', 'custom']"));
    assert.ok(rules.includes('data.credits is int && data.credits >= 1 && data.credits <= 50000'));

    // 12: ID length + regex poisoning guard on all entity IDs
    assert.ok(rules.includes("id.size() >= 1 && id.size() <= 128 && id.matches('^[a-zA-Z0-9_\\\\-]+$')"));
  });
});
