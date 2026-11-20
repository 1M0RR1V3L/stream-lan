import {
  formatInviteCode,
  INVITE_CODE_LENGTH,
  normalizeInviteCode,
} from "@stream-lan/shared";
import { Button } from "@stream-lan/ui/components/button";
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSeparator,
  InputOTPSlot,
} from "@stream-lan/ui/components/input-otp";
import { Label } from "@stream-lan/ui/components/label";
import { useNavigate } from "@tanstack/react-router";
import { useActionState, useId } from "react";
import type { FocusEvent } from "react";

import { pasteText } from "@/lib/clipboard";
import { formText } from "@/lib/form";

const HALF = INVITE_CODE_LENGTH / 2;

// Case-insensitive on purpose: normalizeInviteCode uppercases and fixes I, L and O on submit.
const CODE_CHARACTERS = "^[0-9A-Za-z]+$";

// Only a copied invite link or a dashed code counts, so a stray word never fills the slots.
const COPIED_CODE = /(?:^|\/r\/)(?<code>\w{4}-\w{4})$/u;

// Module scope, so clearing the slots or navigating back never pastes the same code again;
// only a reload offers the clipboard once more.
const clipboard = { filled: false };

// A pasted link ends with the code, so the last characters are the ones that count.
function codeFrom(pasted: string): string {
  return pasted.replaceAll(/[^\da-z]/giu, "").slice(-INVITE_CODE_LENGTH);
}

// ponytail: input-otp keeps its value in React state this app cannot own, so the code goes in
// through the native setter plus an input event, like a keystroke. A controlled `value` replaces
// this if the form ever gets a state source.
function typeInto(input: HTMLInputElement, text: string): void {
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value"
  )?.set?.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function fillFromClipboard(input: HTMLInputElement): Promise<void> {
  if (clipboard.filled || input.value !== "") {
    return;
  }

  const text = await pasteText();
  const copied = COPIED_CODE.exec(text.trim())?.groups?.code;
  const code = normalizeInviteCode(copied ?? "");

  // The person may have started typing while the browser asked for permission.
  if (code !== undefined && !clipboard.filled && input.value === "") {
    clipboard.filled = true;
    typeInto(input, code);
  }
}

function offerClipboard(event: FocusEvent<HTMLInputElement>): void {
  void fillFromClipboard(event.currentTarget);
}

const SLOT_CLASS = "size-10 font-mono text-base uppercase";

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
    <form action={submit} className="flex flex-col gap-1.5">
      <Label htmlFor={codeId}>Invite code</Label>
      <div className="flex flex-wrap items-center gap-2">
        <InputOTP
          id={codeId}
          name="code"
          maxLength={INVITE_CODE_LENGTH}
          pattern={CODE_CHARACTERS}
          pasteTransformer={codeFrom}
          autoCapitalize="characters"
          autoComplete="off"
          inputMode="text"
          onFocus={offerClipboard}
          containerClassName="gap-2"
        >
          <InputOTPGroup>
            {Array.from({ length: HALF }, (_, index) => (
              <InputOTPSlot key={index} index={index} className={SLOT_CLASS} />
            ))}
          </InputOTPGroup>
          <InputOTPSeparator />
          <InputOTPGroup>
            {Array.from({ length: HALF }, (_, index) => (
              <InputOTPSlot
                key={index}
                index={HALF + index}
                className={SLOT_CLASS}
              />
            ))}
          </InputOTPGroup>
        </InputOTP>
        <Button type="submit" size="lg" className="h-10">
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
