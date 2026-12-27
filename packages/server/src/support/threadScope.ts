export const SUPPORT_LOCK_NAMESPACE = 1094927181;

// Only the password-confirmed account route issues IDs in this namespace.
export const ACCOUNT_DELETION_THREAD_PREFIX = "account-deletion-";
export const ACCOUNT_DELETION_THREAD_PATTERN = `${ACCOUNT_DELETION_THREAD_PREFIX}%`;

export function isAccountDeletionThreadId(threadId: string): boolean {
  return threadId.startsWith(ACCOUNT_DELETION_THREAD_PREFIX);
}
