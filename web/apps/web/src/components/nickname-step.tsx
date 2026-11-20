import type { Profile } from "@stream-lan/shared";

import ProfileForm from "./profile-form";

/** The first visit's only question, before joining or hosting anything. */
const NicknameStep = (props: { profile: Profile }) => (
  <section className="mx-auto flex w-full max-w-sm flex-col gap-3">
    <h1 className="text-2xl font-semibold">Pick a nickname</h1>
    <p className="text-muted-foreground text-sm">
      Your friends see it when you join their room or share your screen.
    </p>
    <ProfileForm profile={props.profile} submitLabel="Continue" />
  </section>
);

export default NicknameStep;
