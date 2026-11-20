import type { ReactNode } from "react";

/** One section of the host page: a quiet title, with live status on the right. */
const PanelCard = (props: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) => (
  <section className="bg-card flex flex-col gap-3 border p-4">
    <header className="flex items-center justify-between gap-2">
      <h2 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
        {props.title}
      </h2>
      {props.aside}
    </header>
    {props.children}
  </section>
);

export default PanelCard;
