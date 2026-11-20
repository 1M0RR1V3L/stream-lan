import { Button } from "@stream-lan/ui/components/button";
import { Input } from "@stream-lan/ui/components/input";
import { Label } from "@stream-lan/ui/components/label";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useActionState, useId } from "react";

import { copyText } from "@/lib/clipboard";
import { formText } from "@/lib/form";
import { addressLabel, pickAddress } from "@/lib/host-addresses";
import { shareLink } from "@/lib/share-link";

type CopyResult = "copied" | "failed" | "idle";

const CopyLink = (props: { link: string }) => {
  const [result, copy] = useActionState(
    async (_previous: CopyResult, form: FormData): Promise<CopyResult> =>
      (await copyText(formText(form, "link"))) ? "copied" : "failed",
    "idle"
  );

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
        <Button type="submit" variant="outline">
          {result === "copied" ? "Copied" : "Copy link"}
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
    <div className="flex max-w-md flex-col gap-2">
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
