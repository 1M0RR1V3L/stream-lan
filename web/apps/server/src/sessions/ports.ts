import type { Session } from "./domain/session.ts";

export interface SessionRepository {
  get: (clientId: string) => Session | undefined;
  save: (session: Session) => void;
  delete: (clientId: string) => void;
}
