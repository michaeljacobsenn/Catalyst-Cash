import type { CSSProperties } from "react";

export const editorGroupStyle: CSSProperties = {
  width: "100%",
  minWidth: 0,
  marginBottom: 0,
};

export const editorRowStyle: CSSProperties = {
  minHeight: 60,
  gap: 12,
  padding: "12px 8px",
};

export const editorControlStyle: CSSProperties = {
  width: "100%",
  maxWidth: 220,
  minWidth: 0,
  marginLeft: "auto",
  flex: "0 1 220px",
};

export const editorDateControlStyle: CSSProperties = {
  ...editorControlStyle,
  justifyContent: "flex-end",
  textAlign: "right",
};
