import type { Session } from "../domain/session.ts";
import type { SessionRepository } from "../ports.ts";

export class InMemorySessionRepository implements SessionRepository {
  readonly #sessions = new Map<string, Session>();

  get(clientId: string): Session | undefined {
    return this.#sessions.get(clientId);
  }

  save(session: Session) {
    this.#sessions.set(session.clientId, session);
  }

  delete(clientId: string) {
    this.#sessions.delete(clientId);
  }
}
