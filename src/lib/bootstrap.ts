import {
  fetchAccounts,
  fetchCurrentAuth,
  type AccountOption,
  type Session,
} from './auth';
import {
  checkPersistenceHealth,
  hydratePersistenceFromServer,
  initPersistenceBase,
} from './persistence';

let bootstrapSession: Session | null = null;
let bootstrapAccounts: AccountOption[] = [];

export function getBootstrapSession(): Session | null {
  return bootstrapSession;
}

export function getBootstrapAccounts(): AccountOption[] {
  return bootstrapAccounts;
}

/**
 * Restores the HttpOnly-cookie session and authorized collections before the
 * app renders. Works with both a valid stored session and an anonymous visit.
 */
export async function bootstrapApp(): Promise<void> {
  initPersistenceBase();
  const auth = await fetchCurrentAuth();
  if (!auth) {
    await checkPersistenceHealth();
    return;
  }

  try {
    await hydratePersistenceFromServer();
  } catch {
    await checkPersistenceHealth();
  }

  bootstrapSession = auth.session;
  const accounts = await fetchAccounts();
  bootstrapAccounts = accounts.some((account) => account.id === auth.account.id)
    ? accounts
    : [auth.account, ...accounts];
}
