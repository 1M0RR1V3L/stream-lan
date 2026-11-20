import { Button } from "@stream-lan/ui/components/button";
import { Input } from "@stream-lan/ui/components/input";
import { Label } from "@stream-lan/ui/components/label";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useActionState, useId } from "react";

import { copyText } from "@/lib/clipboard";
import { formText } from "@/lib/form";
import { addressLabel, pickAddress } from "@/lib/host-addresses";
import { shareLink } from "@/lib/share-link";

interface CopyState {
  at: number;
  result: "copied" | "failed" | "idle";
}

const COPY_DEBOUNCE_MS = 300;

const FLASHES = {
  copied: { label: "Copied", tone: "bg-emerald-700" },
  failed: { label: "Failed", tone: "bg-destructive" },
} as const;

const IDLE: CopyState = { at: -COPY_DEBOUNCE_MS, result: "idle" };

// Leading edge, not trailing: the clipboard needs the click's user activation, so the
// copy cannot wait for the clicks to stop.
async function copyOnce(
  previous: CopyState,
  form: FormData
): Promise<CopyState> {
  const at = performance.now();

  if (at - previous.at < COPY_DEBOUNCE_MS) {
    return previous;
  }

  const copied = await copyText(formText(form, "link"));

  return { at, result: copied ? "copied" : "failed" };
}

const CopyLink = (props: { link: string }) => {
  const [{ at, result }, copy] = useActionState(copyOnce, IDLE);
  const flash = result === "idle" ? undefined : FLASHES[result];

  return (
    <form action={copy} className="flex flex-col gap-1">
      <div className="flex gap-2">
        {/* Readable and selectable, so the link can be copied by hand if the clipboard is blocked. */}
        <Input
          name="link"
          readOnly
          value={props.link}
          aria-label="Room link"
          onFocus={(event) => {
            event.currentTarget.select();
          }}
        />
        <Button
          type="submit"
          variant="outline"
          aria-label="Copy link"
          className="relative isolate"
        >
          {/* The flash fades back to "Copy" in CSS, since a timer would need banned state hooks.
              Keyed by the copy time, so every copy restarts the fade. */}
          <span key={at} aria-hidden className="grid">
            <span
              className={`col-start-1 row-start-1 ${flash ? "animate-in fade-in fill-mode-backwards delay-1000 ease-[cubic-bezier(0.23,1,0.32,1)]" : ""}`}
            >
              Copy
            </span>
            {flash ? (
              <>
                {/* A sibling of the label, not its pseudo-element: the fade's transform would
                    shrink the backdrop to the label's box. */}
                <span
                  className={`animate-out fade-out fill-mode-forwards absolute -inset-px -z-10 delay-1000 ease-[cubic-bezier(0.23,1,0.32,1)] ${flash.tone}`}
                />
                <span className="animate-out fade-out fill-mode-forwards col-start-1 row-start-1 text-white delay-1000 ease-[cubic-bezier(0.23,1,0.32,1)]">
                  {flash.label}
                </span>
              </>
            ) : null}
          </span>
        </Button>
      </div>
      {result === "failed" ? (
        <p role="alert" className="text-destructive text-xs">
          The browser blocked the clipboard. Select the link and press Ctrl+C.
        </p>
      ) : null}
    </form>
  );
};

const InviteLink = (props: { path: string }) => {
  const { via } = useSearch({ from: "/r/$code" });
  const navigate = useNavigate({ from: "/r/$code" });
  const selectId = useId();

  const addresses = import.meta.env.VITE_HOST_ADDRESSES;
  const picked = pickAddress(addresses, via, location.hostname);
  const link = shareLink(props.path, location.href, picked?.address ?? "");

  return (
    <div className="flex flex-col gap-2">
      {addresses.length > 1 ? (
        <div className="flex items-center gap-2">
          <Label htmlFor={selectId} className="shrink-0 text-xs">
            Share over
          </Label>
          <select
            id={selectId}
            value={picked?.address}
            onChange={(event) => {
              void navigate({
                replace: true,
                search: { via: event.target.value },
                to: ".",
              });
            }}
            className="border-input bg-background h-8 flex-1 border px-2 text-xs"
          >
            {addresses.map((entry) => (
              <option
                key={entry.address}
                value={entry.address}
                title={entry.name}
              >
                {addressLabel(entry)}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {/* Keyed by the link, so "Copied" resets when the host picks another address. */}
      <CopyLink key={link} link={link} />
    </div>
  );
};

export default InviteLink;
