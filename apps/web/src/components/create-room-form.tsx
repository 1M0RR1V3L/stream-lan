import { formatInviteCode } from "@stream-lan/shared";
import { Button } from "@stream-lan/ui/components/button";
import { Input } from "@stream-lan/ui/components/input";
import { Label } from "@stream-lan/ui/components/label";
import { useNavigate } from "@tanstack/react-router";
import { useActionState, useId } from "react";

import { formText } from "@/lib/form";
import { signaling } from "@/realtime/hooks";

const CreateRoomForm = () => {
  const navigate = useNavigate();
  const publicId = useId();
  const passwordId = useId();

  const [error, submit, pending] = useActionState(
    async (_previous: string | null, form: FormData) => {
      // Private first: a room shows up in the lobby only when the host opts in.
      const visibility = form.get("public") === "on" ? "listed" : "unlisted";
      const password = formText(form, "password").trim();

      try {
        const inviteCode = await signaling.createRoom(
          visibility,
          password === "" ? undefined : password
        );

        await navigate({
          params: { code: formatInviteCode(inviteCode) },
          to: "/r/$code",
        });

        return null;
      } catch (error_) {
        return error_ instanceof Error
          ? error_.message
          : "Could not create the room.";
      }
    },
    null
  );

  return (
    <form action={submit} className="flex max-w-sm flex-col gap-3">
      <div className="flex items-center gap-2">
        <input id={publicId} name="public" type="checkbox" />
        <Label htmlFor={publicId}>Public: list it in the lobby</Label>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={passwordId}>Password (optional)</Label>
        <Input
          id={passwordId}
          name="password"
          type="password"
          maxLength={128}
          autoComplete="new-password"
        />
      </div>
      <Button type="submit" disabled={pending} className="self-start">
        Create room
      </Button>
      {error === null ? null : (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
    </form>
  );
};

export default CreateRoomForm;
