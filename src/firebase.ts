import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  disableNetwork,
  doc,
  enableNetwork,
  Firestore,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  setLogLevel,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

// Use adaptive WebChannel transport with auto-detected long-polling fallback (and 25s timeout
// for buffering proxies) instead of forcing legacy long-polling, which can stall for 10s+.
// Still target the provisioned named Firestore database explicitly.
function createFirestoreDb(databaseId?: string): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true,
        experimentalLongPollingOptions: { timeoutSeconds: 25 },
        ignoreUndefinedProperties: true,
      },
      databaseId
    );
  } catch {
    return databaseId ? getFirestore(app, databaseId) : getFirestore(app);
  }
}

// Silence noisy internal WebChannel retry warnings when the user's browser network cannot
// reach firestore.googleapis.com directly; real rule/auth errors are always surfaced via
// handleFirestoreError().
setLogLevel('silent');

export const db = createFirestoreDb(firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function isFirestoreUnavailableError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  return (
    code === 'unavailable' ||
    /client is offline|unavailable|Could not reach Cloud Firestore backend|network-request-failed/i.test(
      msg
    )
  );
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let inflightProbe: Promise<boolean> | null = null;
let lastReachable: boolean | null = null;

async function preflightFirestoreHttp(timeoutMs = 3500): Promise<boolean> {
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${dbId}/documents/test/connection?key=${firebaseConfig.apiKey}`;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    // Any HTTP response (including 403 permission-denied) proves the browser can reach Firestore.
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    return res.status > 0;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

export function testFirestoreConnection(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    lastReachable = false;
    void disableNetwork(db).catch(() => {});
    return Promise.resolve(false);
  }
  if (inflightProbe) {
    return inflightProbe;
  }

  const probe = () => getDocFromServer(doc(db, 'test', 'connection'));
  inflightProbe = (async () => {
    try {
      const httpReachable = await preflightFirestoreHttp(3500);
      if (!httpReachable) {
        lastReachable = false;
        await disableNetwork(db).catch(() => {});
        return false;
      }

      if (lastReachable === false) {
        await enableNetwork(db).catch(() => {});
      }

      await probe();
      lastReachable = true;
      return true;
    } catch (error) {
      if (isFirestoreUnavailableError(error)) {
        lastReachable = false;
        await disableNetwork(db).catch(() => {});
        return false;
      }
      // Permission denied on test/connection is expected when unauthenticated; connectivity is healthy
      lastReachable = true;
      return true;
    } finally {
      inflightProbe = null;
    }
  })();

  return inflightProbe;
}

export async function signInWithGoogle() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return signInWithPopup(auth, provider);
}

export async function signOutUser() {
  return signOut(auth);
}
