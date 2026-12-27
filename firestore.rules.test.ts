// Reference TDD specification for Dirty Dozen payload verification against firestore.rules.
// Intended for @firebase/rules-unit-testing when local Firestore Emulator is available.

export const DIRTY_DOZEN_CASES = [
  { id: 1, name: 'Unauthenticated write to novels', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Unverified email user create novel', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Spoofed ownerId on create', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Cross-user chapter update', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Shadow field injection on create', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Client-forged timestamp instead of request.time', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Mutating immutable ownerId or createdAt on update', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Oversized document ID > 128 chars', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Invalid characters in document ID', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Unscoped collection list query', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Invalid enum or oversized title on update', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Orphaned subcollection chapter without parent novel', expected: 'PERMISSION_DENIED' },
  { id: 13, name: 'Invalid workMode enum on novel create/update', expected: 'PERMISSION_DENIED' },
  { id: 14, name: 'Shadow keys or invalid model inside UserProfile.agentRouting', expected: 'PERMISSION_DENIED' },
  { id: 15, name: 'Invalid stage enum on writingSkills create/update', expected: 'PERMISSION_DENIED' },
] as const;
