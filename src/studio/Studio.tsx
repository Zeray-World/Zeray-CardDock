import { createPortal } from "react-dom";
import "./studio.css";
import { Controller, Workspace } from "./workspace";

export function Studio({ s }: { s: Controller }) {
  if (!s.panel || !s.p.data) return null;
  return createPortal(<Workspace s={s} />, document.body);
}

export { useStudio } from "./use-studio";
export type { Panel } from "./studio-shared";
