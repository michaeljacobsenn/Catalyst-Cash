import { useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, HTMLAttributes, ReactNode } from "react";

export interface DynamicFitTextStep {
  fontSize: number;
  lineHeight: number;
}

export interface DynamicFitTextProps extends Omit<HTMLAttributes<HTMLDivElement>, "children" | "style" | "title"> {
  children: ReactNode;
  steps: DynamicFitTextStep[];
  className?: string;
  title?: string | undefined;
  style?: CSSProperties;
  dataRole?: string;
}

function normalizeSteps(steps: DynamicFitTextStep[]) {
  return [...steps]
    .filter((step) => Number.isFinite(step.fontSize) && step.fontSize > 0)
    .sort((left, right) => right.fontSize - left.fontSize);
}

export function DynamicFitText({
  children,
  steps,
  className,
  title,
  style,
  dataRole,
  ...rest
}: DynamicFitTextProps) {
  const normalizedSteps = normalizeSteps(steps);
  const [stepIndex, setStepIndex] = useState(0);
  const textRef = useRef<HTMLDivElement | null>(null);
  const activeStep = normalizedSteps[Math.min(stepIndex, normalizedSteps.length - 1)] || { fontSize: 14, lineHeight: 1.2 };

  useLayoutEffect(() => {
    const node = textRef.current;
    if (!node || normalizedSteps.length === 0) return undefined;

    const fit = () => {
      const availableWidth = Math.floor(node.getBoundingClientRect().width);
      if (availableWidth <= 0) return;

      let nextIndex = normalizedSteps.length - 1;
      const previousFontSize = node.style.fontSize;
      const previousLineHeight = node.style.lineHeight;

      for (let index = 0; index < normalizedSteps.length; index += 1) {
        const step = normalizedSteps[index];
        if (!step) continue;
        node.style.fontSize = `${step.fontSize}px`;
        node.style.lineHeight = String(step.lineHeight);
        if (Math.ceil(node.scrollWidth) <= availableWidth + 1) {
          nextIndex = index;
          break;
        }
      }

      node.style.fontSize = previousFontSize;
      node.style.lineHeight = previousLineHeight;
      setStepIndex((currentIndex) => (currentIndex === nextIndex ? currentIndex : nextIndex));
    };

    fit();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", fit);
      return () => window.removeEventListener("resize", fit);
    }
    const resizeObserver = new ResizeObserver(fit);
    resizeObserver.observe(node);
    if (node.parentElement) resizeObserver.observe(node.parentElement);
    if (document.fonts?.ready) void document.fonts.ready.then(fit);
    return () => resizeObserver.disconnect();
  }, [children, normalizedSteps.map((step) => `${step.fontSize}:${step.lineHeight}`).join("|")]);

  return (
    <div
      ref={textRef}
      {...rest}
      className={className}
      title={title}
      data-fit-text={dataRole || "true"}
      data-fit-font-size={activeStep.fontSize}
      style={{
        display: "block",
        minWidth: 0,
        maxWidth: "100%",
        fontSize: activeStep.fontSize,
        lineHeight: activeStep.lineHeight,
        whiteSpace: "nowrap",
        overflow: "visible",
        textOverflow: "clip",
        overflowWrap: "normal",
        wordBreak: "normal",
        ...style,
      }}
    >
      {children}
    </div>
  );
}

export default DynamicFitText;
