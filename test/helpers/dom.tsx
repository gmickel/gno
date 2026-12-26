import type { RenderOptions } from "@testing-library/react";
import type { ReactElement } from "react";

import { registerDom } from "../preload/happy-dom";
import { windowInstance } from "./happy-dom";

// Both screen and userEvent capture the document when their modules load.
export const {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} = await import("@testing-library/react");
export const { default: userEvent } =
  await import("@testing-library/user-event");

registerDom(windowInstance, cleanup);

export function renderWithUser(
  ui: ReactElement,
  options?: Omit<RenderOptions, "queries">
) {
  return {
    user: userEvent.setup(),
    ...render(ui, options),
  };
}

export function setTestLocation(path: string): void {
  window.history.replaceState({}, "", path);
}

export function apiOk<T>(data: T): Promise<{ data: T; error: null }> {
  return Promise.resolve({ data, error: null });
}

export function apiError(
  error: string
): Promise<{ data: null; error: string }> {
  return Promise.resolve({ data: null, error });
}
