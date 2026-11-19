import { Button } from "@stream-lan/ui/components/button";
import { Mic } from "lucide-react";
import { useId } from "react";

import { broadcast } from "@/realtime/hooks";
import type { BroadcastState } from "@/realtime/host-broadcast";

// Tested on PipeWire in DECISIONS.md section 7: the remapped monitor shows up as a microphone.
const LINUX_COMMANDS = [
  "pactl load-module module-remap-source master=$(pactl get-default-sink).monitor source_name=stream-lan source_properties=device.description=stream-lan",
  "pactl unload-module module-remap-source",
];

const LinuxGuide = () => (
  <details className="text-xs">
    <summary className="cursor-pointer">
      Linux: send your system audio as a virtual microphone
    </summary>
    <ol className="mt-2 flex list-decimal flex-col gap-2 pl-4">
      <li>
        Run this in a terminal. It turns what your speakers play into a
        microphone named <code>stream-lan</code>:
        <pre className="bg-muted mt-1 overflow-x-auto p-2">
          {LINUX_COMMANDS[0]}
        </pre>
      </li>
      <li>
        Click <strong>Add audio source</strong>, then pick{" "}
        <code>stream-lan</code> in the list.
      </li>
      <li>
        To remove it later:
        <pre className="bg-muted mt-1 overflow-x-auto p-2">
          {LINUX_COMMANDS[1]}
        </pre>
      </li>
    </ol>
  </details>
);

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
    <LinuxGuide />
  </div>
);

export default AudioSource;
