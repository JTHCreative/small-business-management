import { createContext, useContext } from "react";

/** Lets any screen open the assistant, optionally with a question ready to send. */
export type AssistantControls = { name: string; open(question?: string): void };
export const AssistantContext = createContext<AssistantControls | null>(null);

export function useAssistant(): AssistantControls {
  const v = useContext(AssistantContext);
  if (!v) throw new Error("useAssistant must be used inside the app shell");
  return v;
}
