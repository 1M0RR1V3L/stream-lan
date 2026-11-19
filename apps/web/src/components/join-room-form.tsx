import { formatInviteCode, normalizeInviteCode } from "@stream-lan/shared";
import { Button } from "@stream-lan/ui/components/button";
import { Input } from "@stream-lan/ui/components/input";
import { Label } from "@stream-lan/ui/components/label";
import { useNavigate } from "@tanstack/react-router";
import { useActionState, useId } from "react";

import { formText } from "@/lib/form";

const JoinRoomForm = () => {
  const navigate = useNavigate();
  const codeId = useId();

  const [error, submit] = useActionState(
    async (_previous: string | null, form: FormData) => {
      const inviteCode = normalizeInviteCode(formText(form, "code"));

      if (inviteCode === undefined) {
        return "Invite codes have 8 characters, like K7MP-2QXD.";
      }

      await navigate({
        params: { code: formatInviteCode(inviteCode) },
        to: "/r/$code",
      });

      return null;
    },
    null
  );

  return (
    <form action={submit} className="flex max-w-sm flex-col gap-1.5">
      <Label htmlFor={codeId}>Invite code</Label>
      <div className="flex gap-2">
        <Input
          id={codeId}
          name="code"
          placeholder="K7MP-2QXD"
          autoComplete="off"
          required
        />
        <Button type="submit" variant="outline">
          Join
        </Button>
      </div>
      {error === null ? null : (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
    </form>
  );
};

export default JoinRoomForm;
