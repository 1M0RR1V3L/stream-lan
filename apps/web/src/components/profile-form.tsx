import { ProfileSchema } from "@stream-lan/shared";
import type { Profile } from "@stream-lan/shared";
import { Button } from "@stream-lan/ui/components/button";
import { Input } from "@stream-lan/ui/components/input";
import { Label } from "@stream-lan/ui/components/label";
import { useRouter } from "@tanstack/react-router";
import { useActionState, useId } from "react";
import * as v from "valibot";

import { formText } from "@/lib/form";
import { saveProfile } from "@/lib/profile";
import { signaling } from "@/realtime/hooks";

const ProfileForm = (props: { profile: Profile; submitLabel: string }) => {
  const router = useRouter();
  const nicknameId = useId();
  const colorId = useId();

  const [error, submit, pending] = useActionState(
    async (_previous: string | null, form: FormData) => {
      const parsed = v.safeParse(ProfileSchema, {
        color: formText(form, "color"),
        nickname: formText(form, "nickname"),
      });

      if (!parsed.success) {
        return "Use 1 to 32 characters for the nickname.";
      }

      signaling.setIdentity(saveProfile(parsed.output));
      await router.invalidate();

      return null;
    },
    null
  );

  return (
    <form action={submit} className="flex flex-wrap items-end gap-3">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={nicknameId}>Nickname</Label>
        <Input
          id={nicknameId}
          name="nickname"
          defaultValue={props.profile.nickname}
          required
          maxLength={32}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={colorId}>Color</Label>
        <input
          id={colorId}
          name="color"
          type="color"
          defaultValue={props.profile.color}
          className="h-8 w-12"
        />
      </div>
      <Button type="submit" disabled={pending}>
        {props.submitLabel}
      </Button>
      {error === null ? null : (
        <p role="alert" className="text-destructive w-full text-xs">
          {error}
        </p>
      )}
    </form>
  );
};

export default ProfileForm;
