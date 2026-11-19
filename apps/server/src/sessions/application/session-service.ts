import type { Profile } from "@stream-lan/shared";

import type { Session } from "../domain/session.ts";
import type { SessionRepository } from "../ports.ts";

export class SessionService {
  readonly #sessions: SessionRepository;

  constructor(sessions: SessionRepository) {
    this.#sessions = sessions;
  }

  /** Registers the person, or refreshes the profile of one already known. */
  hello(clientId: string, profile: Profile): Session {
    const session = this.#sessions.get(clientId) ?? {
      clientId,
      profile,
      roomId: undefined,
    };

    session.profile = profile;
    this.#sessions.save(session);

    return session;
  }

  get(clientId: string): Session | undefined {
    return this.#sessions.get(clientId);
  }

  forget(clientId: string) {
    this.#sessions.delete(clientId);
  }
}
