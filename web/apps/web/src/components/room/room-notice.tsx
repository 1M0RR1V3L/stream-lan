import { Button } from "@stream-lan/ui/components/button";
import { Input } from "@stream-lan/ui/components/input";
import { Label } from "@stream-lan/ui/components/label";
import { Link } from "@tanstack/react-router";
import { useId } from "react";

import { formText } from "@/lib/form";
import { signaling } from "@/realtime/hooks";
import type { Notice } from "@/realtime/state";

function describe(notice: Notice): string {
  if (notice.kind === "kicked") {
    return "The host removed you from this room.";
  }

  if (notice.kind === "closed") {
    return notice.reason === "host-ended"
      ? "The host ended this room."
      : "The host did not come back in time, so the room closed.";
  }

  return notice.message;
}

const PasswordForm = (props: { inviteCode: string }) => {
  const passwordId = useId();

  return (
    <form
      action={(form) => {
        signaling.enterRoom(props.inviteCode, formText(form, "password"));
      }}
      className="flex max-w-sm flex-col gap-1.5"
    >
      <Label htmlFor={passwordId}>This room needs a password</Label>
      <div className="flex gap-2">
        <Input
          id={passwordId}
          name="password"
          type="password"
          required
          autoFocus
        />
        <Button type="submit">Join</Button>
      </div>
    </form>
  );
};

/** Shown instead of the room whenever this tab is not in it. */
const RoomNotice = (props: { inviteCode: string; notice: Notice }) => {
  if (props.notice.kind === "error" && props.notice.code === "wrong-password") {
    return <PasswordForm inviteCode={props.inviteCode} />;
  }

  return (
    <section className="flex max-w-sm flex-col gap-3">
      <p role="alert" className="text-sm">
        {describe(props.notice)}
      </p>
      <Link to="/" className="text-xs underline">
        Back to the start page
      </Link>
    </section>
  );
};

export default RoomNotice;
