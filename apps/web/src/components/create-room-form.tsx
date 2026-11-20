import { formatInviteCode } from "@stream-lan/shared";
import { Button } from "@stream-lan/ui/components/button";
import { Input } from "@stream-lan/ui/components/input";
import { Label } from "@stream-lan/ui/components/label";
import { useNavigate } from "@tanstack/react-router";
import { Eye, EyeOff, Lock, MonitorUp, TriangleAlert } from "lucide-react";
import { useActionState, useId, useRef } from "react";

import { formText } from "@/lib/form";
import { signaling } from "@/realtime/hooks";

// Every label below follows the switch through `group-has-checked/room`, since React state
// hooks are banned here and the checkbox already holds the answer. Both versions share one
// grid cell and only toggle visibility, so flipping the switch never resizes the card.
const PRIVATE_ONLY =
  "col-start-1 row-start-1 invisible group-has-checked/room:visible";

const PUBLIC_ONLY = "col-start-1 row-start-1 group-has-checked/room:invisible";

// Private first: a room shows up in the lobby only when the host switches this off.
const PrivateSwitch = () => (
  <label className="flex h-8 shrink-0 cursor-pointer items-center gap-2 text-xs">
    <input
      type="checkbox"
      name="private"
      defaultChecked
      className="peer sr-only"
    />
    <span
      aria-hidden
      className="bg-muted-foreground peer-checked:bg-primary peer-focus-visible:ring-ring after:bg-background peer-checked:after:bg-primary-foreground relative h-5 w-9 rounded-full transition-colors duration-150 ease-[cubic-bezier(0.77,0,0.175,1)] peer-focus-visible:ring-1 after:absolute after:top-0.5 after:left-0.5 after:size-4 after:rounded-full after:transition-[translate,background-color] after:duration-150 after:ease-[cubic-bezier(0.77,0,0.175,1)] peer-checked:after:translate-x-4 motion-reduce:after:transition-[background-color]"
    />
    <span className="grid">
      <span className={PRIVATE_ONLY}>Private</span>
      <span className={PUBLIC_ONLY}>Public</span>
    </span>
  </label>
);

// Flipped on the DOM, not through React state (banned here): React never rerenders with a
// different `type`, so it leaves the choice alone.
function toggleReveal(
  button: HTMLButtonElement,
  input: HTMLInputElement | null
) {
  if (input === null) {
    return;
  }

  const reveal = input.type === "password";

  input.type = reveal ? "text" : "password";
  button.setAttribute("aria-pressed", String(reveal));
}

const PasswordField = () => {
  const passwordId = useId();
  const input = useRef<HTMLInputElement>(null);

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <Label htmlFor={passwordId}>Password (optional)</Label>
      <div className="relative">
        <Input
          ref={input}
          id={passwordId}
          name="password"
          type="password"
          maxLength={128}
          autoComplete="new-password"
          className="pr-8"
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Show password"
          aria-pressed={false}
          className="group/reveal absolute top-0 right-0"
          onClick={(event) => {
            toggleReveal(event.currentTarget, input.current);
          }}
        >
          <Eye className="group-aria-pressed/reveal:hidden" />
          <EyeOff className="hidden group-aria-pressed/reveal:block" />
        </Button>
      </div>
    </div>
  );
};

const CreateRoomForm = () => {
  const navigate = useNavigate();

  const [error, submit, pending] = useActionState(
    async (_previous: string | null, form: FormData) => {
      const visibility = form.get("private") === "on" ? "unlisted" : "listed";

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
    <form action={submit} className="group/room flex flex-col gap-4">
      <div className="flex items-end gap-4">
        <PasswordField />
        <PrivateSwitch />
      </div>
      <div className="grid text-xs">
        <p
          className={`text-muted-foreground flex gap-2 border p-2 ${PRIVATE_ONLY}`}
        >
          <Lock aria-hidden className="size-4 shrink-0" />
          Only people with the link or code can join this room.
        </p>
        <p
          role="alert"
          className={`flex gap-2 border border-amber-500/40 bg-amber-500/10 p-2 ${PUBLIC_ONLY}`}
        >
          <TriangleAlert
            aria-hidden
            className="size-4 shrink-0 text-amber-600 dark:text-amber-400"
          />
          Anyone on this LAN or ZeroTier network can see and join this room.
        </p>
      </div>
      <Button type="submit" size="lg" disabled={pending}>
        <MonitorUp />
        <span className="grid">
          <span className={PRIVATE_ONLY}>Create a private room</span>
          <span className={PUBLIC_ONLY}>Create a public room</span>
        </span>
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
