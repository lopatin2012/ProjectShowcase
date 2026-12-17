export const PERSISTENT_KEYS: string[];

export function createApiMiddleware(options?: { dbPath?: string }): {
  (req: any, res: any, next: () => void): void;
  close: () => void;
  db: unknown;
};
