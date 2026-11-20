import type { ReactNode } from "react";

/** A start page's heading row, edge to edge with the header above it. */
const PageTitle = (props: {
  title: string;
  description: string;
  action: ReactNode;
}) => (
  <div className="flex flex-wrap items-end justify-between gap-3">
    <div className="flex flex-col gap-1">
      <h1 className="text-2xl font-semibold">{props.title}</h1>
      <p className="text-muted-foreground text-sm">{props.description}</p>
    </div>
    {props.action}
  </div>
);

export default PageTitle;
