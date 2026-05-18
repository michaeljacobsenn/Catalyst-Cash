import type { ButtonHTMLAttributes } from "react";
import { ChevronDown, ChevronUp } from "../icons.js";
import { T } from "../constants.js";
import { Button } from "./Button";

export interface CollapseToggleProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  expanded: boolean;
  label: string;
}

export function CollapseToggle({ expanded, label, style, ...props }: CollapseToggleProps) {
  return (
    <Button
      {...props}
      aria-label={label}
      aria-expanded={expanded}
      icon={expanded ? <ChevronUp size={T.spacing.lg} /> : <ChevronDown size={T.spacing.lg} />}
      size="small"
      style={{
        background: expanded ? T.accent.primaryDim : T.bg.surface,
        borderColor: expanded ? T.accent.primarySoft : T.border.subtle,
        color: expanded ? T.accent.primary : T.text.secondary,
        ...style,
      }}
      variant="icon"
    />
  );
}

export default CollapseToggle;
