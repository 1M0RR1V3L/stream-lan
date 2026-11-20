import { Button } from "@stream-lan/ui/components/button";
import { Mic } from "lucide-react";
import { useId } from "react";

import { broadcast } from "@/realtime/hooks";
import type { BroadcastState } from "@/realtime/host-broadcast";

const InputPicker = (props: { state: BroadcastState }) => {
  const inputId = useId();

  return (
    <div className="flex flex-col gap-1.5 text-xs">
      <label htmlFor={inputId}>Audio input</label>
      <select
        id={inputId}
        className="border p-1"
        value={props.state.inputId}
        onChange={(event) => {
          broadcast.addAudioInput(event.currentTarget.value);
        }}
      >
        {props.state.inputs.map((input) => (
          <option key={input.deviceId} value={input.deviceId}>
            {input.label === "" ? "Unnamed input" : input.label}
          </option>
        ))}
      </select>
    </div>
  );
};

/** Offered when the capture came without audio (a window, or Linux without the flag). */
const AudioSource = (props: { state: BroadcastState }) => (
  <div className="flex max-w-md flex-col gap-3">
    {props.state.audio === "input" ? (
      <InputPicker state={props.state} />
    ) : (
      <Button
        variant="outline"
        className="self-start"
        onClick={() => {
          broadcast.addAudioInput();
        }}
      >
        <Mic /> Add audio source
      </Button>
    )}
  </div>
);

export default AudioSource;
